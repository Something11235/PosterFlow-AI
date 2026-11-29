begin;
do $$
begin
    assert not has_function_privilege('authenticated','public.pf_community_moderate(text,uuid,uuid,boolean,text)','EXECUTE');
    assert not has_function_privilege('anon','public.pf_community_moderation_list(integer,integer)','EXECUTE');
    assert not has_table_privilege('authenticated','private.community_moderation_events','SELECT');
    assert not has_table_privilege('service_role','private.community_moderation_events','DELETE');
end $$;
set local role service_role;
do $$
declare
    author uuid := gen_random_uuid();
    admin uuid := gen_random_uuid();
    reader uuid := gen_random_uuid();
    post uuid;
    comment uuid;
    result jsonb;
begin
    result := public.pf_community_reserve(author,'A',gen_random_uuid(),'hash','image','Moderation test','');
    post := (result->>'id')::uuid;
    perform public.pf_community_finish(post,(result->>'claim')::uuid,'url','{"prompt":"test"}');
    perform public.pf_community_react(post,reader,'save',true);
    perform public.pf_community_comment(post,reader,'R','Hidden comment');
    comment := (public.pf_community_detail(post,null)#>>'{comments,0,id}')::uuid;
    perform public.pf_community_moderate('comment',comment,admin,true,'spam');
    perform public.pf_community_moderate('comment',comment,admin,true,'retry');
    result := public.pf_community_detail(post,reader);
    assert result->'comments'='[]'::jsonb and result#>>'{post,comment_count}'='0';
    assert public.pf_community_list(reader,null,'Moderation test','saved','popular',0,1)#>>'{0,comment_count}'='0';
    perform public.pf_community_moderate('post',post,admin,true,'review');
    assert public.pf_community_detail(post,author) is null;
    assert public.pf_community_list(author,null,'Moderation test','mine','latest',0,1)='[]'::jsonb;
    assert public.pf_community_list(reader,null,'Moderation test','saved','popular',0,1)='[]'::jsonb;
    assert public.pf_community_moderation_list(0,1)#>>'{0,id}'=post::text;
    assert public.pf_community_moderation_list(1,1)#>>'{0,id}'=comment::text;
    assert public.pf_community_abandoned(post)='[]'::jsonb;
    begin
        perform public.pf_community_react(post,reader,'like',true);
        raise exception 'allowed reaction while hidden';
    exception when sqlstate 'PFC01' then null; end;
    begin
        perform public.pf_community_comment(post,reader,'R','late');
        raise exception 'allowed comment while hidden';
    exception when sqlstate 'PFC01' then null; end;
    perform public.pf_community_moderate('post',post,admin,false,'restored');
    result := public.pf_community_detail(post,reader);
    assert result#>>'{post,media_url}'='url' and result->'comments'='[]'::jsonb;
    perform public.pf_community_moderate('comment',comment,admin,false,'');
    result := public.pf_community_detail(post,reader);
    assert result#>>'{post,comment_count}'='1' and result#>>'{comments,0,id}'=comment::text;
    assert (select count(*)=4 from private.community_moderation_events where post_id=post and admin_id=admin);
    perform public.pf_community_moderate('post',post,admin,true,'review');
    assert public.pf_community_withdraw(post,author)='url';
    begin
        perform public.pf_community_moderate('post',post,admin,false,'');
        raise exception 'restored an author withdrawal';
    exception when sqlstate 'PFC01' then null; end;
    assert public.pf_community_detail(post,author) is null;
    assert not exists(select from jsonb_array_elements(public.pf_community_moderation_list(0,101)) item where item->>'post_id'=post::text);
end $$;
rollback;
