-- Existing jobs keep both their original rate snapshots and settlement rules.
-- Only a service-role backend may increase a hold or store an inert draft.
set local lock_timeout = '5s';

alter table private.ai_chat_requests add column metered boolean not null default false;
alter table private.ppt_requests add column metered boolean not null default false;
alter table private.canvas_text_requests add column metered boolean not null default false;
alter table public.tavern_requests add column metered boolean not null default false;

create function private.extend_text_budget(
  p_scope text, p_user_id uuid, p_request_id uuid, p_target numeric, p_source text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  b numeric; held numeric(18,4); extra numeric(18,4); task_kind text; task_model text;
begin
  if p_target is null or p_target<0 or p_target>'99999999999999.9999'::numeric
     or (p_source is not null and (p_scope <> 'ai_chat' or octet_length(p_source) not between 1 and 98304)) then
    raise exception 'invalid budget target';
  end if;
  -- Lock in the same order as begin/finish across all four ledgers.
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then raise exception 'missing credit account'; end if;
  case p_scope
    when 'ai_chat' then
      select reserved,kind,model into held,task_kind,task_model from private.ai_chat_requests
        where user_id=p_user_id and request_id=p_request_id and metered and status='processing' for update;
    when 'ppt' then
      select reserved,kind,model into held,task_kind,task_model from private.ppt_requests
        where user_id=p_user_id and request_id=p_request_id and metered and status='processing' for update;
    when 'canvas' then
      select reserved,kind,requested_model into held,task_kind,task_model from private.canvas_text_requests
        where user_id=p_user_id and request_id=p_request_id and metered and status='processing' for update;
    when 'tavern' then
      select reserved_credits,kind,model into held,task_kind,task_model from public.tavern_requests
        where user_id=p_user_id and request_id=p_request_id and metered and billing_status='held' for update;
    else raise exception 'invalid budget scope';
  end case;
  if held is null then raise exception 'inactive request'; end if;
  if p_source is not null and task_kind not in ('game_free','3d_free','game_demo','3d_demo') then
    raise exception 'unexpected source draft';
  end if;
  if p_scope='tavern' then p_target := least(p_target,100000); end if;
  extra := greatest(0,least(b,ceil(p_target*10000)/10000-held));
  if extra>0 then
    held := held+extra;
    update public.credit_accounts set balance=balance-extra,updated_at=now() where user_id=p_user_id
      returning balance into b;
    case p_scope
      when 'ai_chat' then update private.ai_chat_requests set reserved=held where user_id=p_user_id and request_id=p_request_id;
      when 'ppt' then update private.ppt_requests set reserved=held where user_id=p_user_id and request_id=p_request_id;
      when 'canvas' then update private.canvas_text_requests set reserved=held where user_id=p_user_id and request_id=p_request_id;
      when 'tavern' then update public.tavern_requests set reserved_credits=held where user_id=p_user_id and request_id=p_request_id;
    end case;
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'reserve',-extra,p_scope||'-extend:'||p_user_id::text||':'||p_request_id::text||':'||held::text,
             jsonb_build_object('media_type',p_scope,'kind',task_kind,'model',task_model,'request_id',p_request_id,
                                'reserved_credits',held::text,'incremental',true));
  end if;
  -- Reuse the private result field and its 24-hour cleanup. Drafts are
  -- distinct from replies, never treated as runnable projects or successes.
  if p_source is not null then
    update private.ai_chat_requests set result=jsonb_build_object('checkpoint_source',p_source)
      where user_id=p_user_id and request_id=p_request_id
        and starts_with(p_source,coalesce(result->>'checkpoint_source',''));
  end if;
  return jsonb_build_object('held',held::text,
    'available',(case when p_scope='tavern' then least(100000,held+b) else held+b end)::text);
end; $$;

create function public.extend_text_budget(
  p_scope text, p_user_id uuid, p_request_id uuid, p_target numeric, p_source text default null
) returns jsonb language sql security invoker set search_path='' as $$
  select private.extend_text_budget(p_scope,p_user_id,p_request_id,p_target,p_source);
$$;
revoke all on function public.extend_text_budget(text,uuid,uuid,numeric,text),
  private.extend_text_budget(text,uuid,uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.extend_text_budget(text,uuid,uuid,numeric,text),
  private.extend_text_budget(text,uuid,uuid,numeric,text) to service_role;

create or replace function private.begin_ai_chat_request(p_user_id uuid,p_request_id uuid,p_model text,p_kind text,
  p_fingerprint text,p_input_bound integer,p_output_bound integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.ai_chat_requests; b numeric; hold numeric; rate jsonb; stale uuid;
begin
  if p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_kind is null or p_kind not in ('chat','3d_free','3d_demo','game_free','game_demo','blender')
      or p_input_bound is null or p_output_bound is null
     or p_input_bound not between 1 and 250000 or p_output_bound not between 1 and 16000 then
    return jsonb_build_object('code','AI_CHAT_INPUT_INVALID'); end if;
  if p_model is null or p_model not in ('gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash') then
    return jsonb_build_object('code','AI_CHAT_INPUT_INVALID'); end if;
  perform 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null for update;
  if not found then return jsonb_build_object('code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('code','EMAIL_UNVERIFIED'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  for stale in select request_id from private.ai_chat_requests where user_id=p_user_id and status='processing'
      and created_at<now()-interval '15 minutes' loop
    perform private.finish_ai_chat_request(p_user_id,stale,null,null,'AI_CHAT_RESULT_EXPIRED');
  end loop;
  select * into j from private.ai_chat_requests where user_id=p_user_id and request_id=p_request_id;
  if found then
    if j.fingerprint<>p_fingerprint or j.model<>p_model or j.kind<>p_kind then
      return jsonb_build_object('code','AI_CHAT_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.ai_chat_view(j));
  end if;
  if (select count(*) from private.ai_chat_requests where user_id=p_user_id and status='processing')>=3 then
    return jsonb_build_object('code','AI_CHAT_PENDING_LIMIT'); end if;
  select snapshot->p_model, held into rate,hold
    from private.text_price_hold('ai_chat',p_model,p_input_bound,p_output_bound);
  if hold is null then return jsonb_build_object('code','AI_CHAT_INPUT_INVALID'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id;
  hold := least(hold,0.05,b);
  if b<=0 then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.ai_chat_requests(metered,user_id,request_id,fingerprint,model,kind,reserved,input_rate,output_rate,cache_rate,cache_write_rate)
    values(true,p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,
      (rate->>'input')::numeric, (rate->>'output')::numeric,
      (rate->>'cache_read')::numeric, (rate->>'cache_write')::numeric) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'ai_chat-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','ai_chat','request_id',p_request_id,'kind',p_kind,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,
    'meter',jsonb_build_object('held',hold::text,'available',(b)::text,'rates',jsonb_build_object(p_model,rate)),
    'request',private.ai_chat_view(j));
end; $$;

create or replace function private.begin_ppt_request(p_user_id uuid,p_request_id uuid,p_model text,p_kind text,
  p_fingerprint text,p_input_bound integer,p_output_bound integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.ppt_requests; b numeric; hold numeric; rate jsonb; stale uuid;
begin
  if p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_kind is null or p_kind not in ('generate','outline','page','edit','chat') or p_input_bound is null or p_output_bound is null
     or p_input_bound not between 1 and 250000 or p_output_bound not between 1 and 16000 then
    return jsonb_build_object('code','PPT_INPUT_INVALID'); end if;
  if p_model is null or p_model not in ('gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash') then
    return jsonb_build_object('code','PPT_INPUT_INVALID'); end if;
  perform 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null for update;
  if not found then return jsonb_build_object('code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('code','EMAIL_UNVERIFIED'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  for stale in select request_id from private.ppt_requests where user_id=p_user_id and status='processing'
      and created_at<now()-interval '15 minutes' loop
    perform private.finish_ppt_request(p_user_id,stale,null,null,'PPT_RESULT_EXPIRED');
  end loop;
  select * into j from private.ppt_requests where user_id=p_user_id and request_id=p_request_id;
  if found then
    if j.fingerprint<>p_fingerprint or j.model<>p_model or j.kind<>p_kind then
      return jsonb_build_object('code','PPT_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.ppt_view(j));
  end if;
  if (select count(*) from private.ppt_requests where user_id=p_user_id and status='processing')>=3 then
    return jsonb_build_object('code','PPT_PENDING_LIMIT'); end if;
  select snapshot->p_model, held into rate,hold
    from private.text_price_hold('ppt',p_model,p_input_bound,p_output_bound);
  if hold is null then return jsonb_build_object('code','PPT_INPUT_INVALID'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id;
  hold := least(hold,0.05,b);
  if b<=0 then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.ppt_requests(metered,user_id,request_id,fingerprint,model,kind,reserved,input_rate,output_rate,cache_rate,cache_write_rate)
    values(true,p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,
      (rate->>'input')::numeric, (rate->>'output')::numeric,
      (rate->>'cache_read')::numeric, (rate->>'cache_write')::numeric) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'ppt-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','ppt','request_id',p_request_id,'kind',p_kind,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,
    'meter',jsonb_build_object('held',hold::text,'available',(b)::text,'rates',jsonb_build_object(p_model,rate)),
    'request',private.ppt_view(j));
end; $$;

create or replace function private.begin_canvas_text_request(p_user_id uuid,p_request_id uuid,p_model text,p_kind text,
  p_fingerprint text,p_input_bound integer,p_output_bound integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  j private.canvas_text_requests; balance_now numeric; hold numeric; stale uuid;
  rates jsonb;
begin
  if p_request_id is null or p_model is distinct from 'gpt-6.3-astra' or p_kind is null
     or p_kind not in ('prompt','storyboard') or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_input_bound is null or p_input_bound not between 1 and 125000
     or p_output_bound is null or p_output_bound not between 1 and 16000 then
    return jsonb_build_object('code','CANVAS_AI_INPUT_INVALID'); end if;
  perform 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null for update;
  if not found then return jsonb_build_object('code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('code','EMAIL_UNVERIFIED'); end if;
  perform 1 from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  for stale in select request_id from private.canvas_text_requests where user_id=p_user_id
    and status='processing' and created_at<now()-interval '15 minutes' loop
    perform private.read_canvas_text_request(p_user_id,stale);
  end loop;
  select * into j from private.canvas_text_requests where user_id=p_user_id and request_id=p_request_id;
  if found then
    if j.kind<>p_kind or j.requested_model<>p_model or j.fingerprint<>p_fingerprint then
      return jsonb_build_object('code','CANVAS_AI_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.canvas_text_view(j));
  end if;
  if (select count(*) from private.canvas_text_requests where user_id=p_user_id and status='processing')>=3 then
    return jsonb_build_object('code','CANVAS_AI_PENDING_LIMIT'); end if;
  select snapshot, held into rates,hold
    from private.text_price_hold('canvas',p_model,p_input_bound,p_output_bound);
  if hold is null then return jsonb_build_object('code','CANVAS_AI_INPUT_INVALID'); end if;
  select balance into balance_now from public.credit_accounts where user_id=p_user_id;
  hold := least(hold,0.05,balance_now);
  if balance_now<=0 then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.canvas_text_requests(metered,user_id,request_id,requested_model,kind,fingerprint,reserved,model_rates)
    values(true,p_user_id,p_request_id,p_model,p_kind,p_fingerprint,hold,rates) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'canvas-text-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','canvas','kind',p_kind,'request_id',p_request_id,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,
    'meter',jsonb_build_object('held',hold::text,'available',(balance_now)::text,'rates',rates),
    'request',private.canvas_text_view(j));
end; $$;

create or replace function private.reserve_tavern_text(
  p_user_id uuid,p_request_id uuid,p_fingerprint text,p_model text,p_kind text,
  p_input_bound integer,p_output_bound integer,p_input_text text,p_legacy_hold numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  j public.tavern_requests; b numeric; p public.profiles; hold numeric; rate jsonb;
begin
  if p_user_id is null or p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_model is distinct from 'deepseek-v4.1-flash' or p_kind is null or p_kind not in ('chat','summary','assist') then
    return jsonb_build_object('ok',false,'code','TAVERN_INPUT_INVALID'); end if;
  if p_legacy_hold is null then
    -- The input bound counts UTF-8 bytes plus framing, not the model's token limit.
    if p_input_text is null or p_input_text='' or p_input_bound is null or p_input_bound < 1
       or p_output_bound is null or p_output_bound not between 64 and 4096 then
      return jsonb_build_object('ok',false,'code','TAVERN_INPUT_INVALID'); end if;
  elsif p_legacy_hold <= 0 or p_legacy_hold > 100000 or trunc(p_legacy_hold,4) <> p_legacy_hold then
    return jsonb_build_object('ok',false,'code','TAVERN_INPUT_INVALID');
  end if;
  -- Same lock order as legacy image reservations: profile, account, request.
  select * into p from public.profiles where id=p_user_id for update;
  if not found or p.status <> 'active' or p.deleted_at is not null then
    return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS'); end if;
  select * into j from public.tavern_requests where user_id=p_user_id and request_id=p_request_id for update;
  if found then
    if j.request_fingerprint <> p_fingerprint or coalesce(j.requested_model,j.model) <> p_model or j.kind <> p_kind
       or (p_legacy_hold is not null and j.reserved_credits <> p_legacy_hold) then
      return jsonb_build_object('ok',false,'code','TAVERN_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.tavern_request_view(j),'balance',b::text);
  end if;
  if (select count(*) from public.tavern_requests where user_id=p_user_id and billing_status='held') >= 3 then
    return jsonb_build_object('ok',false,'code','TAVERN_PENDING_LIMIT'); end if;
  select snapshot->p_model, held into rate,hold
    from private.text_price_hold('tavern',p_model,p_input_bound,p_output_bound);
  if rate is null then return jsonb_build_object('ok',false,'code','TAVERN_INPUT_INVALID'); end if;
  hold := coalesce(p_legacy_hold,hold);
  if hold is null or hold <= 0 or hold > 100000 then
    return jsonb_build_object('ok',false,'code','TAVERN_INPUT_INVALID'); end if;
  if p_legacy_hold is null and b>0 then hold := least(hold,0.05,b); end if;
  if b < hold then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS'); end if;
  insert into public.tavern_requests(metered,user_id,request_id,request_fingerprint,model,kind,reserved_credits,
      rate_snapshot,input_text,input_expires_at)
    values(p_legacy_hold is null,p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,rate,p_input_text,
      case when p_input_text is not null then now()+interval '72 hours' end) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now()
    where user_id=p_user_id returning balance into b;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'tavern-reserve:'||j.id::text,
      jsonb_build_object('media_type','tavern','kind',p_kind,'request_id',p_request_id,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,
    'meter',case when p_legacy_hold is null then jsonb_build_object('held',hold::text,'available',least(100000,b+hold)::text,'rates',jsonb_build_object(p_model,rate)) end,
    'request',private.tavern_request_view(j),'balance',b::text);
end; $$;

create or replace function private.finish_tavern_request(p_user_id uuid,p_request_id uuid,p_outcome text,
  p_usage jsonb,p_response_text text,p_error_code text,p_actor_id uuid default null,p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j public.tavern_requests; b numeric; charge numeric; refund numeric; meta jsonb; u jsonb;
begin
  if p_user_id is null or p_request_id is null or p_outcome is null
     or p_outcome not in ('completed','not_submitted','rejected','unknown')
     or char_length(p_response_text)>65536
     or (p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{1,100}$') then
    return jsonb_build_object('ok',false,'code','TAVERN_EVENT_INVALID'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('ok',false,'code','TAVERN_NOT_FOUND'); end if;
  select * into j from public.tavern_requests where user_id=p_user_id and request_id=p_request_id for update;
  if not found then return jsonb_build_object('ok',false,'code','TAVERN_NOT_FOUND'); end if;
  -- Terminal accounting never repeats or changes, including a late failure event.
  if j.billing_status in ('settled','refunded') then
    return jsonb_build_object('ok',true,'request',private.tavern_request_view(j),'balance',b::text); end if;
  if p_actor_id is not null and j.status='reserved' and j.created_at > now()-interval '5 minutes' then
    return jsonb_build_object('ok',false,'code','TAVERN_REVIEW_NOT_READY'); end if;
  if p_outcome='completed' then
    u := private.tavern_usage(p_usage);
    charge := private.tavern_snapshot_charge(j,u);
    if j.metered and ((u->>'total_tokens')::numeric>266000 or charge>100000) then charge := null; end if;
  end if;
  -- Only an explicitly authorized administrator can change a completed review.
  if j.billing_status='awaiting_review' and p_actor_id is null
     and not (p_outcome='completed' and charge is not null and charge<=j.reserved_credits) then
    return jsonb_build_object('ok',true,'request',private.tavern_request_view(j),'balance',b::text); end if;
  meta := jsonb_build_object('media_type','tavern','kind',j.kind,'request_id',j.request_id,
    'model',j.model,'pricing_version',j.pricing_version,'reserved_credits',j.reserved_credits::text);
  if p_actor_id is not null then
    if not exists(select 1 from public.profiles p join auth.users a on a.id=p.id
      where p.id=p_actor_id and p.role='admin' and p.status='active' and p.deleted_at is null
        and a.email_confirmed_at is not null) then
      return jsonb_build_object('ok',false,'code','ADMIN_REQUIRED'); end if;
    meta := meta || jsonb_build_object('admin_user_id',p_actor_id,'reason',p_reason);
  end if;
  if p_outcome='completed' then
    if j.metered and j.billing_status='held' and charge>j.reserved_credits then
      j.reserved_credits := (private.extend_text_budget('tavern',p_user_id,p_request_id,charge)->>'held')::numeric;
      meta := meta || jsonb_build_object('reserved_credits',j.reserved_credits::text);
      if charge>j.reserved_credits then
        meta := meta || jsonb_build_object('balance_capped',true,'measured_credits',charge::text);
        charge := j.reserved_credits;
      end if;
    end if;
    if charge is null or charge > j.reserved_credits then
      if p_actor_id is not null then return jsonb_build_object('ok',false,'code','TAVERN_USAGE_UNSETTLEABLE'); end if;
      update public.tavern_requests set status='completed',billing_status='awaiting_review',usage=u,
        response_text=p_response_text,response_expires_at=case when p_response_text is not null then now()+interval '72 hours' end,
        error_code=case when charge is null then 'TAVERN_USAGE_UNCONFIRMED' else 'TAVERN_RESERVE_EXCEEDED' end,
        updated_at=now() where id=j.id returning * into j;
      return jsonb_build_object('ok',true,'request',private.tavern_request_view(j),'balance',b::text);
    end if;
    refund := j.reserved_credits-charge;
    update public.credit_accounts set balance=balance+refund,total_spent=total_spent+charge,
      total_refunded=total_refunded+refund,updated_at=now() where user_id=p_user_id returning balance into b;
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'spend',0,'tavern-spend:'||j.id::text,meta||jsonb_build_object('charged_credits',charge::text,'usage',u));
    if refund>0 then
      insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
        values(p_user_id,'refund',refund,'tavern-refund:'||j.id::text,meta||jsonb_build_object('reason',coalesce(p_reason,'unused_reservation')));
    end if;
    update public.tavern_requests set status='completed',billing_status='settled',charged_credits=charge,usage=u,
      response_text=case when p_actor_id is null then p_response_text else response_text end,
      response_expires_at=case when p_actor_id is null and p_response_text is not null then now()+interval '72 hours' else response_expires_at end,
      error_code=case when j.metered and p_error_code='TAVERN_BALANCE_EXHAUSTED' then p_error_code end,
      settled_at=now(),updated_at=now(),
      review_resolution=case when p_actor_id is not null then jsonb_build_object('actor_id',p_actor_id,'action','settle','reason',p_reason,'resolved_at',now()) end
      where id=j.id returning * into j;
  elsif p_outcome in ('not_submitted','rejected') then
    update public.credit_accounts set balance=balance+j.reserved_credits,total_refunded=total_refunded+j.reserved_credits,
      updated_at=now() where user_id=p_user_id returning balance into b;
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'refund',j.reserved_credits,'tavern-refund:'||j.id::text,
        meta||jsonb_build_object('reason',coalesce(p_reason,p_outcome)));
    update public.tavern_requests set status=case when status='completed' then status else 'failed' end,
      billing_status='refunded',charged_credits=0,error_code=p_error_code,settled_at=now(),updated_at=now(),
      review_resolution=case when p_actor_id is not null then jsonb_build_object('actor_id',p_actor_id,'action','refund','reason',p_reason,'resolved_at',now()) end
      where id=j.id returning * into j;
  else
    update public.tavern_requests set status='unknown',error_code=p_error_code,updated_at=now()
      where id=j.id returning * into j;
  end if;
  return jsonb_build_object('ok',true,'request',private.tavern_request_view(j),'balance',b::text);
end; $$;

create or replace function private.finish_ai_chat_request(p_user_id uuid,p_request_id uuid,p_result jsonb,p_usage jsonb,p_error_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare draft text; invoice numeric; j private.ai_chat_requests; u jsonb; i numeric; o numeric; c numeric; m numeric; w numeric := 0; price numeric;
  refund numeric; meta jsonb; reason text := p_error_code; ledger_key text;
begin
  perform 1 from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','AI_CHAT_NOT_FOUND'); end if;
  select * into j from private.ai_chat_requests where user_id=p_user_id and request_id=p_request_id for update;
  if not found then return jsonb_build_object('code','AI_CHAT_NOT_FOUND'); end if;
  if j.status <> 'processing' then return jsonb_build_object('ok',true,'request',private.ai_chat_view(j)); end if;
  if reason is not null and reason !~ '^AI_CHAT_[A-Z_]{1,80}$' then raise exception 'invalid outcome'; end if;
  if p_result is not null and (reason is not null or jsonb_typeof(p_result)<>'object'
      or p_result - 'reply' - 'balance_exhausted' <> '{}'::jsonb
      or (p_result ? 'balance_exhausted' and (not j.metered or j.kind not in ('chat','blender') or p_result->'balance_exhausted'<>'true'::jsonb))
      or jsonb_typeof(p_result->'reply') is distinct from 'string'
      or p_result->>'reply' !~ '[^[:space:]]' or octet_length(p_result::text)>524288)
    then raise exception 'invalid reply'; end if;
  if p_result is null and reason is null then raise exception 'missing AI_CHAT outcome'; end if;
  if p_result is null and j.metered and j.kind in ('game_free','3d_free','game_demo','3d_demo')
     and reason in ('AI_CHAT_TIMEOUT','AI_CHAT_RESPONSE_INTERRUPTED','AI_CHAT_BALANCE_EXHAUSTED',
                    'AI_CHAT_RESULT_EXPIRED','AI_CHAT_OUTPUT_LIMIT','AI_CHAT_BUDGET_UNAVAILABLE') then
    draft := j.result->>'checkpoint_source';
    if jsonb_typeof(p_usage->'checkpoint_source')='string' and octet_length(p_usage->>'checkpoint_source') between 1 and 98304
       and starts_with(p_usage->>'checkpoint_source',coalesce(draft,'')) then
      draft := p_usage->>'checkpoint_source';
    end if;
  end if;
  -- Never copy source into usage, transaction metadata or analytics.
  if jsonb_typeof(p_usage)='object' then p_usage := p_usage-'checkpoint_source'; end if;
  u := private.tavern_usage(p_usage);
  if p_usage->'cache_write_tokens' is not null and p_usage->'cache_write_tokens'<>'null'::jsonb then
    if jsonb_typeof(p_usage->'cache_write_tokens')='number' then w := (p_usage->>'cache_write_tokens')::numeric;
    else w := null; end if;
    if w is null or w<0 or w>9007199254740991 or trunc(w)<>w then
      u := jsonb_set(u,'{status}','"invalid"');
    else
      u := u || jsonb_build_object('cache_write_tokens',w);
    end if;
  end if;
  -- Only deliverable work with consistent measured usage may spend credits. If a
  -- vendor loses its counters, preserve the result at no charge rather than guessing.
  if p_result is not null or draft is not null then
    i := (u->>'input_tokens')::numeric; o := (u->>'output_tokens')::numeric;
    m := (u->>'cache_miss_tokens')::numeric;
    c := coalesce((u->>'cache_read_tokens')::numeric, i-m, 0);
    if u->>'status'='confirmed' and i is not null and o is not null
       and (u->>'total_tokens')::numeric=i+o and c between 0 and i and w between 0 and i-c
       and (w=0 or j.cache_write_rate is not null)
       and (m is null or m=i-c) and coalesce((u->>'reasoning_tokens')::numeric,0)<=o then
      price := ceil(((i-c-w)*j.input_rate + o*j.output_rate + c*j.cache_rate + w*coalesce(j.cache_write_rate,0))/100)/10000;
    end if;
    -- Reject impossible provider counters beyond the entire supported context,
    -- not ordinary overruns of the initial hold or the estimated input.
    if j.metered and i+o>266000 then price := null; end if;
    if j.metered and price>j.reserved then
      invoice := price;
      j.reserved := (private.extend_text_budget('ai_chat',p_user_id,p_request_id,least(price,99999999999999.9999))->>'held')::numeric;
      price := least(price,j.reserved);
    end if;
    if draft is null and (price is null or price>j.reserved) then reason := 'AI_CHAT_USAGE_UNCONFIRMED'; end if;
  end if;
  if price is null or (reason is not null and draft is null) then price := 0; end if;
  refund := j.reserved-price;
  ledger_key := p_user_id::text || ':' || p_request_id::text;
  meta := jsonb_build_object('media_type','ai_chat','kind',j.kind,'request_id',p_request_id,
    'model',j.model,'pricing_version',1,'reserved_credits',j.reserved::text);
  if invoice>price then
    meta := meta || jsonb_build_object('balance_capped',true,'measured_credits',invoice::text);
  end if;
  update public.credit_accounts set balance=balance+refund,total_spent=total_spent+price,
    total_refunded=total_refunded+refund,updated_at=now() where user_id=p_user_id;
  if reason is null or price>0 then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'spend',0,'ai_chat-spend:'||ledger_key,meta||jsonb_build_object('charged_credits',price::text,'usage',u));
  end if;
  if refund>0 then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'refund',refund,'ai_chat-refund:'||ledger_key,
        meta || jsonb_build_object('reason',coalesce(reason,'unused_reservation')));
  end if;
  update private.ai_chat_requests set status=case when p_result is null then 'failed' else 'succeeded' end,
    result=case when draft is not null then jsonb_build_object('checkpoint_source',draft) else p_result end,
    usage=u,charged=price,error_code=reason,finished_at=now()
    where user_id=p_user_id and request_id=p_request_id returning * into j;
  return jsonb_build_object('ok',true,'request',private.ai_chat_view(j));
end; $$;

create or replace function private.ai_chat_view(j private.ai_chat_requests) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'request_id',j.request_id,'kind',j.kind,'model',j.model,'status',j.status,'error_code',j.error_code,
    'created_at',j.created_at,'finished_at',j.finished_at))
    || jsonb_build_object('billing',jsonb_build_object('status',case when j.status = 'processing' then 'held'
        when j.error_code is not null and coalesce(j.charged,0)=0 then 'refunded' else 'settled' end,
        'reserved_credits',j.reserved::text,'charged_credits',j.charged::text,'usage',j.usage))
    || coalesce(j.result,'{}'::jsonb);
$$;

create or replace function private.finish_ppt_request(p_user_id uuid,p_request_id uuid,p_result jsonb,p_usage jsonb,p_error_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare invoice numeric; j private.ppt_requests; u jsonb; i numeric; o numeric; c numeric; m numeric; w numeric := 0; price numeric;
  refund numeric; meta jsonb; reason text := p_error_code; ledger_key text; result_key text;
begin
  perform 1 from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','PPT_NOT_FOUND'); end if;
  select * into j from private.ppt_requests where user_id=p_user_id and request_id=p_request_id for update;
  if not found then return jsonb_build_object('code','PPT_NOT_FOUND'); end if;
  if j.status <> 'processing' then return jsonb_build_object('ok',true,'request',private.ppt_view(j)); end if;
  if reason is not null and reason !~ '^PPT_[A-Z_]{1,80}$' then raise exception 'invalid outcome'; end if;
  if p_result is not null then
    result_key := case j.kind
      when 'generate' then 'deck'
      when 'outline' then 'outline'
      when 'page' then 'slide'
      when 'edit' then 'slide'
      when 'chat' then 'reply'
    end;
    if reason is not null or jsonb_typeof(p_result) <> 'object'
       or octet_length(p_result::text)>524288 then raise exception 'invalid PPT result'; end if;
    if p_result - result_key <> '{}'::jsonb or jsonb_typeof(p_result->result_key) is distinct from
       (case when j.kind='chat' then 'string' else 'object' end)
       or (j.kind='chat' and p_result->>'reply' !~ '[^[:space:]]') then
      raise exception 'invalid PPT result';
    end if;
    if j.kind in ('outline','page') and (
         jsonb_typeof(p_result->result_key->'title') is distinct from 'string'
         or p_result->result_key->>'title' !~ '[^[:space:]]'
       ) then raise exception 'invalid PPT result'; end if;
    if j.kind='outline' then
      if jsonb_typeof(p_result#>'{outline,slides}') is distinct from 'array' then
        raise exception 'invalid PPT result';
      end if;
      if jsonb_array_length(p_result#>'{outline,slides}') not between 1 and 16 or exists (
        select 1 from jsonb_array_elements(p_result#>'{outline,slides}') entry
        where jsonb_typeof(entry->'title') is distinct from 'string' or entry->>'title' !~ '[^[:space:]]'
           or jsonb_typeof(entry->'brief') is distinct from 'string' or entry->>'brief' !~ '[^[:space:]]'
      ) then raise exception 'invalid PPT result'; end if;
    elsif j.kind='page' then
      if jsonb_typeof(p_result#>'{slide,id}') is distinct from 'string'
         or p_result#>>'{slide,id}' !~ '^[A-Za-z0-9_-]{1,80}$'
         or jsonb_typeof(p_result#>'{slide,elements}') is distinct from 'array' then
        raise exception 'invalid PPT result';
      end if;
      if not exists (
        select 1 from jsonb_array_elements(p_result#>'{slide,elements}') e
        where e->>'type'='text' and jsonb_typeof(e->'text')='string' and e->>'text' ~ '[^[:space:]]'
      ) then raise exception 'invalid PPT result'; end if;
    end if;
  end if;
  if p_result is null and reason is null then raise exception 'missing PPT outcome'; end if;
  u := private.tavern_usage(p_usage);
  if p_usage->'cache_write_tokens' is not null and p_usage->'cache_write_tokens'<>'null'::jsonb then
    if jsonb_typeof(p_usage->'cache_write_tokens')='number' then w := (p_usage->>'cache_write_tokens')::numeric;
    else w := null; end if;
    if w is null or w<0 or w>9007199254740991 or trunc(w)<>w then
      u := jsonb_set(u,'{status}','"invalid"');
    else
      u := u || jsonb_build_object('cache_write_tokens',w);
    end if;
  end if;
  -- Only deliverable work with consistent measured usage may spend credits. If a
  -- vendor loses its counters, preserve the result at no charge rather than guessing.
  if p_result is not null then
    i := (u->>'input_tokens')::numeric; o := (u->>'output_tokens')::numeric;
    m := (u->>'cache_miss_tokens')::numeric;
    c := coalesce((u->>'cache_read_tokens')::numeric, i-m, 0);
    if u->>'status'='confirmed' and i is not null and o is not null
       and (u->>'total_tokens')::numeric=i+o and c between 0 and i and w between 0 and i-c
       and (w=0 or j.cache_write_rate is not null)
       and (m is null or m=i-c) and coalesce((u->>'reasoning_tokens')::numeric,0)<=o then
      price := ceil(((i-c-w)*j.input_rate + o*j.output_rate + c*j.cache_rate + w*coalesce(j.cache_write_rate,0))/100)/10000;
    end if;
    -- Reject impossible provider counters beyond the entire supported context,
    -- not ordinary overruns of the initial hold or the estimated input.
    if j.metered and i+o>266000 then price := null; end if;
    if j.metered and price>j.reserved then
      invoice := price;
      j.reserved := (private.extend_text_budget('ppt',p_user_id,p_request_id,least(price,99999999999999.9999))->>'held')::numeric;
      price := least(price,j.reserved);
    end if;
    if price is null or price>j.reserved then reason := 'PPT_USAGE_UNCONFIRMED'; end if;
  end if;
  if reason is not null then price := 0; end if;
  refund := j.reserved-price;
  ledger_key := p_user_id::text || ':' || p_request_id::text;
  meta := jsonb_build_object('media_type','ppt','kind',j.kind,'request_id',p_request_id,
    'model',j.model,'pricing_version',1,'reserved_credits',j.reserved::text);
  if invoice>price then
    meta := meta || jsonb_build_object('balance_capped',true,'measured_credits',invoice::text);
  end if;
  update public.credit_accounts set balance=balance+refund,total_spent=total_spent+price,
    total_refunded=total_refunded+refund,updated_at=now() where user_id=p_user_id;
  if reason is null then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'spend',0,'ppt-spend:'||ledger_key,meta||jsonb_build_object('charged_credits',price::text,'usage',u));
  end if;
  if refund>0 then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
      values(p_user_id,'refund',refund,'ppt-refund:'||ledger_key,
        meta || jsonb_build_object('reason',coalesce(reason,'unused_reservation')));
  end if;
  update private.ppt_requests set status=case when p_result is null then 'failed' else 'succeeded' end,
    result=p_result,usage=u,charged=price,error_code=reason,finished_at=now()
    where user_id=p_user_id and request_id=p_request_id returning * into j;
  return jsonb_build_object('ok',true,'request',private.ppt_view(j));
end; $$;

create or replace function private.finish_canvas_text_request(p_user_id uuid,p_request_id uuid,p_result jsonb,p_usage jsonb,p_error_code text,
  p_model text,p_attempts jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare invoice numeric;
  j private.canvas_text_requests; u jsonb; i numeric; o numeric; c numeric; m numeric; w numeric:=0;
  rates jsonb; attempt_count integer;
  route text[];
  price numeric; refund numeric; reason text:=p_error_code; ledger_key text; meta jsonb;
begin
  perform 1 from public.credit_accounts where user_id=p_user_id for update;
  select * into j from private.canvas_text_requests where user_id=p_user_id and request_id=p_request_id for update;
  if not found then return jsonb_build_object('code','CANVAS_AI_NOT_FOUND'); end if;
  if j.status<>'processing' then return jsonb_build_object('ok',true,'request',private.canvas_text_view(j)); end if;
  if (p_result is null) = (reason is null) or (reason is not null and reason !~ '^CANVAS_AI_[A-Z_]{1,60}$') then
    raise exception 'invalid canvas outcome';
  end if;
  if jsonb_typeof(p_attempts) is distinct from 'array' then raise exception 'invalid canvas attempts'; end if;
  attempt_count:=jsonb_array_length(p_attempts);
  route := array[j.requested_model,'gpt-6.2-sol','deepseek-v4.1-flash'];
  if attempt_count>cardinality(route)
      or p_model is distinct from (p_attempts->-1->>'model')
      or (p_result is not null and attempt_count=0)
      or exists (
        select 1 from jsonb_array_elements(p_attempts) with ordinality as a(attempt,idx)
        where jsonb_typeof(attempt) is distinct from 'object'
          or attempt - 'model' - 'outcome' <> '{}'::jsonb
          or attempt->>'model' is distinct from route[idx]
          or coalesce(attempt->>'outcome','') not in ('timeout','unavailable','succeeded','failed')
          or (idx<attempt_count and attempt->>'outcome' not in ('unavailable','timeout'))
          or (idx=attempt_count and (attempt->>'outcome'='succeeded') <> (p_result is not null))
      ) then raise exception 'invalid canvas attempts'; end if;
  if p_result is not null then
    if jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text)>524288 then
      raise exception 'invalid canvas result';
    elsif j.kind='prompt' then
      if p_result-'prompt'<>'{}'::jsonb or jsonb_typeof(p_result->'prompt') is distinct from 'string'
          or p_result->>'prompt' !~ '[^[:space:]]' or length(p_result->>'prompt')>6000 then raise exception 'invalid canvas prompt'; end if;
    elsif p_result-'shots'<>'{}'::jsonb or jsonb_typeof(p_result->'shots') is distinct from 'array' then
      raise exception 'invalid canvas storyboard';
    elsif jsonb_array_length(p_result->'shots') not between 1 and 16 then raise exception 'invalid shot count';
    elsif exists(
      select 1 from jsonb_array_elements(p_result->'shots') shot
      where jsonb_typeof(shot) is distinct from 'object'
        or jsonb_typeof(shot->'duration') is distinct from 'number'
        or shot->>'duration' !~ '^([1-9]|[12][0-9]|30)$'
        or exists(select 1 from (values ('title',120),('description',2000),('camera',500),
                ('imagePrompt',6000),('videoPrompt',6000)) fields(k,lim)
          where jsonb_typeof(shot->k) is distinct from 'string'
             or shot->>k !~ '[^[:space:]]' or length(shot->>k)>lim)
    ) then raise exception 'invalid canvas shot';
    end if;
  end if;
  u:=private.tavern_usage(p_usage);
  if p_result is not null then
    rates:=j.model_rates->p_model;
    if p_usage->'cache_write_tokens' is not null and p_usage->'cache_write_tokens'<>'null'::jsonb then
      if jsonb_typeof(p_usage->'cache_write_tokens')='number' then w:=(p_usage->>'cache_write_tokens')::numeric;
      else w:=null; end if;
      if w is null or w<0 or w>9007199254740991 or trunc(w)<>w then
        u:=jsonb_set(u,'{status}','"invalid"');
      else u:=u||jsonb_build_object('cache_write_tokens',w); end if;
    end if;
    i:=(u->>'input_tokens')::numeric; o:=(u->>'output_tokens')::numeric;
    m:=(u->>'cache_miss_tokens')::numeric; c:=coalesce((u->>'cache_read_tokens')::numeric,i-m,0);
    if u->>'status'='confirmed' and i is not null and o is not null and (u->>'total_tokens')::numeric=i+o
       and c between 0 and i and w between 0 and i-c and (w=0 or rates->>'cache_write' is not null)
       and (m is null or m=i-c) and coalesce((u->>'reasoning_tokens')::numeric,0)<=o then
      price:=ceil(((i-c-w)*(rates->>'input')::numeric+o*(rates->>'output')::numeric+
        c*(rates->>'cache_read')::numeric+w*coalesce((rates->>'cache_write')::numeric,0))/100)/10000;
    end if;
    -- Reject impossible provider counters beyond the entire supported context,
    -- not ordinary overruns of the initial hold or the estimated input.
    if j.metered and i+o>266000 then price := null; end if;
    if j.metered and price>j.reserved then
      invoice := price;
      j.reserved := (private.extend_text_budget('canvas',p_user_id,p_request_id,least(price,99999999999999.9999))->>'held')::numeric;
      price := least(price,j.reserved);
    end if;
    if price is null or price>j.reserved then reason:='CANVAS_AI_USAGE_UNCONFIRMED'; end if;
  end if;
  if reason is not null then price:=0; end if;
  refund:=j.reserved-price;
  ledger_key:=p_user_id::text||':'||p_request_id::text;
  meta:=jsonb_build_object('media_type','canvas','kind',j.kind,'request_id',p_request_id,
    'model',p_model,'requested_model',j.requested_model,'attempts',p_attempts,'pricing_version',1,'reserved_credits',j.reserved::text);
  if invoice>price then
    meta := meta || jsonb_build_object('balance_capped',true,'measured_credits',invoice::text);
  end if;
  update public.credit_accounts set balance=balance+refund,total_spent=total_spent+price,
    total_refunded=total_refunded+refund,updated_at=now() where user_id=p_user_id;
  if reason is null then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'spend',0,'canvas-text-spend:'||ledger_key,meta||jsonb_build_object('charged_credits',price::text,'usage',u));
  end if;
  if refund>0 then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'refund',refund,'canvas-text-refund:'||ledger_key,meta||jsonb_build_object('reason',coalesce(reason,'unused_reservation')));
  end if;
  update private.canvas_text_requests set status=case when p_result is null then 'failed' else 'succeeded' end,
    result=p_result,usage=u,charged=price,error_code=reason,model=p_model,attempts=p_attempts
    where user_id=p_user_id and request_id=p_request_id returning * into j;
  return jsonb_build_object('ok',true,'request',private.canvas_text_view(j));
end; $$;
