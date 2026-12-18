-- Only new requests consult live prices. Existing AI Chat/PPT rate columns
-- and canvas model_rates are already authoritative at settlement, including
-- fallback and retries. Never rewrite a hold or a completed ledger entry.
set local lock_timeout = '5s';

-- One price lookup per new reservation. For a canvas fallback chain, reserve
-- the most expensive single route, never the sum of the attempts.
create function private.text_price_hold(
  p_scope text, p_model text, p_input_bound integer, p_output_bound integer,
  out snapshot jsonb, out held numeric
) language plpgsql stable security invoker set search_path='' as $$
declare
  live jsonb := private.live_text_rates(p_scope);
  models text[] := case when p_scope = 'canvas'
    then array['gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash']
    else array[p_model] end;
  m text; r jsonb; highest numeric := 0;
begin
  snapshot := '{}'::jsonb;
  foreach m in array models loop
    r := live->m;
    if jsonb_typeof(r->'input') is distinct from 'number'
       or jsonb_typeof(r->'output') is distinct from 'number'
       or jsonb_typeof(r->'cache_read') is distinct from 'number'
       or ((m <> 'deepseek-v4.1-flash' or r->>'cache_write' is not null)
           and jsonb_typeof(r->'cache_write') is distinct from 'number') then
      return;
    end if;
    if (r->>'input')::numeric <= 0 or (r->>'output')::numeric <= 0
       or (r->>'cache_read')::numeric < 0 or (r->>'cache_write')::numeric < 0 then
      return;
    end if;
    snapshot := snapshot || jsonb_build_object(m,r);
    highest := greatest(highest,
      p_input_bound * greatest((r->>'input')::numeric, (r->>'cache_read')::numeric, (r->>'cache_write')::numeric)
      + p_output_bound * (r->>'output')::numeric);
  end loop;
  held := ceil(highest/100)/10000;
end; $$;
revoke all on function private.text_price_hold(text,text,integer,integer)
  from public,anon,authenticated,service_role;

create or replace function private.begin_ai_chat_request(p_user_id uuid,p_request_id uuid,p_model text,p_kind text,
  p_fingerprint text,p_input_bound integer,p_output_bound integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.ai_chat_requests; b numeric; hold numeric; rate jsonb; stale uuid;
begin
  if p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_kind is null or p_kind<>'chat' or p_input_bound is null or p_output_bound is null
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
  if b<hold then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.ai_chat_requests(user_id,request_id,fingerprint,model,kind,reserved,input_rate,output_rate,cache_rate,cache_write_rate)
    values(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,
      (rate->>'input')::numeric, (rate->>'output')::numeric,
      (rate->>'cache_read')::numeric, (rate->>'cache_write')::numeric) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'ai_chat-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','ai_chat','request_id',p_request_id,'kind',p_kind,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.ai_chat_view(j));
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
  if b<hold then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.ppt_requests(user_id,request_id,fingerprint,model,kind,reserved,input_rate,output_rate,cache_rate,cache_write_rate)
    values(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,
      (rate->>'input')::numeric, (rate->>'output')::numeric,
      (rate->>'cache_read')::numeric, (rate->>'cache_write')::numeric) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'ppt-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','ppt','request_id',p_request_id,'kind',p_kind,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.ppt_view(j));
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
  if balance_now<hold then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.canvas_text_requests(user_id,request_id,requested_model,kind,fingerprint,reserved,model_rates)
    values(p_user_id,p_request_id,p_model,p_kind,p_fingerprint,hold,rates) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'canvas-text-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','canvas','kind',p_kind,'request_id',p_request_id,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.canvas_text_view(j));
end; $$;

-- Pre-migration Tavern requests keep NULL and use the historical tariff, even
-- for an administrator settling an old Astra request or a fallback to DeepSeek.
alter table public.tavern_requests add column rate_snapshot jsonb;

create function private.reserve_tavern_text(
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
  if b < hold then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS'); end if;
  insert into public.tavern_requests(user_id,request_id,request_fingerprint,model,kind,reserved_credits,
      rate_snapshot,input_text,input_expires_at)
    values(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,rate,p_input_text,
      case when p_input_text is not null then now()+interval '72 hours' end) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now()
    where user_id=p_user_id returning balance into b;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'tavern-reserve:'||j.id::text,
      jsonb_build_object('media_type','tavern','kind',p_kind,'request_id',p_request_id,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.tavern_request_view(j),'balance',b::text);
end; $$;

-- Old service processes pass a precomputed hold. Keep their amount check
-- without letting later tariff changes affect settlement of their requests.
create or replace function private.begin_tavern_request(p_user_id uuid,p_request_id uuid,p_fingerprint text,
  p_model text,p_kind text,p_reserved_credits numeric) returns jsonb
language sql security definer set search_path='' as $$
  select private.reserve_tavern_text(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,
    null,null,null,p_reserved_credits);
$$;

create function public.begin_tavern_request_with_bounds(
  p_user_id uuid,p_request_id uuid,p_fingerprint text,p_model text,p_kind text,
  p_input_bound integer,p_output_bound integer,p_input_text text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.reserve_tavern_text(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,
    p_input_bound,p_output_bound,p_input_text,null);
$$;
revoke all on function private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric),
  public.begin_tavern_request_with_bounds(uuid,uuid,text,text,text,integer,integer,text)
  from public,anon,authenticated,service_role;
grant execute on function private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric),
  public.begin_tavern_request_with_bounds(uuid,uuid,text,text,text,integer,integer,text)
  to service_role;

-- p_usage is the validated, allowlisted result of private.tavern_usage().
create function private.tavern_snapshot_charge(j public.tavern_requests, p_usage jsonb)
returns numeric language plpgsql immutable security invoker set search_path='' as $$
declare
  rate jsonb := j.rate_snapshot; i numeric; o numeric; c numeric; m numeric; w numeric;
begin
  if rate is null then return private.quote_tavern_credits(j.model,p_usage); end if;
  if p_usage->>'status' is distinct from 'confirmed' then return null; end if;
  i := (p_usage->>'input_tokens')::numeric; o := (p_usage->>'output_tokens')::numeric;
  m := (p_usage->>'cache_miss_tokens')::numeric;
  c := coalesce((p_usage->>'cache_read_tokens')::numeric,i-m,0);
  w := coalesce((p_usage->>'cache_write_tokens')::numeric,0);
  if i is null or o is null or (p_usage->>'total_tokens')::numeric is distinct from i+o
     or c not between 0 and i or w not between 0 and i-c
     or (m is not null and m<>i-c) or (w>0 and rate->>'cache_write' is null)
     or (p_usage->>'reasoning_tokens')::numeric>o then return null; end if;
  return ceil(((i-c-w)*(rate->>'input')::numeric + o*(rate->>'output')::numeric
    + c*(rate->>'cache_read')::numeric + w*coalesce((rate->>'cache_write')::numeric,0))/100)/10000;
end; $$;
revoke all on function private.tavern_snapshot_charge(public.tavern_requests,jsonb)
  from public,anon,authenticated,service_role;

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
      error_code=null,settled_at=now(),updated_at=now(),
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
