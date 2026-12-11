set local lock_timeout = '5s';

create index seed_audio_created_at_idx on public.seed_audio_jobs (created_at desc, id desc);

create function private.get_admin_seed_audio_overview(p_from date,p_to date,p_search text,p_limit integer)
returns jsonb language sql stable security definer set search_path = '' as $$
with filters as (
  select p_from::timestamp at time zone 'Asia/Shanghai' as start_at,
         (p_to+1)::timestamp at time zone 'Asia/Shanghai' as end_at,
         lower(left(trim(coalesce(p_search,'')),160)) as search
), jobs as (
  select j.id,j.request_id,j.provider_task_id,j.user_id,j.created_at,j.model,j.price_kind,j.status,
         j.billing_mode,j.billing_status,j.duration_ms,j.reserved_credits,j.charged_credits,j.error_code
  from public.seed_audio_jobs j cross join filters f
  where j.created_at>=f.start_at and j.created_at<f.end_at
), metrics as (
  select count(*) as requests,
         count(*) filter (where status='completed' and billing_status in ('settled','not_applicable')) as completed,
         count(*) filter (where status='failed') as failed,
         count(*) filter (where status not in ('completed','failed') or billing_status='awaiting_balance') as pending,
         count(*) filter (where billing_status='awaiting_balance') as awaiting_balance,
         count(*) filter (where billing_mode='platform') as platform_jobs,
         count(*) filter (where billing_mode='own_key') as own_key_jobs,
         coalesce(sum(charged_credits) filter (where billing_status='settled'),0) as credits,
         coalesce(sum(reserved_credits) filter (where billing_status in ('reserved','awaiting_balance')),0) as reserved,
         coalesce(sum(duration_ms) filter (where status='completed' and billing_status in ('settled','not_applicable')),0) as duration_ms
  from jobs
), modes as (
  select price_kind, count(*) as requests,
         count(*) filter (where status='completed' and billing_status in ('settled','not_applicable')) as completed,
         coalesce(sum(charged_credits) filter (where billing_status='settled'),0) as credits
  from jobs group by price_kind
), failures as (
  select error_code,count(*) as requests from jobs where status='failed' group by error_code
), recent as (
  select j.*,p.username,u.email
  from jobs j
  left join public.profiles p on p.id=j.user_id
  left join auth.users u on u.id=j.user_id
  cross join filters f
  where f.search='' or j.user_id::text=f.search or j.request_id::text=f.search
    or lower(j.provider_task_id)=f.search
    or strpos(lower(p.username),f.search)>0 or strpos(lower(u.email),f.search)>0
  order by j.created_at desc,j.id desc
  limit greatest(1,least(coalesce(p_limit,100),100))
)
select jsonb_build_object(
  'metrics',(select to_jsonb(m) from metrics m),
  'modes',coalesce((select jsonb_agg(to_jsonb(m) order by m.requests desc,m.price_kind) from modes m),'[]'::jsonb),
  'failures',coalesce((select jsonb_agg(to_jsonb(f) order by f.requests desc,f.error_code) from failures f),'[]'::jsonb),
  'jobs',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc) from recent r),'[]'::jsonb)
);
$$;

create function public.get_admin_seed_audio_overview(p_from date,p_to date,p_search text default '',p_limit integer default 100)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select private.get_admin_seed_audio_overview(p_from,p_to,p_search,p_limit);
$$;

revoke all on function private.get_admin_seed_audio_overview(date,date,text,integer),
                       public.get_admin_seed_audio_overview(date,date,text,integer) from public,anon,authenticated;
grant execute on function private.get_admin_seed_audio_overview(date,date,text,integer),
                          public.get_admin_seed_audio_overview(date,date,text,integer) to service_role;
