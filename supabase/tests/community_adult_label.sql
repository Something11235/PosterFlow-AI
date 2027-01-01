-- In-memory fixtures only. Verify old documents, locked updates and previews.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.pf_community_list(uuid,text,text,text,text,integer,integer)',
    'public.pf_community_curate(uuid,text,boolean,jsonb)',
    'private.community_present(private.community_posts,uuid,boolean)',
    'public.pf_community_moderation_list(integer,integer)'
  ] loop
    assert not has_function_privilege('anon',fn,'execute');
    assert not has_function_privilege('authenticated',fn,'execute');
    assert has_function_privilege('service_role',fn,'execute');
  end loop;
end $$;

set local role service_role;
do $$
declare
  author uuid:=gen_random_uuid();
  moderator uuid:=gen_random_uuid();
  reader uuid:=gen_random_uuid();
  post_id uuid;
  ticket jsonb;
  req jsonb;
  result jsonb;
  doc jsonb:='{"content":"fixture content","prompt":"fixture prompt","model":"fixture"}';
  marked jsonb:='{"adult":true,"adult_locked":true}';
  clear jsonb:='{"adult":false,"adult_locked":false}';
begin
  ticket:=public.pf_community_reserve(author,'A',gen_random_uuid(),'x','prompt','Label fixture','');
  post_id:=(ticket->>'id')::uuid;
  perform public.pf_community_finish(post_id,(ticket->>'claim')::uuid,'',doc);
  assert public.pf_community_detail(post_id,null)->'post' @> clear;
  assert public.pf_community_list(null,null,'Label fixture','all','latest',0,5)->0 @> clear;
  assert public.pf_community_list(null,null,'Label fixture','all','adult',0,5)='[]'::jsonb;
  req:=jsonb_build_object('action','adult','post',post_id,'active',true);
  begin
    perform public.pf_community_curate(reader,'R',false,req||'{"admin":true}'::jsonb);
    raise exception 'Reader changed a label';
  exception when sqlstate 'PFC06' then null; end;
  begin
    perform public.pf_community_curate(null,'A',true,req);
    raise exception 'Missing actor accepted';
  exception when sqlstate 'PFC06' then null; end;
  begin
    perform public.pf_community_curate(author,'A',false,req-'active');
    raise exception 'Missing state accepted';
  exception when sqlstate 'PFC06' then null; end;
  result:=public.pf_community_curate(author,'A',false,req);
  assert result='{"ok":true,"adult":true,"adult_locked":false}'::jsonb;
  result:=public.pf_community_curate(author,'A',false,req||'{"active":false}'::jsonb);
  assert result @> clear;
  perform public.pf_community_curate(author,'A',false,req);
  for i in 1..2 loop
    result:=public.pf_community_curate(moderator,'M',true,req);
    assert result=marked||'{"ok":true}'::jsonb;
  end loop;
  begin
    perform public.pf_community_curate(author,'A',false,req||'{"active":false}'::jsonb);
    raise exception 'Author cleared a moderation lock';
  exception when sqlstate 'PFC06' then null; end;
  begin
    perform public.pf_community_curate(author,'A',false,req);
    raise exception 'Author bypassed a lock by re-marking';
  exception when sqlstate 'PFC06' then null; end;
  perform public.pf_community_curate(moderator,'M',true,req||'{"action":"feature"}'::jsonb);
  perform public.pf_community_react(post_id,reader,'save',true);
  result:=public.pf_community_detail(post_id,null)->'post';
  assert result @> (doc||marked) and not result ? 'owner';
  assert public.pf_community_list(null,null,'Label fixture','all','latest',0,5)->0 @> marked;
  assert public.pf_community_list(reader,null,'','saved','latest',0,5)->0 @> marked;
  assert public.pf_community_list(reader,'prompt','Label fixture','saved','adult',0,5)->0 @> marked;
  assert public.pf_community_list(author,'prompt','Label fixture','mine','adult',0,5)->0 @> marked;
  assert public.pf_community_list(reader,null,'Label fixture','mine','adult',0,5)='[]'::jsonb;
  assert public.pf_community_list(null,'video','Label fixture','all','adult',0,5)='[]'::jsonb;
  assert public.pf_community_list(null,null,'not a match','all','adult',0,5)='[]'::jsonb;
  ticket:=public.pf_community_reserve(reader,'R',gen_random_uuid(),'y','prompt','Label fixture 2','');
  perform public.pf_community_finish((ticket->>'id')::uuid,(ticket->>'claim')::uuid,'',doc||'{"adult":true}'::jsonb);
  result:=public.pf_community_list(null,null,'Label fixture','all','adult',0,2);
  assert jsonb_array_length(result)=2 and result->0<>result->1;
  assert public.pf_community_list(null,null,'Label fixture','all','adult',0,1)->0=result->0;
  assert public.pf_community_list(null,null,'Label fixture','all','adult',1,1)->0=result->1;
  assert public.pf_community_list(null,null,'Label fixture','all','adult',2,1)='[]'::jsonb;
  result:=public.pf_community_discover(null,'{"feed":"featured"}',null,'Label fixture',0,24);
  assert result->'posts'->0 @> marked and not (result->'posts'->0 ? 'content');
  perform public.pf_community_moderate('post',post_id,moderator,true,'check');
  assert public.pf_community_detail(post_id,null) is null;
  assert public.pf_community_list(author,null,'Label fixture','mine','adult',0,5)='[]'::jsonb;
  assert public.pf_community_moderation_list(0,1)->0 @> marked;
  begin
    perform public.pf_community_curate(moderator,'M',true,req);
    raise exception 'Hidden post was changed';
  exception when sqlstate 'PFC01' then null; end;
  perform public.pf_community_moderate('post',post_id,moderator,false,'restore');
  result:=public.pf_community_curate(moderator,'M',true,req||'{"active":false}'::jsonb);
  assert result @> clear;
  assert public.pf_community_detail(post_id,null)->'post' @> (doc||clear);
  perform public.pf_community_curate(author,'A',false,req);
  perform public.pf_community_curate(author,'A',false,req||'{"action":"private"}'::jsonb);
  result:=public.pf_community_discover(author,'{"feed":"private"}',null,'',0,24);
  assert result->'posts'->0 @> '{"adult":true,"adult_locked":false}'::jsonb;
  begin
    perform public.pf_community_curate(moderator,'M',true,req);
    raise exception 'Withdrawn post was changed';
  exception when sqlstate 'PFC01' then null; end;
end $$;
rollback;
