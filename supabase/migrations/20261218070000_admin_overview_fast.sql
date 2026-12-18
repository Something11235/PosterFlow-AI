-- The multimedia RPC already supplies recent jobs and cross-media activity.
-- Keep the legacy snapshot and its full metrics available to older servers.
create function public.get_admin_overview_fast(
  p_from date, p_to date, p_search text default '', p_limit integer default 50
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_bookkeeping jsonb;
  v_start timestamptz;
  v_end timestamptz;
begin
  -- Preserve the ledger's range checks, refresh and manual-entry semantics.
  -- Its days cover exactly the requested Beijing dates, including empty days.
  v_bookkeeping := public.get_admin_bookkeeping(p_from, p_to);
  v_start := p_from::timestamp at time zone 'Asia/Shanghai';
  v_end := (p_to + 1)::timestamp at time zone 'Asia/Shanghai';

  return jsonb_build_object(
    'settings', coalesce(public.get_credit_settings(), jsonb_build_object('signup_bonus_credits', 10)),
    'bookkeeping', v_bookkeeping,
    'metrics', (
      select jsonb_build_object(
        'registered_users', (select coalesce(sum((d->>'new_users')::bigint), 0)
          from jsonb_array_elements(v_bookkeeping->'days') d),
        'verified_users', (select count(*) from auth.users u
          where u.email_confirmed_at is not null and u.created_at >= v_start and u.created_at < v_end),
        'generated_images', coalesce(sum(g.generated_count), 0),
        'credits_consumed', coalesce(sum(g.charged_credits), 0),
        'success_rate', coalesce(round(100.0 * count(*) filter (where g.status = 'succeeded')
          / nullif(count(*), 0), 1), 0),
        'platform_jobs', count(*) filter (where g.billing_mode = 'platform'),
        'own_key_jobs', count(*) filter (where g.billing_mode = 'own_key')
      )
      from public.generation_jobs g
      where g.created_at >= v_start and g.created_at < v_end
    ),
    'users', coalesce((select jsonb_agg(to_jsonb(u) order by u.updated_at desc nulls last) from (
      select p.id as user_id, p.username, p.role, p.status, au.email, au.email_confirmed_at,
        c.balance, c.total_granted, c.total_spent, c.total_refunded, c.updated_at
      from public.profiles p
      join auth.users au on au.id = p.id
      left join public.credit_accounts c on c.user_id = p.id
      where coalesce(p_search, '') = '' or p.username ilike '%' || p_search || '%'
        or au.email ilike '%' || p_search || '%'
      order by c.updated_at desc nulls last, p.created_at desc
      limit greatest(1, least(coalesce(p_limit, 50), 100))
    ) u), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.get_admin_overview_fast(date,date,text,integer) from public, anon, authenticated;
grant execute on function public.get_admin_overview_fast(date,date,text,integer) to service_role;
