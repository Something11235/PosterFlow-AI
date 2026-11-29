begin;
insert into auth.users (id,email,email_confirmed_at,raw_user_meta_data) values
 ('eb110000-0000-4000-8000-000000000009','gallery-test@example.invalid',now(),'{"username":"gallery_test"}');
set local role service_role;
do $$
declare
  actor uuid := 'eb110000-0000-4000-8000-000000000009';
  bytes text := 'UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v02aAA=';
  a uuid; b uuid; notice uuid; result jsonb;
begin
  a:=public.stage_announcement_image(actor,bytes);
  b:=public.stage_announcement_image(actor,bytes);
  result:=public.save_announcement_images(actor,null,'Gallery test','body','info','published',true,null,null,true,array[b,a]);
  notice:=(result#>>'{announcement,id}')::uuid;
  assert notice is not null;
  assert result#>'{announcement,image_versions}'=to_jsonb(array[b,a]);
  assert public.get_announcement_image(notice,b,false)=bytes and public.get_announcement_image(notice,a,false)=bytes;
  assert public.get_pending_popup_announcements(null) @> jsonb_build_array(jsonb_build_object('id',notice,'image_versions',array[b,a]));
  result:=public.save_announcement_images(actor,null,'Other test','body','info','draft',false,null,null,false,array[a]);
  assert result->>'ok'='false';
  result:=public.save_announcement_images(actor,notice,'Gallery test','edit','info','draft',false,null,null,false,array[a]);
  assert result#>'{announcement,image_versions}'=to_jsonb(array[a]);
  assert public.get_announcement_image(notice,b,true) is null and public.get_announcement_image(notice,a,false) is null;
  assert public.get_announcement_image(notice,a,true)=bytes;
  assert not has_function_privilege('authenticated','public.stage_announcement_image(uuid,text)','execute');
end $$;
rollback;
