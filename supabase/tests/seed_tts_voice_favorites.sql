-- Disposable users, with no provider, storage or billable request.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
    a uuid := gen_random_uuid();
    b uuid := gen_random_uuid();
    first_voice text := 'multi_female_tuanzi_v3_uranus_bigtts';
    second_voice text := 'multi_male_taocheng_v3_uranus_bigtts';
    table_name constant text := 'private.seed_tts_voice_favorites';
    fn constant text := 'public.sync_seed_tts_voice_favorites(uuid,text[],text[])';
    role_name text;
    response jsonb;
begin
    assert (select relrowsecurity from pg_class where oid=table_name::regclass);
    assert not (select prosecdef from pg_proc where oid=fn::regprocedure);
    foreach role_name in array array['anon', 'authenticated'] loop
        assert not has_table_privilege(role_name, table_name, 'select,insert,update,delete');
        assert not has_function_privilege(role_name, fn, 'execute');
    end loop;
    assert has_function_privilege('service_role', fn, 'execute');
    assert has_table_privilege('service_role', table_name, 'select');
    assert has_table_privilege('service_role', table_name, 'insert');
    assert has_table_privilege('service_role', table_name, 'delete');
    assert not has_table_privilege('service_role', table_name, 'update');

    insert into auth.users(id, email, email_confirmed_at)
        values(a, a || '@example.invalid', now()), (b, b || '@example.invalid', now());
    assert public.sync_seed_tts_voice_favorites(a, '{}', '{}')->'voice_ids' = '[]'::jsonb;
    response := public.sync_seed_tts_voice_favorites(a, array[first_voice], '{}');
    assert response->'voice_ids' = jsonb_build_array(first_voice);
    response := public.sync_seed_tts_voice_favorites(a, array[second_voice, second_voice], '{}');
    assert response->'voice_ids' = jsonb_build_array(first_voice, second_voice);
    assert public.sync_seed_tts_voice_favorites(b, '{}', '{}')->'voice_ids' = '[]'::jsonb;
    perform public.sync_seed_tts_voice_favorites(b, array[second_voice], '{}');

    begin
        perform public.sync_seed_tts_voice_favorites(a, array[first_voice], array[first_voice]);
        raise exception 'overlap must be rejected';
    exception when invalid_parameter_value then null;
    end;
    begin
        perform public.sync_seed_tts_voice_favorites(a, array['invalid name'], array[first_voice]);
        raise exception 'malformed voice ID must be rejected';
    exception when check_violation then null;
    end;
    assert public.sync_seed_tts_voice_favorites(a, '{}', '{}')->'voice_ids' = jsonb_build_array(first_voice, second_voice);
    perform public.sync_seed_tts_voice_favorites(a, '{}', array[second_voice]);
    response := public.sync_seed_tts_voice_favorites(a, '{}', array[second_voice]);
    assert response->'voice_ids' = jsonb_build_array(first_voice);
    assert public.sync_seed_tts_voice_favorites(b, '{}', '{}')->'voice_ids' = jsonb_build_array(second_voice);

    update public.profiles set status='frozen' where id=a;
    response := public.sync_seed_tts_voice_favorites(a, '{}', array[first_voice]);
    assert response->>'code' = 'ACCOUNT_UNAVAILABLE';
    assert exists(select 1 from private.seed_tts_voice_favorites where user_id=a);
    delete from auth.users where id=a;
    assert not exists(select 1 from private.seed_tts_voice_favorites where user_id=a);
    assert public.sync_seed_tts_voice_favorites(a, '{}', '{}')->>'code' = 'ACCOUNT_UNAVAILABLE';
    assert public.sync_seed_tts_voice_favorites(b, '{}', '{}')->'voice_ids' = jsonb_build_array(second_voice);
end;
$$;
rollback;
