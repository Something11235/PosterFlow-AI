set local lock_timeout = '5s';

alter table public.announcements add column image_version uuid;

-- Keep the bytes out of announcement lists. Text and image updates commit together.
create table private.announcement_images (
  announcement_id uuid primary key references public.announcements(id) on delete cascade,
  image_data bytea not null check (octet_length(image_data) between 1 and 2097152)
);
alter table private.announcement_images enable row level security;
alter table private.announcement_images force row level security;
revoke all on private.announcement_images from public, anon, authenticated;
grant select, insert, update, delete on private.announcement_images to service_role;

create or replace view private.visible_announcements with (security_invoker = true) as
  select id, title, content, announcement_type, is_pinned, is_popup,
    starts_at, ends_at, published_at, created_at, updated_at, image_version
  from public.announcements
  where status = 'published' and deleted_at is null
    and (starts_at is null or starts_at <= now())
    and (ends_at is null or ends_at > now());

create or replace function public.get_admin_announcements(
  p_search text default '', p_status text default 'all', p_limit integer default 100
)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(a order by a.is_pinned desc, a.updated_at desc, a.id), '[]'::jsonb)
  from (
    select n.id, n.title, n.content, n.announcement_type, n.status, n.is_pinned, n.is_popup,
      n.starts_at, n.ends_at, n.created_by, n.created_at, n.updated_at, n.published_at, n.deleted_at,
      p.username as creator_username, n.image_version
    from public.announcements n left join public.profiles p on p.id = n.created_by
    where n.deleted_at is null
      and (coalesce(p_search, '') = '' or n.title ilike '%' || p_search || '%' or n.content ilike '%' || p_search || '%')
      and (coalesce(p_status, 'all') = 'all' or n.status = p_status)
    order by n.is_pinned desc, n.updated_at desc, n.id
    limit greatest(1, least(coalesce(p_limit, 100), 200))
  ) a;
$$;

create function public.save_announcement_with_image(
  p_admin_user_id uuid, p_id uuid, p_title text, p_content text, p_announcement_type text,
  p_status text, p_is_pinned boolean, p_starts_at timestamptz, p_ends_at timestamptz,
  p_is_popup boolean, p_image_base64 text
)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  saved jsonb;
  image_bytes bytea;
  version uuid;
  announcement_id uuid;
begin
  if p_image_base64 is null or octet_length(p_image_base64) > 2796204 then
    return jsonb_build_object('ok', false, 'code', 'ANNOUNCEMENT_IMAGE_INVALID');
  end if;
  if p_image_base64 <> '' then
    image_bytes := decode(p_image_base64, 'base64');
    if octet_length(image_bytes) not between 12 and 2097152
      or substr(image_bytes, 1, 4) <> 'RIFF'::bytea or substr(image_bytes, 9, 4) <> 'WEBP'::bytea then
      return jsonb_build_object('ok', false, 'code', 'ANNOUNCEMENT_IMAGE_INVALID');
    end if;
  end if;
  if p_id is null then
    saved := public.create_announcement(p_admin_user_id, p_title, p_content, p_announcement_type, p_status,
      p_is_pinned, p_starts_at, p_ends_at, p_is_popup);
  else
    saved := public.update_announcement(p_admin_user_id, p_id, p_title, p_content, p_announcement_type, p_status,
      p_is_pinned, p_starts_at, p_ends_at, p_is_popup);
  end if;
  if saved->>'ok' <> 'true' then return saved; end if;
  announcement_id := (saved #>> '{announcement,id}')::uuid;
  if image_bytes is null then
    delete from private.announcement_images i where i.announcement_id = p_id;
  else
    version := gen_random_uuid();
    insert into private.announcement_images as i values (announcement_id, image_bytes)
      on conflict on constraint announcement_images_pkey do update set image_data = excluded.image_data;
  end if;
  update public.announcements set image_version = version where id = announcement_id;
  return jsonb_set(saved, '{announcement,image_version}', coalesce(to_jsonb(version), 'null'::jsonb));
end;
$$;

create function public.get_announcement_image(p_id uuid, p_version uuid, p_admin boolean)
returns text language sql stable security invoker set search_path = '' as $$
  select encode(i.image_data, 'base64')
  from private.announcement_images i join public.announcements n on n.id = i.announcement_id
  where n.id = p_id and n.image_version = p_version and n.deleted_at is null
    and (p_admin or exists (select 1 from private.visible_announcements v where v.id = p_id));
$$;

create function private.delete_announcement_image_on_soft_delete()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  delete from private.announcement_images where announcement_id = new.id;
  return new;
end;
$$;
create trigger delete_announcement_image_on_soft_delete after update of deleted_at on public.announcements
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function private.delete_announcement_image_on_soft_delete();

revoke all on function public.save_announcement_with_image(uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz,boolean,text),
  public.get_announcement_image(uuid,uuid,boolean), private.delete_announcement_image_on_soft_delete()
  from public, anon, authenticated;
grant execute on function public.save_announcement_with_image(uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz,boolean,text),
  public.get_announcement_image(uuid,uuid,boolean), private.delete_announcement_image_on_soft_delete()
  to service_role;

notify pgrst, 'reload schema';
