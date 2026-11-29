-- Run after the community_data migration. All fixture data rolls back.
begin;
do $$
declare f regprocedure;
begin
    for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
        and starts_with(proname,'pf_community_')
    loop
        assert not has_function_privilege('anon',f,'EXECUTE');
        assert not has_function_privilege('authenticated',f,'EXECUTE');
        assert has_function_privilege('service_role',f,'EXECUTE');
    end loop;
    assert not has_table_privilege('authenticated','private.community_posts','select');
end $$;
set local role service_role;
do $$
declare
    author uuid := gen_random_uuid();
    reader uuid := gen_random_uuid();
    req uuid := gen_random_uuid();
    res jsonb;
    post uuid;
    old_claim uuid;
    claim uuid;
    url text;
    cleanup jsonb;
begin
    res := public.pf_community_reserve(author,'Creator',req,'hash','image','Sunrise','Coast');
    post := (res->>'id')::uuid;
    old_claim := (res->>'claim')::uuid;
    assert public.pf_community_detail(post,null) is null;
    perform public.pf_community_stage(post,old_claim,'first');
    begin
        perform public.pf_community_reserve(author,'Creator',req,'hash','image','Sunrise','Coast');
        raise exception 'reserved an active claim twice';
    exception when sqlstate 'PFC04' then null; end;
    begin
        perform public.pf_community_reserve(author,'Creator',req,'other','image','Different','');
        raise exception 'reused request id with a different fingerprint';
    exception when sqlstate 'PFC02' then null; end;
    update private.community_posts set lease_until=now()-interval '1 minute' where id=post;
    cleanup := public.pf_community_abandoned(post);
    assert jsonb_array_length(cleanup)=1 and cleanup->0->>'media_url'='first';
    perform public.pf_community_cleaned(old_claim::text,(cleanup->0->>'revision')::uuid);
    res := public.pf_community_reserve(author,'Creator',req,'hash','image','Sunrise','Coast');
    assert (res->>'id')::uuid=post;
    claim := (res->>'claim')::uuid;
    perform public.pf_community_stage(post,claim,'second');
    perform public.pf_community_finish(post,claim,'second','{"prompt":"public prompt","content":"full content"}');
    perform public.pf_community_release(post,claim,'second');
    assert public.pf_community_abandoned(post)='[]'::jsonb;
    begin
        perform public.pf_community_finish(post,old_claim,'first','{}');
        raise exception 'late writer overwrote published content';
    exception when sqlstate 'PFC04' then null; end;
    perform public.pf_community_release(post,old_claim,'first');
    cleanup := public.pf_community_abandoned(post);
    assert jsonb_array_length(cleanup)=1 and cleanup->0->>'media_url'='first';
    perform public.pf_community_cleaned(old_claim::text,(cleanup->0->>'revision')::uuid);
    res := public.pf_community_reserve(author,'Creator',req,'hash','image','Sunrise','Coast');
    assert res->>'claim' is null and (res->>'id')::uuid=post;
    perform public.pf_community_react(post,reader,'like',true);
    perform public.pf_community_react(post,reader,'like',true);
    perform public.pf_community_react(post,reader,'save',true);
    perform public.pf_community_comment(post,reader,'Reader','Great.');
    res := public.pf_community_detail(post,reader);
    assert (res#>>'{post,like_count}')::int=1 and (res#>>'{post,save_count}')::int=1;
    assert res#>>'{post,liked}'='true' and res#>>'{post,is_mine}'='false';
    assert res#>>'{comments,0,text}'='Great.' and res#>>'{comments,0,is_mine}'='true';
    assert res#>>'{post,content}'='full content' and not (res->'post' ? 'owner');
    res := public.pf_community_list(reader,'image','Coast','saved','popular',0,25);
    assert jsonb_array_length(res)=1 and not (res->0 ? 'content');
    assert public.pf_community_list(reader,null,'','mine','latest',0,25)='[]'::jsonb;
    perform public.pf_community_react(post,reader,'like',false);
    perform public.pf_community_react(post,reader,'like',false);
    assert public.pf_community_detail(post,null)#>>'{post,like_count}'='0';
    begin
        perform public.pf_community_withdraw(post,reader);
        raise exception 'withdrew a different account''s work';
    exception when sqlstate 'PFC01' then null; end;
    url := public.pf_community_withdraw(post,author);
    assert url='second' and public.pf_community_detail(post,null) is null;
    assert public.pf_community_abandoned(post)->0->>'media_url'='second';
    perform public.pf_community_cleaned('withdraw:'||post::text,post);
    assert public.pf_community_withdraw(post,author)='';
    begin
        perform public.pf_community_comment(post,reader,'Reader','late comment');
        raise exception 'commented on withdrawn post';
    exception when sqlstate 'PFC01' then null; end;
    begin
        perform public.pf_community_reserve(author,'Creator',req,'hash','image','Sunrise','Coast');
        raise exception 'recreated withdrawn post';
    exception when sqlstate 'PFC03' then null; end;
end $$;
rollback;
