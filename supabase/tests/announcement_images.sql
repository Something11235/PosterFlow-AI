-- Synthetic draft, publication, replacement, removal and ACL checks. No persistent changes.
begin;
insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
  ('eb110000-0000-4000-8000-000000000001', 'artwork-test@example.invalid', now(), '{"username":"artwork_test"}');
set local role service_role;
do $$
declare
  publisher uuid := 'eb110000-0000-4000-8000-000000000001';
  picture text := 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v02aAA=';
  notice uuid;
  initial uuid;
  replacement uuid;
  result jsonb;
begin
  result := public.save_announcement_with_image(publisher,null,'Artwork test','Body','info','draft',false,null,null,true,picture);
  notice := (result #>> '{announcement,id}')::uuid;
  initial := (result #>> '{announcement,image_version}')::uuid;
  assert initial is not null and notice is not null;
  assert public.get_announcement_image(notice, initial, true) = picture;
  assert public.get_announcement_image(notice, initial, false) is null;
  assert public.get_admin_announcements('Artwork test') @> jsonb_build_array(jsonb_build_object('id',notice,'image_version',initial));

  perform public.update_announcement(publisher,notice,'Artwork test','Published',p_status=>'published');
  assert public.get_announcement_image(notice, initial, false) = picture;
  assert public.get_public_announcements(20) @> jsonb_build_array(jsonb_build_object('id',notice,'image_version',initial));
  assert public.get_pending_popup_announcements(publisher) @> jsonb_build_array(jsonb_build_object('id',notice,'image_version',initial));
  assert public.acknowledge_popup_announcement(publisher,notice)->>'ok' = 'true';

  result := public.save_announcement_with_image(publisher,notice,'Artwork test','Updated','info','published',false,null,null,null,picture);
  replacement := (result #>> '{announcement,image_version}')::uuid;
  assert replacement <> initial;
  assert public.get_announcement_image(notice, initial, true) is null;
  assert public.get_announcement_image(notice, replacement, false) = picture;
  assert not public.get_pending_popup_announcements(publisher) @> jsonb_build_array(jsonb_build_object('id',notice));
  result := public.save_announcement_with_image(publisher,notice,'Invalid update','Invalid','info','published',false,null,null,null,'YWJj');
  assert result->>'code' = 'ANNOUNCEMENT_IMAGE_INVALID';
  assert (select content = 'Updated' from public.announcements where id = notice);
  assert public.get_announcement_image(notice, replacement, false) = picture;

  perform public.update_announcement(publisher,notice,'Artwork test','Scheduled',p_status=>'published',p_starts_at=>now()+interval '1 day');
  assert public.get_announcement_image(notice, replacement, false) is null;
  perform public.update_announcement(publisher,notice,'Artwork test','Expired',p_status=>'published',p_ends_at=>now());
  assert public.get_announcement_image(notice, replacement, false) is null;
  perform public.update_announcement(publisher,notice,'Artwork test','Withdrawn',p_status=>'offline');
  assert public.get_announcement_image(notice, replacement, false) is null;
  assert public.get_announcement_image(notice, replacement, true) = picture;

  result := public.save_announcement_with_image(publisher,notice,'Artwork test','Removed','info','published',false,null,null,null,'');
  assert result #> '{announcement,image_version}' = 'null'::jsonb;
  assert not exists (select 1 from private.announcement_images where announcement_id = notice);
  result := public.save_announcement_with_image(publisher,notice,'Artwork test','Restored','info','published',false,null,null,null,picture);
  replacement := (result #>> '{announcement,image_version}')::uuid;
  perform public.delete_announcement(publisher, notice);
  assert public.get_announcement_image(notice, replacement, true) is null;
  assert not exists (select 1 from private.announcement_images where announcement_id = notice);

  assert not has_function_privilege('anon', 'public.get_announcement_image(uuid,uuid,boolean)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.get_announcement_image(uuid,uuid,boolean)', 'EXECUTE');
  assert not has_function_privilege('authenticated', 'public.save_announcement_with_image(uuid,uuid,text,text,text,text,boolean,timestamptz,timestamptz,boolean,text)', 'EXECUTE');
  assert not has_table_privilege('anon','private.announcement_images','SELECT');
  assert not has_table_privilege('authenticated','private.announcement_images','SELECT');
end;
$$;
rollback;
