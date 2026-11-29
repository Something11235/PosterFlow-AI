set local lock_timeout = '5s';
lock table public.announcements in share row exclusive mode;
alter table public.announcements add column image_versions uuid[] not null default '{}';
update public.announcements set image_versions = array[image_version] where image_version is not null;

alter table private.announcement_images add column image_id uuid default gen_random_uuid();
update private.announcement_images i set image_id=n.image_version from public.announcements n where n.id=i.announcement_id;
alter table private.announcement_images drop constraint announcement_images_pkey,
  alter column announcement_id drop not null, add primary key(image_id),
  add column staged_by uuid, add column created_at timestamptz not null default now();
create index announcement_images_parent on private.announcement_images(announcement_id);
create index announcement_images_expiry on private.announcement_images(created_at) where announcement_id is null;

create function public.stage_announcement_image(p_admin_user_id uuid, p_image_base64 text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare data bytea; result uuid;
begin
  if p_admin_user_id is null or length(p_image_base64)>2796204 then raise exception 'invalid image'; end if;
  data:=decode(p_image_base64,'base64');
  if substr(data,1,4)<>'RIFF'::bytea or substr(data,9,4)<>'WEBP'::bytea then raise exception 'invalid image'; end if;
  delete from private.announcement_images where announcement_id is null and created_at < now()-interval '24 hours';
  insert into private.announcement_images(staged_by,image_data) values(p_admin_user_id,data) returning image_id into result;
  return result;
end $$;

create function public.save_announcement_images(p_admin_user_id uuid,p_id uuid,p_title text,p_content text,p_announcement_type text,p_status text,p_is_pinned boolean,p_starts_at timestamptz,p_ends_at timestamptz,p_is_popup boolean,p_images uuid[])
returns jsonb language plpgsql security invoker set search_path='' as $$
declare saved jsonb; target uuid; matched integer;
begin
  if p_images is null or cardinality(p_images)>12 then return jsonb_build_object('ok',false,'code','ANNOUNCEMENT_IMAGE_INVALID'); end if;
  if p_id is not null then perform 1 from public.announcements where id=p_id for update; end if;
  perform 1 from private.announcement_images where image_id=any(p_images)
    and (announcement_id=p_id or (announcement_id is null and staged_by=p_admin_user_id and created_at>=now()-interval '24 hours'))
    order by image_id for update;
  get diagnostics matched = row_count;
  if matched<>cardinality(p_images) then return jsonb_build_object('ok',false,'code','ANNOUNCEMENT_IMAGE_INVALID'); end if;
  if p_id is null then
    saved:=public.create_announcement(p_admin_user_id,p_title,p_content,p_announcement_type,p_status,p_is_pinned,p_starts_at,p_ends_at,p_is_popup);
  else
    saved:=public.update_announcement(p_admin_user_id,p_id,p_title,p_content,p_announcement_type,p_status,p_is_pinned,p_starts_at,p_ends_at,p_is_popup);
  end if;
  if saved->>'ok'<>'true' then return saved; end if;
  target:=(saved#>>'{announcement,id}')::uuid;
  delete from private.announcement_images where announcement_id=target and not(image_id=any(p_images));
  update private.announcement_images set announcement_id=target, staged_by=null where image_id=any(p_images) and announcement_id is null;
  update public.announcements set image_version=p_images[1],image_versions=p_images where id=target;
  return jsonb_set(jsonb_set(saved,'{announcement,image_versions}',to_jsonb(p_images)),'{announcement,image_version}',coalesce(to_jsonb(p_images[1]),'null'::jsonb));
end $$;

create or replace function public.save_announcement_with_image(p_admin_user_id uuid,p_id uuid,p_title text,p_content text,p_announcement_type text,p_status text,p_is_pinned boolean,p_starts_at timestamptz,p_ends_at timestamptz,p_is_popup boolean,p_image_base64 text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare images uuid[];
begin
  if p_image_base64 is null then return jsonb_build_object('ok',false,'code','ANNOUNCEMENT_IMAGE_INVALID'); end if;
  images:='{}';
  if p_image_base64<>'' then images:=array[public.stage_announcement_image(p_admin_user_id,p_image_base64)]; end if;
  return public.save_announcement_images(p_admin_user_id,p_id,p_title,p_content,p_announcement_type,p_status,p_is_pinned,p_starts_at,p_ends_at,p_is_popup,images);
exception when raise_exception or data_exception or check_violation then return jsonb_build_object('ok',false,'code','ANNOUNCEMENT_IMAGE_INVALID');
end $$;

create or replace function public.get_announcement_image(p_id uuid,p_version uuid,p_admin boolean)
returns text language sql stable security invoker set search_path='' as $$
  select encode(i.image_data,'base64') from private.announcement_images i join public.announcements n on n.id=i.announcement_id
  where i.image_id=p_version and n.id=p_id and n.deleted_at is null and (p_admin or exists(select 1 from private.visible_announcements v where v.id=p_id));
$$;
revoke all on function public.stage_announcement_image(uuid,text), public.save_announcement_images(uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz,boolean,uuid[]) from public, anon, authenticated;
grant execute on function public.stage_announcement_image(uuid,text), public.save_announcement_images(uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz,boolean,uuid[]) to service_role;
create or replace view private.visible_announcements with (security_invoker = true) as
  select id, title, content, announcement_type, is_pinned, is_popup,
    starts_at, ends_at, published_at, created_at, updated_at, image_version, image_versions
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
      p.username as creator_username, n.image_version, n.image_versions
    from public.announcements n left join public.profiles p on p.id = n.created_by
    where n.deleted_at is null
      and (coalesce(p_search, '') = '' or n.title ilike '%' || p_search || '%' or n.content ilike '%' || p_search || '%')
      and (coalesce(p_status, 'all') = 'all' or n.status = p_status)
    order by n.is_pinned desc, n.updated_at desc, n.id
    limit greatest(1, least(coalesce(p_limit, 100), 200))
  ) a;
$$;


notify pgrst,'reload schema';
