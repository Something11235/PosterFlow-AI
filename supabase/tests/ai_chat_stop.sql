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
  rid uuid := gen_random_uuid();
  no_text uuid := gen_random_uuid();
  no_usage uuid := gen_random_uuid();
  late uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  fp text := repeat('b',64);
  model_id text := 'gpt-6.3-astra';
  measured jsonb := '{"status":"confirmed","input_tokens":100,"output_tokens":30,"total_tokens":130}';
  cost numeric := 0.006;
  receipt jsonb;
  state jsonb;
  rpc text;
  namespace text;
  k text;
begin
  foreach rpc in array array['begin_stoppable_ai_chat_request(uuid,uuid,text,text,text,integer,integer)',
                              'stop_ai_chat_request(uuid,uuid,boolean)'] loop
    foreach namespace in array array['public.','private.'] loop
      assert not has_function_privilege('anon',namespace||rpc,'execute');
      assert not has_function_privilege('authenticated',namespace||rpc,'execute');
      assert has_function_privilege('service_role',namespace||rpc,'execute');
      assert (select prosecdef=(namespace='private.') and 'search_path=""'=any(proconfig)
              from pg_proc where oid=(namespace||rpc)::regprocedure);
    end loop;
  end loop;
  assert not has_table_privilege('service_role','private.ai_chat_requests','update');
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','stop_'||left(uid::text,10)));
  update public.credit_accounts set balance=10,total_spent=0,total_refunded=0 where user_id=uid;
  set local role service_role;
  foreach k in array array['3d_free','game_free','3d_demo','game_demo','chat'] loop
    other := gen_random_uuid();
    if k<>'chat' then
      assert public.begin_stoppable_ai_chat_request(uid,other,model_id,k,fp,100,4096)->>'code'='AI_CHAT_INPUT_INVALID';
    end if;
    assert public.begin_ai_chat_request(uid,other,model_id,k,fp,100,4096)->>'leader'='true';
    assert public.stop_ai_chat_request(uid,other,true)->>'code'='AI_CHAT_NOT_FOUND';
    assert public.stop_ai_chat_request(uid,other,false)->>'code'='AI_CHAT_NOT_FOUND';
    perform public.finish_ai_chat_request(uid,other,null,null,'AI_CHAT_TIMEOUT');
  end loop;

  -- A signal alone must never settle or reset an active request.
  assert public.begin_stoppable_ai_chat_request(uid,rid,model_id,'chat',fp,100,4096)->>'leader'='true';
  assert public.stop_ai_chat_request(other,rid,true)->>'code'='AI_CHAT_NOT_FOUND';
  assert public.stop_ai_chat_request(uid,rid,false)#>>'{request,stop_requested}'='false';
  state := public.stop_ai_chat_request(uid,rid,true);
  assert state->'request'=jsonb_build_object('status','processing','stop_requested',true,'request_id',rid);
  assert public.begin_stoppable_ai_chat_request(uid,rid,model_id,'chat',fp,100,4096)->>'leader'='false';
  assert public.stop_ai_chat_request(uid,rid,true)=state;
  assert public.stop_ai_chat_request(uid,rid,false)=state;
  assert public.read_ai_chat_request(uid,rid)#>>'{request,billing,status}'='held';

  -- A real final counter won the race. Keep its invoice once and suppress continuation.
  receipt := public.finish_ai_chat_request(uid,rid,'{"reply":"partial","continuation_reason":"length"}',measured,null);
  assert receipt#>>'{request,reply}'='partial' and receipt#>>'{request,stop_requested}'='true';
  assert not (receipt->'request' ? 'continuation_reason');
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=cost;
  assert public.finish_ai_chat_request(uid,rid,null,null,'AI_CHAT_STOPPED')=receipt;
  assert public.read_ai_chat_request(uid,rid)=receipt;
  assert public.stop_ai_chat_request(uid,rid,true)->'request'=jsonb_build_object(
    'status','succeeded','stop_requested',true,'request_id',rid);

  -- No counter or nothing deliverable means no charge.
  assert public.begin_stoppable_ai_chat_request(uid,no_usage,model_id,'blender',fp,100,4096)->>'leader'='true';
  assert public.stop_ai_chat_request(uid,no_usage,true)#>>'{request,stop_requested}'='true';
  receipt := public.finish_ai_chat_request(uid,no_usage,'{"reply":"partial"}',null,null);
  assert receipt#>>'{request,error_code}'='AI_CHAT_USAGE_UNCONFIRMED';
  assert receipt#>>'{request,reply}'='partial' and receipt#>>'{request,billing,status}'='refunded';
  assert public.begin_stoppable_ai_chat_request(uid,no_text,model_id,'chat',fp,100,4096)->>'leader'='true';
  perform public.stop_ai_chat_request(uid,no_text,true);
  receipt := public.finish_ai_chat_request(uid,no_text,null,measured,'AI_CHAT_STOPPED');
  assert receipt#>>'{request,error_code}'='AI_CHAT_STOPPED' and receipt#>>'{request,billing,status}'='refunded';

  -- A signal arriving after an ordinary finish must not modify the record.
  assert public.begin_stoppable_ai_chat_request(uid,late,model_id,'chat',fp,100,4096)->>'leader'='true';
  receipt := public.finish_ai_chat_request(uid,late,'{"reply":"complete"}',measured,null);
  assert public.stop_ai_chat_request(uid,late,true)#>>'{request,stop_requested}'='false';
  assert public.read_ai_chat_request(uid,late)=receipt;
  reset role;
  assert not exists(select 1 from private.model_health_events where user_id=uid and request_id=no_text);
  assert (select count(*)=2 from public.credit_transactions where user_id=uid and type='spend');
  assert (select balance=10-cost*2 and total_spent=cost*2 from public.credit_accounts where user_id=uid);
end;
$test$;
rollback;
