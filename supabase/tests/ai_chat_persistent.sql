-- Scratch database only. All fixtures roll back.
begin;
set local plpgsql.check_asserts=on;
update private.supplier_price_cards set prices='{
  "gpt-6.3-astra":{"input":24,"output":120,"cache_read":1.2,"cache_write":30},
  "gpt-6.2-sol":{"input":12,"output":60,"cache_read":0.6,"cache_write":15},
  "deepseek-v4.1-flash":{"input":12,"output":48,"cache_read":0.24},
  "deepseek_peak":{"input":12,"output":48,"cache_read":0.24}
}' where model='buytoken';

do $test$
declare
  uid uuid := gen_random_uuid();
  rid uuid;
  fp text := repeat('b',64);
  model_id text := 'gpt-6.3-astra';
  measured jsonb := '{"status":"confirmed","input_tokens":100,"output_tokens":3000,"total_tokens":3100}';
  state jsonb;
  receipt jsonb;
  k text;
  namespace text;
  cap numeric;
  rpc text := 'begin_persistent_ai_chat_request(uuid,uuid,text,text,text,integer,integer,numeric)';
begin
  foreach namespace in array array['public.','private.'] loop
    assert not has_function_privilege('anon',namespace||rpc,'execute');
    assert not has_function_privilege('authenticated',namespace||rpc,'execute');
    assert has_function_privilege('service_role',namespace||rpc,'execute');
  end loop;
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','cap_'||left(uid::text,10)));
  update public.credit_accounts set balance=10,total_spent=0,total_refunded=0 where user_id=uid;
  set local role service_role;
  foreach cap in array array[0,0.0099,0.10001,101,null,'NaN'::numeric] loop
    assert public.begin_persistent_ai_chat_request(uid,gen_random_uuid(),model_id,'chat',fp,100,4096,cap)->>'code'='AI_CHAT_INPUT_INVALID';
  end loop;
  foreach k in array array['3d_free','game_free','3d_demo','game_demo','chat'] loop
    rid := gen_random_uuid();
    state := public.begin_persistent_ai_chat_request(uid,rid,model_id,k,fp,100,4096,0.0123);
    assert state->>'leader'='true' and state#>>'{meter,run_budget}'='0.0123';
    assert public.stop_ai_chat_request(gen_random_uuid(),rid,true)->>'code'='AI_CHAT_NOT_FOUND';
    assert public.stop_ai_chat_request(uid,rid,false)#>>'{request,stop_requested}'='false';
    assert public.stop_ai_chat_request(uid,rid,true)#>>'{request,stop_requested}'='true';
    assert public.begin_persistent_ai_chat_request(uid,rid,model_id,k,fp,100,4096,1)->>'leader'='false';
    if k='chat' then
      receipt := public.finish_ai_chat_request(uid,rid,'{"reply":"partial"}',measured,null);
      assert receipt#>>'{request,reply}'='partial';
    else
      receipt := public.finish_ai_chat_request(uid,rid,null,measured||'{"checkpoint_source":"partial"}'::jsonb,'AI_CHAT_STOPPED');
      assert receipt#>>'{request,checkpoint_source}'='partial' and receipt#>>'{request,reply}' is null;
    end if;
    assert receipt#>>'{request,stop_requested}'='true';
    assert (receipt#>>'{request,billing,charged_credits}')::numeric=0.0123;
    assert public.finish_ai_chat_request(uid,rid,null,null,'AI_CHAT_STOPPED')=receipt;
    assert public.read_ai_chat_request(uid,rid)=receipt;
  end loop;
  rid := gen_random_uuid();
  assert public.begin_persistent_ai_chat_request(uid,rid,model_id,'chat',fp,100,4096,0.3)->>'leader'='true';
  receipt := public.finish_ai_chat_request(uid,rid,'{"reply":"ok"}',measured,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=0.3;
  reset role;
  assert (select balance=9.6385 and total_spent=0.3615 from public.credit_accounts where user_id=uid);
  assert (select count(*)=6 from public.credit_transactions where user_id=uid and type='spend'
    and (metadata->>'measured_credits')::numeric=0.3624);
end; $test$;
rollback;
