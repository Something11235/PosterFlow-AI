-- Roll back all synthetic requests, account entries and price changes.
begin;
set local plpgsql.check_asserts = on;
update private.supplier_price_cards set prices='{
  "gpt-6.3-astra":{"input":20,"output":100,"cache_read":2,"cache_write":40},
  "deepseek-v4.1-flash":{"input":6,"output":24,"cache_read":0.12},
  "deepseek_peak":{"input":12,"output":48,"cache_read":0.24}
}' where model='buytoken';

do $$
declare
  uid uuid := gen_random_uuid(); rid uuid; mode text;
  tag text := 'studio_' || left(uid::text,8);
  day_ date := (now() at time zone 'Asia/Shanghai')::date;
  astra text := 'gpt-6.3-astra'; fp text := repeat('f',64);
  report_fn text := 'get_admin_studio_overview(text,date,date,text,integer)';
  counters jsonb := '{"status":"confirmed","input_tokens":1000,"output_tokens":100,"total_tokens":1100,
                      "cache_read_tokens":400,"cache_miss_tokens":600,"cache_write_tokens":200}';
  answer jsonb := '{"reply":"PRIVATE_REPLY_NOT_FOR_REPORTS"}';
  r jsonb; chat jsonb; scene jsonb; game jsonb;
begin
  assert not has_function_privilege('anon','public.'||report_fn,'execute');
  assert not has_function_privilege('authenticated','public.'||report_fn,'execute');
  assert not has_function_privilege('authenticated','private.'||report_fn,'execute');
  assert has_function_privilege('service_role','public.'||report_fn,'execute');
  assert not has_function_privilege('service_role','private.admin_chat_report(text,date,date,text,integer)','execute');
  assert not has_table_privilege('service_role','private.ai_chat_requests','select');

  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,tag||'@example.invalid',now(),jsonb_build_object('username',tag||'_owner'));
  update public.credit_accounts set balance=10,total_spent=0,total_refunded=0 where user_id=uid;

  set local role service_role;
  begin
    perform public.get_admin_studio_overview('chat',day_,day_);
    raise exception 'ordinary chat must use its own RPC';
  exception when invalid_parameter_value then null; end;
  assert public.begin_ai_chat_request(uid,gen_random_uuid(),astra,'other',fp,2000,1000)->>'code'
    = 'AI_CHAT_INPUT_INVALID';

  foreach mode in array array['chat','game_free','game_demo','3d_demo','blender','3d_free'] loop
    rid := gen_random_uuid();
    r := public.begin_ai_chat_request(uid,rid,astra,mode,fp,2000,1000);
    assert r->>'leader'='true' and r#>>'{request,kind}'=mode, r::text;
    assert (r#>>'{request,billing,reserved_credits}')::numeric=0.18;
    assert public.begin_ai_chat_request(uid,rid,astra,mode,fp,2000,1000)->>'leader'='false';
    if mode='blender' then continue; end if;
    if mode='3d_demo' then
      perform public.finish_ai_chat_request(uid,rid,null,'{"status":"partial","input_tokens":999}',
                                            'AI_CHAT_RESPONSE_INTERRUPTED');
    elsif mode='game_demo' then
      perform public.finish_ai_chat_request(uid,rid,answer,'{"status":"missing"}',null);
    else
      if mode='3d_free' then
        assert public.begin_ai_chat_request(uid,rid,astra,'chat',fp,2000,1000)->>'code'
          = 'AI_CHAT_REQUEST_CONFLICT';
        reset role;
        update private.supplier_price_cards set prices=jsonb_set(prices,'{gpt-6.3-astra,output}','300')
          where model='buytoken';
        set local role service_role;
      end if;
      -- Even after the rate change, charge 400 normal + 400 cached + 200 written + 100 output.
      r := public.finish_ai_chat_request(uid,rid,answer,counters,null);
      assert (r#>>'{request,billing,charged_credits}')::numeric=0.0268, r::text;
      assert public.finish_ai_chat_request(uid,rid,null,null,'AI_CHAT_FAILED')=r;
    end if;
  end loop;
  reset role;
  assert (select count(*)=6 from private.ai_chat_requests where user_id=uid);
  assert (select count(*)=3 from public.credit_transactions where user_id=uid and type='spend');
  assert (select count(*)=1 from public.credit_transactions where user_id=uid and type='spend'
    and metadata->>'kind'='3d_free' and metadata->>'request_id'=rid::text);
  assert (select balance=10-3*0.0268-0.18 from public.credit_accounts where user_id=uid);
  -- A purged reply must not affect classification or spend.
  update private.ai_chat_requests set result=null where user_id=uid and kind='game_free';

  set local role service_role;
  chat := public.get_admin_ai_chat_overview(day_,day_,uid::text);
  scene := public.get_admin_studio_overview('3d',day_,day_,upper(tag));
  game := public.get_admin_studio_overview('game',day_,day_,tag||'@example.invalid');
  assert chat->'metrics' @> '{"requests":1,"completed":1,"credits":0.0268}'::jsonb, chat::text;
  assert jsonb_array_length(chat->'jobs')=1 and not ((chat#>'{jobs,0}') ? 'kind');
  assert not ((chat->'metrics') ?| array['free','demo','blender']);
  assert scene->'metrics' @> '{"requests":3,"users":1,"completed":1,"pending":1,"failed":1,"unbilled":0,
    "free":1,"demo":1,"blender":1,"credits":0.0268,"reserved":0.18,
    "input_tokens":1000,"output_tokens":100,"cache_read_tokens":400,"cache_write_tokens":200}'::jsonb, scene::text;
  assert scene->'jobs' @> '[{"kind":"3d_free","charged_credits":0.0268},{"kind":"blender","status":"processing"},
                            {"kind":"3d_demo","status":"failed"}]'::jsonb;
  assert scene->'failures'='[{"error_code":"AI_CHAT_RESPONSE_INTERRUPTED","requests":1}]'::jsonb;
  assert scene->'models' @> '[{"model":"gpt-6.3-astra","requests":3,"failed":1,"credits":0.0268}]'::jsonb;
  assert game->'metrics' @> '{"requests":2,"completed":2,"failed":0,"unbilled":1,
      "free":1,"demo":1,"blender":0,"reserved":0,"credits":0.0268}'::jsonb, game::text;
  assert game->'jobs' @> '[{"kind":"game_free","charged_credits":0.0268},
                          {"kind":"game_demo","error_code":"AI_CHAT_USAGE_UNCONFIRMED"}]'::jsonb;
  assert game->'failures'='[]';
  foreach r in array array[chat,scene,game] loop
    assert strpos(r::text,'PRIVATE_REPLY_NOT_FOR_REPORTS')=0 and strpos(r::text,fp)=0;
    assert not exists(select 1 from jsonb_array_elements(r->'jobs') j where
      (j - array['request_id','kind','user_id','username','email','created_at','model','status',
                  'input_tokens','output_tokens','cache_read_tokens','cache_write_tokens',
                  'charged_credits','reserved_credits','error_code']) <> '{}');
  end loop;
  r := public.get_admin_studio_overview('3d',day_,day_,uid::text,1);
  assert jsonb_array_length(r->'jobs')=1 and r->'metrics'=scene->'metrics';
  r := public.get_admin_studio_overview('game',day_+1,day_+1,uid::text);
  assert r->'jobs'='[]' and r->'metrics' @> '{"requests":0,"free":0,"demo":0,"blender":0}'::jsonb;
  reset role;
end; $$;
rollback;
