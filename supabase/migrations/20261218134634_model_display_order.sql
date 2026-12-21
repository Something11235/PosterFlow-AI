-- The order is presentation metadata. Model availability and pause controls
-- stay independent. Existing rows retain their revision and audit fields.
set local lock_timeout = '5s';
alter table private.model_badge_settings
  add column model_order jsonb not null default '{}'::jsonb
  check (jsonb_typeof(model_order) = 'object' and octet_length(model_order::text) <= 8192);

-- public.get_model_badges() still merges this result with get_model_pauses().
create or replace function private.get_model_badges() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('revision', revision, 'order', model_order, 'badges', coalesce((
    select jsonb_object_agg(key, case when value #>> '{}' in ('unstable','insufficient')
                                       then '""'::jsonb else value end)
    from jsonb_each(badges)
  ), '{}'::jsonb))
  from private.model_badge_settings where singleton;
$$;

create function private.update_model_display(p_admin uuid, p_revision bigint, p_badges jsonb, p_order jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  result jsonb;
  saved_order jsonb;
begin
  -- Flask checks each list against the current full catalog for its category.
  -- Check structure and membership here without duplicating that changing catalog.
  if p_order is not null then
    if jsonb_typeof(p_order) <> 'object' or octet_length(p_order::text) > 8192 then
      return jsonb_build_object('ok', false, 'code', 'MODEL_BADGES_INVALID');
    end if;
    if exists (select 1 from jsonb_each(p_order)
               where key not in ('image', 'music', 'video', 'audio', 'text')
                  or jsonb_typeof(value) <> 'array' or value = '[]'::jsonb) then
      return jsonb_build_object('ok', false, 'code', 'MODEL_BADGES_INVALID');
    end if;
    if exists (
      select 1 from jsonb_each(p_order) as groups
      cross join lateral jsonb_array_elements(groups.value) as models(id)
      group by models.id
      having count(*) > 1 or jsonb_typeof(models.id) <> 'string'
         or not (p_badges ? (models.id #>> '{}'))
    ) then
      return jsonb_build_object('ok', false, 'code', 'MODEL_BADGES_INVALID');
    end if;
  end if;

  -- This checks the actor, locks the singleton row and advances revision once.
  -- The lock lasts until both writes commit or the entire RPC rolls back.
  result := private.update_model_badges(p_admin, p_revision, p_badges);
  if result->>'ok' is distinct from 'true' then
    return result;
  end if;
  if p_order is null then
    select model_order into saved_order from private.model_badge_settings where singleton;
  else
    update private.model_badge_settings set model_order = p_order where singleton
      returning model_order into saved_order;
  end if;
  return result || jsonb_build_object('order', saved_order);
end;
$$;

create function public.update_model_display(p_admin uuid, p_revision bigint, p_badges jsonb, p_order jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.update_model_display(p_admin, p_revision, p_badges, p_order);
$$;

-- Legacy callers can only change badges. SQL NULL preserves the stored order.
create or replace function public.update_model_badges(p_admin uuid, p_revision bigint, p_badges jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.update_model_display(p_admin, p_revision, p_badges, null);
$$;

revoke all on function private.get_model_badges(), public.update_model_badges(uuid,bigint,jsonb),
  private.update_model_display(uuid,bigint,jsonb,jsonb), public.update_model_display(uuid,bigint,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function private.get_model_badges(), public.update_model_badges(uuid,bigint,jsonb),
  private.update_model_display(uuid,bigint,jsonb,jsonb), public.update_model_display(uuid,bigint,jsonb,jsonb)
  to service_role;
