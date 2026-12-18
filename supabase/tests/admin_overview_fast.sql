begin;
do $$
declare
  fn text := 'public.get_admin_overview_fast(date,date,text,integer)';
  u uuid := gen_random_uuid();
  tag text := 'fast' || left(u::text, 8);
  report_day date := date '2014-01-02';
  midnight timestamptz := report_day::timestamp at time zone 'Asia/Shanghai';
  old_result jsonb;
  result jsonb;
begin
  assert not has_function_privilege('anon', fn, 'execute');
  assert not has_function_privilege('authenticated', fn, 'execute');
  assert has_function_privilege('service_role', fn, 'execute');

  insert into auth.users(id,email,email_confirmed_at,created_at,raw_user_meta_data)
    values (u,tag||'@example.invalid',now(),midnight,jsonb_build_object('username',tag));
  update public.profiles set created_at = midnight where id = u;
  insert into public.generation_jobs
    (user_id,request_id,billing_mode,provider,model,status,requested_count,generated_count,charged_credits,created_at)
  values
    (u,gen_random_uuid(),'platform','fixture','fixture','succeeded',2,2,1.5,midnight),
    (u,gen_random_uuid(),'own_key','fixture','fixture','failed',1,0,0,midnight+interval '2 hours'),
    (u,gen_random_uuid(),'platform','fixture','fixture','running',1,0,0,midnight+interval '1 day -1 microsecond'),
    (u,gen_random_uuid(),'platform','fixture','fixture','succeeded',4,4,10,midnight+interval '1 day'),
    (u,gen_random_uuid(),'platform','fixture','fixture','succeeded',4,4,10,midnight-interval '1 microsecond');

  set local role service_role;
  old_result := public.get_admin_console_snapshot(report_day, report_day, upper(tag), 1);
  result := public.get_admin_overview_fast(report_day, report_day, upper(tag), 1);
  assert result - 'metrics' = old_result - 'metrics' - 'usage';
  assert result->'metrics' = (old_result->'metrics') - array[
    'daily_active_users','monthly_active_users','average_duration_ms','credits_granted','credits_refunded'
  ];
  assert result->'metrics' = '{"registered_users":1,"verified_users":1,"generated_images":2,
    "credits_consumed":1.5,"success_rate":33.3,"platform_jobs":2,"own_key_jobs":1}'::jsonb;
  assert result#>>'{users,0,user_id}' = u::text;

  result := public.get_admin_overview_fast(report_day-3, report_day-2, u::text || '@example.invalid', 100);
  assert result->'users' = '[]'::jsonb;
  assert result->'metrics' = '{"registered_users":0,"verified_users":0,"generated_images":0,
    "credits_consumed":0,"success_rate":0,"platform_jobs":0,"own_key_jobs":0}'::jsonb;
  assert jsonb_array_length(result#>'{bookkeeping,days}') = 2;
  begin
    perform public.get_admin_overview_fast(report_day-90, report_day);
    raise exception 'Unbounded range accepted';
  exception when sqlstate '22023' then null;
  end;
end;
$$;
rollback;
