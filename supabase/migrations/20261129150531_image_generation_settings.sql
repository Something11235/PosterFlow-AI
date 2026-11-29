-- Attach portable settings to the existing server-owned source row before
-- generation. Keep the original pricing snapshot and the first recorded values.
create function private.record_image_settings(p_owner uuid, p_request uuid, p_settings jsonb)
returns void language sql security definer set search_path = '' as $$
  update public.generation_jobs as j
     set metadata = p_settings || coalesce(j.metadata, '{}'::jsonb)
   where j.user_id = p_owner and j.request_id = p_request
     and j.billing_mode = 'platform' and j.status = 'running'
     and jsonb_typeof(p_settings) = 'object'
     and octet_length(p_settings::text) <= 512
     and p_settings - array['size','custom_width','custom_height','quality','resolution','output_format'] = '{}'::jsonb
     and not exists (
       select 1 from jsonb_each(p_settings) as entry
        where jsonb_typeof(entry.value) not in ('string', 'number')
     );
$$;

create function public.record_image_settings(p_owner uuid, p_request uuid, p_settings jsonb)
returns void language sql security invoker set search_path = '' as $$
  select private.record_image_settings(p_owner, p_request, p_settings);
$$;

revoke all on function private.record_image_settings(uuid,uuid,jsonb), public.record_image_settings(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function private.record_image_settings(uuid,uuid,jsonb), public.record_image_settings(uuid,uuid,jsonb) to service_role;
