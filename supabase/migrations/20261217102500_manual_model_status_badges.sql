-- Project retired manual labels as explicit blanks. Leave stored choices,
-- revision, and audit fields untouched until an administrator saves.
create or replace function private.get_model_badges() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('revision',revision,'badges',coalesce((
   select jsonb_object_agg(key, case when value #>> '{}' in ('unstable','insufficient')
                                      then '""'::jsonb else value end)
   from jsonb_each(badges)
 ), '{}'::jsonb))
 from private.model_badge_settings where singleton;
$$;
revoke all on function private.get_model_badges() from public,anon,authenticated;
grant execute on function private.get_model_badges() to service_role;

-- Only the administrator's chosen display value is persisted here.
-- This function does not alter service availability or read monitoring results.
create or replace function private.update_model_badges(p_admin uuid,p_revision bigint,p_badges jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare current_revision bigint;
begin
 -- Flask verifies configured administrator allow-list / profile role. Only
 -- service_role can reach this RPC; recheck active profile here as well.
 if not exists(select 1 from public.profiles where id=p_admin and status='active' and deleted_at is null) then
  return jsonb_build_object('ok',false,'code','ADMIN_REQUIRED');end if;
 if p_revision is null or p_revision<1 or p_badges is null or jsonb_typeof(p_badges)<>'object' or octet_length(p_badges::text)>8192 then
  return jsonb_build_object('ok',false,'code','MODEL_BADGES_INVALID');end if;
 if (select count(*) from jsonb_each(p_badges))>100 or exists(select 1 from jsonb_each(p_badges) where key!~'^[A-Za-z0-9._-]{1,80}$' or jsonb_typeof(value)<>'string' or value#>>'{}' not in ('','new','hot','healthy','down','unavailable')) then
  return jsonb_build_object('ok',false,'code','MODEL_BADGES_INVALID');end if;
 select revision into current_revision from private.model_badge_settings where singleton for update;
 if current_revision is distinct from p_revision then return jsonb_build_object('ok',false,'code','MODEL_BADGES_CONFLICT');end if;
 update private.model_badge_settings set badges=p_badges,revision=revision+1,updated_by=p_admin,updated_at=now() where singleton returning revision into current_revision;
 return jsonb_build_object('ok',true,'revision',current_revision,'badges',p_badges);
end;
$$;
revoke all on function private.update_model_badges(uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function private.update_model_badges(uuid,bigint,jsonb) to service_role;
