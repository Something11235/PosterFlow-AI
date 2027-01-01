-- Restrict the Supabase auto-RLS event trigger helper without changing the trigger.
-- Fresh local databases may not have this dashboard-managed function.
do $restrict_auto_rls$
declare
  fn oid := pg_catalog.to_regprocedure('public.rls_auto_enable()');
  keep_service boolean;
begin
  if fn is null then
    return;
  end if;
  if not exists (
    select 1 from pg_catalog.pg_proc
    where oid = fn and prorettype = 'pg_catalog.event_trigger'::regtype
  ) then
    raise exception 'Unexpected public.rls_auto_enable() signature';
  end if;

  keep_service := pg_catalog.has_function_privilege('service_role', fn, 'EXECUTE');
  revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  if keep_service then
    grant execute on function public.rls_auto_enable() to service_role;
  end if;
  if pg_catalog.has_function_privilege('anon', fn, 'EXECUTE')
    or pg_catalog.has_function_privilege('authenticated', fn, 'EXECUTE') then
    raise exception 'Unexpected inherited execute privilege on auto-RLS helper';
  end if;
end;
$restrict_auto_rls$;
