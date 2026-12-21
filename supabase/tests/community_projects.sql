-- Run after the normal community migration series. Keep all fixtures local to this transaction.
begin;
do $$
declare
  creator uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  req uuid;
  k text;
  lease jsonb;
  item jsonb;
  doc jsonb;
  original uuid;
begin
  foreach k in array array['3d','game'] loop
    req := gen_random_uuid();
    lease := public.pf_community_reserve(creator,'studio',req,'sample',k,'preview','');
    original := (lease->>'id')::uuid;
    assert public.pf_community_detail(original,viewer) is null;
    doc := jsonb_build_object('content',jsonb_build_object('version',1,'type',k),
      'remix',jsonb_build_object('author_name','original','title','existing work','id',gen_random_uuid()));
    perform public.pf_community_stage(original,(lease->>'claim')::uuid,'preview.jpg');
    perform public.pf_community_finish(original,(lease->>'claim')::uuid,'preview.jpg',doc);
    item := public.pf_community_detail(original,viewer)->'post';
    assert item->>'kind' = k and item->'content' = doc->'content';
    assert item->'remix' = doc->'remix' and item->>'media_url' = 'preview.jpg';
    assert not (item ? 'owner');
    assert (public.pf_community_reserve(creator,'studio',req,'sample',k,'preview','')->>'claim') is null;
  end loop;
  begin
    perform public.pf_community_reserve(creator,'studio',gen_random_uuid(),'other','unknown','other','');
    raise exception 'unexpected project kind was accepted';
  exception when check_violation then null;
  end;
end $$;

-- At the editor limit, only the detail RPC should transfer the full document.
do $capacity$
declare
  creator uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  title text := gen_random_uuid()::text;
  entry text;
  script text := 'scene.add(new THREE.Group()); //';
  sources jsonb;
  project jsonb;
  kind text;
  lease jsonb;
  post uuid;
  listing jsonb;
begin
  select '<html><body>'||string_agg(format('<script src="f%s.js"></script>',i),'' order by i)||'</body></html>'
    into entry from generate_series(1,99) as i;
  select jsonb_agg(jsonb_build_object('name',format('f%s.js',i),
           'content','//'||repeat('x',case when i=1 then 1048576-octet_length(entry)-2*99 else 0 end)) order by i)
    into sources from generate_series(1,99) as i;
  set local role service_role;
  foreach kind in array array['game','3d'] loop
    project := case when kind='game' then jsonb_build_object('version',1,'mode','html','html',entry,'files',sources)
               else jsonb_build_object('version',1,'mode','three','code',script||repeat('x',1048576-octet_length(script))) end;
    lease := public.pf_community_reserve(creator,'studio',gen_random_uuid(),'sample',kind,title,'');
    post := (lease->>'id')::uuid;
    perform public.pf_community_stage(post,(lease->>'claim')::uuid,'preview.jpg');
    perform public.pf_community_finish(post,(lease->>'claim')::uuid,'preview.jpg',jsonb_build_object('content',project));
    listing := public.pf_community_list(viewer,kind,title,'all','latest',0,1);
    assert listing#>>'{0,id}'=post::text and not ((listing->0) ? 'content');
    assert public.pf_community_detail(post,viewer)#>'{post,content}'=project;
  end loop;
  reset role;
end;
$capacity$;
rollback;
