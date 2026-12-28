-- Metadata only. Browser files stay in the owner's local partition.
create table private.agent_tasks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  id uuid not null,
  revision bigint not null check (revision > 0),
  state jsonb not null check (jsonb_typeof(state)='object' and octet_length(state::text)<=1048576),
  updated_at timestamptz not null default now(),
  primary key(user_id,id)
);
create index agent_recent on private.agent_tasks(user_id,updated_at desc);
-- Preserve the last confirmed metadata of each superseded version. Local prompts
-- and files never enter this table. A snapshot cannot be used for dispatch.
create table private.agent_task_versions (
  user_id uuid not null,
  task_id uuid not null,
  version integer not null check (version > 0),
  state jsonb not null,
  saved_at timestamptz not null default now(),
  primary key(user_id,task_id,version),
  foreign key(user_id,task_id) references private.agent_tasks(user_id,id) on delete cascade
);
alter table private.agent_task_versions enable row level security;
revoke all on private.agent_task_versions from public,anon,authenticated,service_role;
create table private.agent_tickets (
  user_id uuid not null,
  task_id uuid not null,
  rid uuid not null,
  runner text not null check (runner in ('image','chat','ppt','canvasAI','video','music','audio','tts')),
  model text not null,
  source text not null check (source in ('platform','own_key')),
  limit_units bigint not null check (limit_units between 0 and 99999999999),
  approval_units bigint check (approval_units between 1 and 99999999999),
  external_result text check (external_result in ('completed','failed')),
  primary key(user_id,rid),
  foreign key(user_id,task_id) references private.agent_tasks(user_id,id) on delete cascade
);
alter table private.agent_tasks enable row level security;
alter table private.agent_tickets enable row level security;
revoke all on private.agent_tasks,private.agent_tickets from public,anon,authenticated,service_role;

-- Restrict the original metered text ledgers to the grant on each Agent
-- request. Unrelated jobs have no ticket and keep their original meter.
create function private.agent_text_cap(p_scope text,p_user uuid,p_rid uuid,p_model text)
returns numeric language plpgsql stable security definer set search_path='' as $$
declare t private.agent_tickets;
begin
  select * into t from private.agent_tickets where user_id=p_user and rid=p_rid;
  if not found then return null; end if;
  if t.runner is distinct from (case p_scope when 'ai_chat' then 'chat' when 'canvas' then 'canvasAI' else p_scope end)
    or t.model is distinct from p_model or t.source<>'platform' or t.limit_units not between 100 and 1000000 then
    raise sqlstate 'PT403' using message='AGENT_SCOPE';
  end if;
  return (t.limit_units / 10000.0)::numeric(18,4);
end; $$;
revoke all on function private.agent_text_cap(text,uuid,uuid,text) from public,anon,authenticated,service_role;

do $meter$
declare
  scope text;
  signature text;
  def text;
  hold text;
  cut text;
  original constant text:='''meter'',jsonb_build_object(''held'',hold::text';
  extend constant text:='extra := greatest(0,least(b,ceil(p_target*10000)/10000-held));';
begin
  foreach scope in array array['ai_chat','ppt','canvas'] loop
    signature:='private.begin_'||(case when scope='canvas' then 'canvas_text' else scope end)
      ||'_request(uuid,uuid,text,text,text,integer,integer)';
    def:=pg_get_functiondef(signature::regprocedure);
    hold:='hold := least(hold,0.05,'||(case when scope='canvas' then 'balance_now' else 'b' end)||');';
    cut:=format('private.agent_text_cap(%L,p_user_id,p_request_id,p_model)',scope);
    if strpos(def,hold)=0 or strpos(def,original)=0 then raise exception 'Review % text meter',scope; end if;
    def:=replace(def,hold,hold||' hold := least(hold,'||cut||');');
    if scope<>'ai_chat' then
      def:=replace(def,original,'''meter'',jsonb_strip_nulls(jsonb_build_object(''run_budget'','||cut||
        '::text)) || jsonb_build_object(''held'',hold::text');
    end if;
    execute def;
  end loop;
  def:=pg_get_functiondef('private.extend_text_budget(text,uuid,uuid,numeric,text)'::regprocedure);
  if strpos(def,extend)=0 then raise exception 'Review text hold extensions'; end if;
  execute replace(def,extend,'if p_scope in (''ai_chat'',''ppt'',''canvas'') then
      p_target:=least(p_target,private.agent_text_cap(p_scope,p_user_id,p_request_id,task_model));
    end if; '||extend);
end; $meter$;

-- Check reservation in the *same transaction* as the order, using the host price snapshot.
-- Never change an accepted order, settlement or refund, including ones created before Agent.
create function private.check_agent_reservation() returns trigger
language plpgsql security definer set search_path='' as $$
declare ticket private.agent_tickets;
begin
  select * into ticket from private.agent_tickets where user_id=new.user_id and rid=new.request_id;
  if not found then return new; end if;
  if ticket.source<>new.billing_mode or ticket.model<>new.model or
     tg_table_name<>(case ticket.runner when 'image' then 'generation_jobs' when 'music' then 'music_jobs'
       when 'video' then 'video_jobs' when 'audio' then 'seed_audio_jobs' when 'tts' then 'seed_audio_jobs'
       else '' end) then
    raise sqlstate 'PT403' using message='AGENT_SCOPE';
  end if;
  if ticket.source='platform' and new.reserved_credits*10000>ticket.limit_units then
    raise sqlstate 'PT409' using message='AGENT_BUDGET';
  end if;
  return new;
end; $$;
revoke all on function private.check_agent_reservation() from public,anon,authenticated,service_role;
create trigger agent_reservation after insert on public.generation_jobs
  for each row execute function private.check_agent_reservation();
create trigger agent_reservation after insert on public.music_jobs
  for each row execute function private.check_agent_reservation();
create trigger agent_reservation after insert on public.video_jobs
  for each row execute function private.check_agent_reservation();
create trigger agent_reservation after insert on public.seed_audio_jobs
  for each row execute function private.check_agent_reservation();

-- Reuse the host's pending-payment path for a variable provider invoice above
-- the user's ceiling. No price, refund or prior job snapshot is recalculated.
create function private.agent_allows_charge(owner_id uuid, request_key uuid, amount numeric)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update private.agent_tickets set approval_units=ceil(amount*10000)::bigint
    where user_id=owner_id and rid=request_key and source='platform' and limit_units<amount*10000;
  return not found;
end; $$;
revoke all on function private.agent_allows_charge(uuid,uuid,numeric) from public,anon,authenticated,service_role;

-- Guard the existing variable-cost settlements at their balance checks. Abort
-- the migration if an expected function has changed, rather than silently
-- letting a new code path escape the authorization.
do $migration$
declare
  name text;
  def text;
  target text;
  replacement text;
begin
  foreach name in array array['seedance25','seedance20','seedance20_fast','omni_flash','minimax_h3',
    'minimax_h3_max','wan30','flux3','happywan','kling45','seedance_mini','muse_video','seedance26'] loop
    def:=pg_get_functiondef(('private.apply_'||name||'_job(text,uuid,text,text,text,jsonb,numeric,bigint)')::regprocedure);
    if strpos(def,'if b<gap then')>0 then
      target:='if b<gap then';
      replacement:='if not private.agent_allows_charge(j.user_id,j.request_id,c) or b<gap then';
    else
      target:='if balance_now<difference then';
      replacement:='if not private.agent_allows_charge(job.user_id,job.request_id,final_credits) or balance_now<difference then';
    end if;
    if strpos(def,target)=0 then raise exception 'Review variable charges for %',name; end if;
    execute replace(def,target,replacement);
  end loop;
  def:=pg_get_functiondef('private.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint)'::regprocedure);
  target:='difference := charge-job.reserved_credits;';
  if strpos(def,target)=0 then raise exception 'Review variable audio settlement'; end if;
  replacement:=target||'
      if not private.agent_allows_charge(job.user_id,job.request_id,charge) then
        update public.seed_audio_jobs set saw_completion=true,status=''completed'',billing_status=''awaiting_balance'',provider_cost_usd=usd,
          duration_ms=coalesce(duration_ms,p_duration_ms),last_checked_at=now() where id=job.id returning * into job;
        return jsonb_build_object(''ok'',true,''job'',to_jsonb(job),''billing_pending'',true);
      end if;';
  execute replace(def,target,replacement);
end; $migration$;

-- Re-read a receipt from the original ledger. No client-supplied debit or refund.
create function private.agent_receipt(p_user uuid,p_id uuid,p_rid uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  t private.agent_tickets;
  outcome text;
  cost numeric;
begin
  select * into t from private.agent_tickets where user_id=p_user and rid=p_rid and task_id=p_id;
  if not found then return null; end if;
  if t.approval_units > t.limit_units then
    return jsonb_build_object('rid',p_rid,'units',t.approval_units,'status','approval');
  end if;
  if t.source='own_key' and t.external_result is not null then
    outcome:=t.external_result;
    cost:=0;
  elsif t.runner='chat' and t.source='platform' then
    select status,charged into outcome,cost from private.ai_chat_requests
      where user_id=p_user and request_id=p_rid and model=t.model and run_budget is not null and run_budget*10000<=t.limit_units;
  elsif t.runner='ppt' and t.source='platform' then
    select status,charged into outcome,cost from private.ppt_requests
      where user_id=p_user and request_id=p_rid and model=t.model;
  elsif t.runner='canvasAI' and t.source='platform' then
    select status,charged into outcome,cost from private.canvas_text_requests
      where user_id=p_user and request_id=p_rid and requested_model=t.model;
  elsif t.runner='image' then
    select status,charged_credits into outcome,cost from public.generation_jobs
      where user_id=p_user and request_id=p_rid and billing_mode=t.source;
  elsif t.runner='video' then
    select status,charged_credits into outcome,cost from public.video_jobs
      where user_id=p_user and request_id=p_rid and billing_mode=t.source
        and billing_status in ('settled','refunded','not_applicable');
  elsif t.runner='music' then
    select status,charged_credits into outcome,cost from public.music_jobs
      where user_id=p_user and request_id=p_rid and billing_mode=t.source
        and billing_status in ('settled','refunded','not_applicable');
  elsif t.runner in ('audio','tts') then
    select status,charged_credits into outcome,cost from public.seed_audio_jobs
      where user_id=p_user and request_id=p_rid and billing_mode=t.source
        and billing_status in ('settled','refunded','not_applicable');
  end if;
  if outcome is null or outcome not in ('succeeded','completed','failed','refunded') then return null; end if;
  if outcome in ('succeeded','completed') and cost is null and t.source='platform' then return null; end if;
  return jsonb_build_object('rid',p_rid,'units',case when t.source='own_key' then 0
    else ceil(coalesce(cost,0)*10000)::bigint end,
    'status',case when outcome in ('succeeded','completed') then 'completed' else 'failed' end);
end; $$;
revoke all on function private.agent_receipt(uuid,uuid,uuid) from public,anon,authenticated,service_role;

create function private.agent_checkpoint_v1(p_user uuid,p_action text,p_id uuid,
  p_revision bigint,p_state jsonb,p_ticket jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  latest bigint;
  request_key uuid;
begin
  if p_user is null or not exists(select 1 from public.profiles where id=p_user and status='active' and deleted_at is null) then
    return jsonb_build_object('code','AGENT_SCOPE');
  end if;
  if p_action='list' then
    select jsonb_agg(jsonb_build_object('id',id,'status',state->>'status','version',state->'version',
      'updatedAt',floor(extract(epoch from updated_at)*1000)::bigint,'spent',state->'spent',
      'total',jsonb_array_length(state->'steps'),'done',jsonb_array_length(jsonb_path_query_array(state,'$.steps[*] ? (@.state == "done")')))
      order by updated_at desc) into result
      from (select * from private.agent_tasks where user_id=p_user order by updated_at desc limit 80) items;
    return jsonb_build_object('tasks',coalesce(result,'[]'::jsonb));
  end if;
  if p_id is null then return jsonb_build_object('code','AGENT_INVALID'); end if;
  if p_action='history' then
    select jsonb_agg(jsonb_build_object('version',version,'status',state->>'status','spent',state->'spent',
      'savedAt',floor(extract(epoch from saved_at)*1000)::bigint) order by version desc) into result
      from (select version,saved_at,state from private.agent_task_versions
        where user_id=p_user and task_id=p_id order by version desc limit 100) items;
    return jsonb_build_object('versions',coalesce(result,'[]'::jsonb));
  end if;
  if p_action='version' then
    select state into result from private.agent_task_versions
      where user_id=p_user and task_id=p_id and version=p_revision;
    return jsonb_build_object('task',result);
  end if;
  if p_action='get' then
    select state into result from private.agent_tasks where user_id=p_user and id=p_id;
    return jsonb_build_object('task',result);
  end if;
  request_key:=(p_ticket->>'rid')::uuid;
  if p_action='bill' then
    return jsonb_build_object('receipt',private.agent_receipt(p_user,p_id,request_key));
  end if;
  if p_action='external' then
    update private.agent_tickets set external_result=p_ticket->>'status'
      where user_id=p_user and rid=request_key and task_id=p_id and source='own_key' and external_result is null;
    return jsonb_build_object('receipt',private.agent_receipt(p_user,p_id,request_key));
  end if;
  if p_action is distinct from 'save' or p_state is null or (p_state->>'id')::uuid is distinct from p_id then
    return jsonb_build_object('code','AGENT_INVALID');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('agent:'||p_user::text||':'||p_id::text,0));
  select revision into latest from private.agent_tasks where user_id=p_user and id=p_id;
  if coalesce(latest,0) is distinct from p_revision then return jsonb_build_object('code','AGENT_CONFLICT'); end if;
  if p_ticket->>'action'='approve' then
    -- Only the exact amount returned by the original settlement can be released.
    update private.agent_tickets set limit_units=approval_units,approval_units=null
      where user_id=p_user and task_id=p_id and rid=request_key and source='platform'
        and approval_units>limit_units and approval_units=(p_ticket->>'limit')::bigint;
    if not found then return jsonb_build_object('code','AGENT_CONFLICT'); end if;
    p_ticket:=null;
  end if;
  if p_ticket is not null then
    if exists(select 1 from private.agent_tickets where user_id=p_user and rid=request_key)
      or exists(select 1 from private.ai_chat_requests where user_id=p_user and request_id=request_key)
      or exists(select 1 from private.ppt_requests where user_id=p_user and request_id=request_key)
      or exists(select 1 from private.canvas_text_requests where user_id=p_user and request_id=request_key)
      or exists(select 1 from public.generation_jobs where user_id=p_user and request_id=request_key)
      or exists(select 1 from public.video_jobs where user_id=p_user and request_id=request_key)
      or exists(select 1 from public.music_jobs where user_id=p_user and request_id=request_key)
      or exists(select 1 from public.seed_audio_jobs where user_id=p_user and request_id=request_key) then
      return jsonb_build_object('code','AGENT_DUPLICATE');
    end if;
    if p_ticket->>'source'='platform' then
      if exists(select 1 from private.model_pauses where model=p_ticket->>'model' and paused) then
        return jsonb_build_object('code','AGENT_PAUSED');
      end if;
      if coalesce((select balance from public.credit_accounts where user_id=p_user),0)*10000<(p_ticket->>'limit')::bigint then
        return jsonb_build_object('code','AGENT_BALANCE');
      end if;
    end if;
  end if;
  if latest is not null then
    if (p_state->>'version')::integer < (select (state->>'version')::integer from private.agent_tasks where user_id=p_user and id=p_id) then
      return jsonb_build_object('code','AGENT_CONFLICT');
    end if;
    insert into private.agent_task_versions(user_id,task_id,version,state)
      select user_id,id,(state->>'version')::integer,state from private.agent_tasks
      where user_id=p_user and id=p_id and (state->>'version')::integer < (p_state->>'version')::integer;
  end if;
  result:=jsonb_set(p_state,'{revision}',to_jsonb(p_revision+1));
  insert into private.agent_tasks(user_id,id,revision,state) values (p_user,p_id,p_revision+1,result)
    on conflict(user_id,id) do update set revision=excluded.revision,state=excluded.state,updated_at=now();
  if p_ticket is not null then
    insert into private.agent_tickets(user_id,task_id,rid,runner,model,source,limit_units)
      values(p_user,p_id,request_key,p_ticket->>'runner',p_ticket->>'model',p_ticket->>'source',(p_ticket->>'limit')::bigint);
  end if;
  return jsonb_build_object('task',result);
exception when unique_violation then
  return jsonb_build_object('code','AGENT_DUPLICATE');
end; $$;

create function public.agent_checkpoint_v1(p_user uuid,p_action text,p_id uuid,
  p_revision bigint,p_state jsonb,p_ticket jsonb) returns jsonb
language sql security invoker set search_path='' as $$
  select private.agent_checkpoint_v1(p_user,p_action,p_id,p_revision,p_state,p_ticket);
$$;
revoke all on function private.agent_checkpoint_v1(uuid,text,uuid,bigint,jsonb,jsonb),
  public.agent_checkpoint_v1(uuid,text,uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
grant execute on function private.agent_checkpoint_v1(uuid,text,uuid,bigint,jsonb,jsonb),
  public.agent_checkpoint_v1(uuid,text,uuid,bigint,jsonb,jsonb) to service_role;
