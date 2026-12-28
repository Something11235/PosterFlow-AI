begin;
set local role service_role;
do $$
declare
  a uuid:=gen_random_uuid();
  b uuid:=gen_random_uuid();
  xid uuid;
  ticket jsonb;
  result jsonb;
  theme uuid;
  shelf uuid;
begin
  ticket:=public.pf_community_reserve(a,'A',gen_random_uuid(),'f','prompt','A title','');
  xid:=(ticket->>'id')::uuid;
  perform public.pf_community_finish(xid,(ticket->>'claim')::uuid,'','{"content":"hello"}');
  begin
    perform public.pf_community_curate(b,'B',false,jsonb_build_object('action','feature','post',xid,'active',true));
    raise exception 'non-admin featured a work';
  exception when sqlstate 'PFC06' then null;end;
  perform public.pf_community_curate(b,'B',true,jsonb_build_object('action','feature','post',xid,'active',true));
  result:=public.pf_community_discover(null,'{"feed":"featured"}',null,'',0,24);
  assert result->'posts'->0->>'id'=xid::text and not (result->'posts'->0 ? 'owner');
  theme:=(public.pf_community_curate(b,'B',true,jsonb_build_object('action','theme','title','test','deadline',now()+interval '1 day'))->>'id')::uuid;
  shelf:=(public.pf_community_curate(a,'A',false,'{"action":"collection","title":"作品"}')->>'id')::uuid;
  perform public.pf_community_curate(a,'A',false,jsonb_build_object('action','membership','post',xid,'group',theme,'active',true));
  perform public.pf_community_curate(a,'A',false,jsonb_build_object('action','membership','post',xid,'group',shelf,'active',true));
  result:=public.pf_community_discover(a,jsonb_build_object('feed','groups','post',xid),null,'',0,24);
  assert jsonb_array_length(result->'groups')>=2;
  for i in 1..2 loop
    perform public.pf_community_curate(b,'B',false,jsonb_build_object('action','follow','post',xid,'active',true));
    perform public.pf_community_react(xid,b,'like',true);
    perform public.pf_community_comment(xid,b,'B','comment');
  end loop;
  result:=public.pf_community_discover(b,jsonb_build_object('feed','author','post',xid),null,'',0,24);
  assert result->'profile'->>'followers'='1' and result->'profile'->>'following'='true';
  result:=public.pf_community_discover(a,'{"feed":"notices"}',null,'',0,24);
  assert jsonb_array_length(result->'notices')=3;
  result:=public.pf_community_discover(b,'{"feed":"rank"}',null,'',0,24);
  assert result->'posts'->0->>'score'='2' and result->'posts'->0->>'rank'='1', result::text;
  perform public.pf_community_moderate('post',xid,b,true,'check');
  result:=public.pf_community_discover(a,jsonb_build_object('feed','group','group',shelf),null,'',0,24);
  assert result->'posts'='[]'::jsonb;
  perform public.pf_community_moderate('post',xid,b,false,'restore');
  perform public.pf_community_curate(a,'A',false,jsonb_build_object('action','private','post',xid));
  assert public.pf_community_detail(xid,a) is null;
  assert public.pf_community_discover(b,'{"feed":"rank"}',null,'',0,24)->'posts'='[]'::jsonb;
  assert public.pf_community_discover(b,'{"feed":"private"}',null,'',0,24)->'posts'='[]'::jsonb;
  assert public.pf_community_discover(a,'{"feed":"private"}',null,'',0,24)->'posts'->0->>'content'='hello';
end $$;
rollback;
