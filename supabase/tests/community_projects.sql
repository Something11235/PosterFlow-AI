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
rollback;
