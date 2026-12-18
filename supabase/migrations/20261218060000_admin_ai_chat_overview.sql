-- AI Chat only. The private ledger holds one row per platform request.
-- Deliberately exclude replies, message fingerprints, and raw usage objects.
set local lock_timeout = '5s';

create function private.get_admin_ai_chat_overview(p_from date, p_to date, p_search text, p_limit integer)
returns jsonb language sql stable security definer set search_path = '' as $$
with bounds as (
  select p_from::timestamp at time zone 'Asia/Shanghai' as start_at,
         (p_to + 1)::timestamp at time zone 'Asia/Shanghai' as end_at,
         lower(left(trim(coalesce(p_search, '')), 160)) as search
), requests as (
  select j.request_id, j.user_id, p.username, u.email, j.created_at, j.model, j.status,
         j.reserved as reserved_credits, j.charged as charged_credits,
         case when j.error_code ~ '^AI_CHAT_[A-Z_]{1,80}$' then j.error_code end as error_code,
         case when j.usage->>'status' = 'confirmed' and j.error_code is distinct from 'AI_CHAT_USAGE_UNCONFIRMED'
              then j.usage end as counters
  from private.ai_chat_requests j
  join public.profiles p on p.id = j.user_id
  join auth.users u on u.id = j.user_id
  cross join bounds b
  where j.created_at >= b.start_at and j.created_at < b.end_at
    and (b.search = '' or j.user_id::text = b.search
      or strpos(lower(p.username), b.search) > 0 or strpos(lower(u.email), b.search) > 0)
), jobs as (
  select request_id, user_id, username, email, created_at, model, status, reserved_credits, charged_credits, error_code,
         (counters->>'input_tokens')::bigint as input_tokens,
         (counters->>'output_tokens')::bigint as output_tokens,
         coalesce((counters->>'cache_read_tokens')::bigint,
           (counters->>'input_tokens')::bigint - (counters->>'cache_miss_tokens')::bigint) as cache_read_tokens,
         (counters->>'cache_write_tokens')::bigint as cache_write_tokens
  from requests
), metrics as (
  select count(*) as requests, count(distinct user_id) as users,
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
  'metrics', (select to_jsonb(m) from metrics m),
  'models', coalesce((select jsonb_agg(to_jsonb(m) order by requests desc, model) from models m), '[]'::jsonb),
  'failures', coalesce((select jsonb_agg(to_jsonb(f) order by requests desc, error_code) from failures f), '[]'::jsonb),
  'jobs', coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc, request_id desc, user_id desc)
                    from recent r), '[]'::jsonb)
);
$$;

create function public.get_admin_ai_chat_overview(p_from date, p_to date, p_search text default '', p_limit integer default 100)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.get_admin_ai_chat_overview(p_from, p_to, p_search, p_limit);
$$;

revoke all on function private.get_admin_ai_chat_overview(date,date,text,integer),
                       public.get_admin_ai_chat_overview(date,date,text,integer) from public, anon, authenticated;
grant execute on function private.get_admin_ai_chat_overview(date,date,text,integer),
                          public.get_admin_ai_chat_overview(date,date,text,integer) to service_role;
