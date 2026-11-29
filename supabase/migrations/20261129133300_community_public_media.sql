-- Share only independent public copies. The generation/history bucket stays private.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('posterflow-community', 'posterflow-community', true, 268435456,
        array['image/png','image/jpeg','image/webp','image/gif','audio/wav','audio/mpeg',
              'audio/ogg','audio/flac','audio/mp4','video/mp4','video/quicktime','video/webm','application/json'])
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from storage.buckets where id = 'posterflow-community' and not public) then
    raise exception 'The community bucket name is occupied by a private bucket.';
  end if;
end;
$$;

-- Public object downloads use the Storage public endpoint. Only the backend may
-- list, upload, replace, or remove these objects, even if a broader policy exists.
create policy community_objects_server_only on storage.objects as restrictive
for all to anon, authenticated
using (bucket_id not in ('posterflow-community', 'posterflow-community-preview'))
with check (bucket_id not in ('posterflow-community', 'posterflow-community-preview'));
