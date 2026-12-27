-- Local, synthetic accounts. The service role never handles media or credentials.
begin;
set local plpgsql.check_asserts=on;
do $test$
declare
    a uuid := gen_random_uuid(); b uuid := gen_random_uuid();
    first_id text := gen_random_uuid()::text; second_id text := gen_random_uuid()::text;
    table_name constant text := 'private.account_favorites';
    fn constant text := 'public.sync_account_favorites(uuid,text,text[],text[])';
    role_name text; scope_name text; result jsonb; works text[]; item text;
    batch text[]; i integer;
begin
    assert (select relrowsecurity from pg_class where oid=table_name::regclass);
    assert (select not prosecdef and 'search_path=""'=any(proconfig) from pg_proc where oid=fn::regprocedure);
    foreach role_name in array array['anon','authenticated'] loop
        assert not has_table_privilege(role_name,table_name,'select,insert,update,delete');
        assert not has_function_privilege(role_name,fn,'execute');
    end loop;
    assert has_function_privilege('service_role',fn,'execute');
    assert not has_table_privilege('service_role',table_name,'update,truncate');
    insert into auth.users(id,email,email_confirmed_at)
        values(a,a||'@example.invalid',now()),(b,b||'@example.invalid',now());
    set local role service_role;
    foreach scope_name in array array['models-platform','models-own_key','tavern','chat','works'] loop
        assert public.sync_account_favorites(a,scope_name,'{}','{}')->'ids'='[]'::jsonb;
    end loop;

    result := public.sync_account_favorites(a,'models-platform',array['gpt-6.3-astra','gpt-6.2-sol'],'{}');
    assert result->'ids'='["gpt-6.3-astra","gpt-6.2-sol"]'::jsonb;
    assert public.sync_account_favorites(a,'models-platform',array['gpt-6.2-sol'],'{}')=result;
    assert public.sync_account_favorites(a,'models-own_key','{}','{}')->'ids'='[]'::jsonb;
    perform public.sync_account_favorites(a,'models-own_key',array['suno'],'{}');
    assert public.sync_account_favorites(a,'models-platform','{}','{}')=result;
    result := public.sync_account_favorites(a,'chat',array[first_id,first_id],'{}');
    assert result->'ids'=jsonb_build_array(first_id);
    result := public.sync_account_favorites(a,'chat',array[second_id],'{}');
    assert result->'ids'=jsonb_build_array(second_id,first_id);
    assert public.sync_account_favorites(b,'chat','{}','{}')->'ids'='[]'::jsonb;
    perform public.sync_account_favorites(b,'chat',array[first_id],'{}');
    perform public.sync_account_favorites(a,'chat','{}',array[first_id]);
    assert public.sync_account_favorites(a,'chat','{}',array[first_id])->'ids'=jsonb_build_array(second_id);
    assert public.sync_account_favorites(b,'chat','{}','{}')->'ids'=jsonb_build_array(first_id);

    works := array['file:image:'||first_id||':1','file:audio:'||second_id||':2','file:video:'||first_id||':1',
                   'history:music:'||first_id,'history:image:'||first_id,'history:video:'||second_id,
                   '3d:'||first_id,'game:'||second_id,'ppt:'||first_id,'ppt:guest-original-'||second_id,
                   'canvas:'||second_id,'audio:'||first_id];
    result := public.sync_account_favorites(a,'works',works,'{}');
    assert result->'ids'=to_jsonb(works);
    assert public.sync_account_favorites(a,'works',works,works)->>'code'='FAVORITES_INVALID';
    assert public.sync_account_favorites(a,'chat',array['message body'],'{}')->>'code'='FAVORITES_INVALID';
    assert public.sync_account_favorites(a,'unknown','{}','{}')->>'code'='FAVORITES_INVALID';
    assert public.sync_account_favorites(a,'tavern',array[null::text],'{}')->>'code'='FAVORITES_INVALID';
    assert public.sync_account_favorites(a,'tavern',array[['test']],'{}')->>'code'='FAVORITES_INVALID';
    foreach item in array array['ppt:initial','https://example.invalid','draft text','file:image:'||first_id||':0'] loop
        assert public.sync_account_favorites(a,'works',array[item],works)->>'code'='FAVORITES_INVALID';
    end loop;
    assert public.sync_account_favorites(a,'works','{}','{}')=result;

    -- The batch and collection limits are independent. At capacity a rejected
    -- request cannot silently remove an item or prevent an equal-size swap.
    batch := array(select 'character-'||n from generate_series(1,300) as t(n));
    assert public.sync_account_favorites(a,'tavern',batch,array['old'])->>'code'='FAVORITES_INVALID';
    for i in 0..6 loop
        batch := array(select 'character-'||n from generate_series(i*300+1,least(2000,(i+1)*300)) as t(n));
        result := public.sync_account_favorites(a,'tavern',batch,'{}');
        assert jsonb_array_length(result->'ids')=least(2000,(i+1)*300);
    end loop;
    assert public.sync_account_favorites(a,'tavern',batch,'{}')=result;
    assert public.sync_account_favorites(a,'tavern',array['new','extra'],array['character-1'])->>'code'='FAVORITES_LIMIT';
    assert public.sync_account_favorites(a,'tavern','{}','{}')=result;
    result := public.sync_account_favorites(a,'tavern',array['tavern-lanxing'],array['character-1']);
    assert jsonb_array_length(result->'ids')=2000 and result#>>'{ids,0}'='tavern-lanxing';
    assert not (result->'ids' ? 'character-1');
    reset role;

    update public.profiles set status='frozen' where id=a;
    assert public.sync_account_favorites(a,'chat','{}',array[second_id])->>'code'='ACCOUNT_UNAVAILABLE';
    assert exists(select 1 from private.account_favorites where user_id=a and item_id=second_id);
    delete from auth.users where id=a;
    assert not exists(select 1 from private.account_favorites where user_id=a);
    assert public.sync_account_favorites(a,'chat','{}','{}')->>'code'='ACCOUNT_UNAVAILABLE';
    assert public.sync_account_favorites(b,'chat','{}','{}')->'ids'=jsonb_build_array(first_id);
end;
$test$;
rollback;
