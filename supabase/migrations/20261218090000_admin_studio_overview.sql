-- Route platform requests into disjoint reports when reserving credits.
-- Earlier requests remain 'chat'. Their private, expiring replies are never inspected.
set local lock_timeout = '5s';

alter table private.ai_chat_requests
  drop constraint ai_chat_requests_kind_check,
  add constraint ai_chat_requests_kind_check
    check (kind in ('chat','3d_free','3d_demo','game_free','game_demo','blender'));

-- Only the accepted kind list changes relative to the price snapshot migration.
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

-- Called only by the two service-only report functions. The ordinary chat RPC
-- keeps its existing allowlist of fields. Studio reports also identify the mode.
create function private.admin_chat_report(p_kind text, p_from date, p_to date, p_search text, p_limit integer)
returns jsonb language sql stable security invoker set search_path = '' as $$
with bounds as (
  select p_from::timestamp at time zone 'Asia/Shanghai' as start_at,
         (p_to + 1)::timestamp at time zone 'Asia/Shanghai' as end_at,
         lower(left(trim(coalesce(p_search, '')), 160)) as search
), requests as (
  select j.request_id, j.kind, j.user_id, p.username, u.email, j.created_at, j.model, j.status,
         j.reserved as reserved_credits, j.charged as charged_credits,
         case when j.error_code ~ '^AI_CHAT_[A-Z_]{1,80}$' then j.error_code end as error_code,
         case when j.usage->>'status' = 'confirmed' and j.error_code is distinct from 'AI_CHAT_USAGE_UNCONFIRMED'
              then j.usage end as counters
  from private.ai_chat_requests j
  join public.profiles p on p.id = j.user_id
  join auth.users u on u.id = j.user_id
  cross join bounds b
  where j.created_at >= b.start_at and j.created_at < b.end_at
    and j.kind = any(case p_kind
      when 'chat' then array['chat']
      when '3d' then array['3d_free','3d_demo','blender']
      when 'game' then array['game_free','game_demo']
      else array[]::text[] end)
    and (b.search = '' or j.user_id::text = b.search
      or strpos(lower(p.username), b.search) > 0 or strpos(lower(u.email), b.search) > 0)
), jobs as (
  select request_id, kind, user_id, username, email, created_at, model, status, reserved_credits, charged_credits, error_code,
         (counters->>'input_tokens')::bigint as input_tokens,
         (counters->>'output_tokens')::bigint as output_tokens,
         coalesce((counters->>'cache_read_tokens')::bigint,
           (counters->>'input_tokens')::bigint - (counters->>'cache_miss_tokens')::bigint) as cache_read_tokens,
         (counters->>'cache_write_tokens')::bigint as cache_write_tokens
  from requests
), metrics as (
  select count(*) as requests, count(distinct user_id) as users,
         count(*) filter (where kind in ('3d_free','game_free')) as free,
         count(*) filter (where kind in ('3d_demo','game_demo')) as demo,
         count(*) filter (where kind='blender') as blender,
         count(*) filter (where status = 'succeeded') as completed,
         count(*) filter (where status = 'failed') as failed,
         count(*) filter (where status = 'processing') as pending,
         count(*) filter (where status='succeeded' and error_code='AI_CHAT_USAGE_UNCONFIRMED') as unbilled,
         coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens,
         coalesce(sum(cache_read_tokens), 0) as cache_read_tokens, coalesce(sum(cache_write_tokens), 0) as cache_write_tokens,
         coalesce(sum(charged_credits), 0) as credits,
         coalesce(sum(reserved_credits) filter (where status='processing'), 0) as reserved
    from jobs
), models as (
  select model, count(*) as requests, count(*) filter (where status='failed') as failed,
         coalesce(sum(input_tokens), 0) as input_tokens, coalesce(sum(output_tokens), 0) as output_tokens,
         coalesce(sum(charged_credits), 0) as credits
    from jobs group by model
), failures as (
  select error_code, count(*) as requests from jobs where status='failed' group by error_code
), recent as (
  select * from jobs order by created_at desc, request_id desc, user_id desc
  limit greatest(1, least(coalesce(p_limit, 100), 100))
)
select jsonb_build_object(
  'metrics', (select case when p_kind='chat' then to_jsonb(m)-array['free','demo','blender']
                          else to_jsonb(m) end from metrics m),
  'models', coalesce((select jsonb_agg(to_jsonb(m) order by requests desc, model) from models m), '[]'::jsonb),
  'failures', coalesce((select jsonb_agg(to_jsonb(f) order by requests desc, error_code) from failures f), '[]'::jsonb),
  'jobs', coalesce((select jsonb_agg(case when p_kind='chat' then to_jsonb(r)-'kind' else to_jsonb(r) end
                              order by created_at desc, request_id desc, user_id desc)
                    from recent r), '[]'::jsonb)
);
$$;
revoke all on function private.admin_chat_report(text,date,date,text,integer)
  from public, anon, authenticated, service_role;

create or replace function private.get_admin_ai_chat_overview(p_from date, p_to date, p_search text, p_limit integer)
returns jsonb language sql stable security definer set search_path = '' as $$
  select private.admin_chat_report('chat', p_from, p_to, p_search, p_limit);
$$;

create function private.get_admin_studio_overview(p_kind text, p_from date, p_to date, p_search text, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind is null or p_kind not in ('3d','game') then
    raise exception 'invalid studio kind' using errcode='22023';
  end if;
  return private.admin_chat_report(p_kind, p_from, p_to, p_search, p_limit);
end;
$$;

create function public.get_admin_studio_overview(
  p_kind text, p_from date, p_to date, p_search text default '', p_limit integer default 100
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.get_admin_studio_overview(p_kind, p_from, p_to, p_search, p_limit);
$$;

revoke all on function private.get_admin_studio_overview(text,date,date,text,integer),
                       public.get_admin_studio_overview(text,date,date,text,integer)
  from public, anon, authenticated;
grant execute on function private.get_admin_studio_overview(text,date,date,text,integer),
                          public.get_admin_studio_overview(text,date,date,text,integer)
  to service_role;
