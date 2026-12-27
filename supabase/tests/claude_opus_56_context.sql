-- Scratch only. Exercise synthetic token counters via the real RPCs and roll back.
begin;
set local plpgsql.check_asserts=on;
update private.supplier_price_cards set prices=null where model='buytoken';
do $test$
declare
  uid uuid := gen_random_uuid(); rid uuid := gen_random_uuid();
  fp text := repeat('b',64); opus constant text := 'claude-opus-5-6';
  input_max constant integer := 1000000;
  output_max constant integer := 128000;
  total_max constant integer := 1144384;
  measured jsonb := jsonb_build_object('status','confirmed','input_tokens',total_max-output_max,
    'output_tokens',output_max,'total_tokens',total_max,'cache_read_tokens',4000,
    'cache_write_tokens',3000,'cache_write_1h_tokens',1000);
  overflow jsonb := measured||jsonb_build_object('input_tokens',total_max+1-output_max,'total_tokens',total_max+1);
  cost numeric := ceil(((total_max-output_max-7000)::numeric*60 + 4000*3 + 2000*75 + 1000*120 + output_max*300)/100)/10000;
  receipt jsonb; task text; other_model text;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','cap_'||left(uid::text,10)));
  update public.credit_accounts set balance=3000,total_spent=0,total_refunded=0 where user_id=uid;
  set local role service_role;
  assert public.begin_ai_chat_request(uid,rid,opus,'chat',fp,input_max+1,1)->>'code'='AI_CHAT_INPUT_INVALID';
  assert public.begin_ai_chat_request(uid,rid,opus,'chat',fp,1,output_max+1)->>'code'='AI_CHAT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,rid,opus,'chat',fp,input_max+1,1)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,rid,opus,'chat',fp,1,output_max+1)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,rid,fp,opus,'chat',1,output_max+1,'test')->>'code'='TAVERN_INPUT_INVALID';
  foreach other_model in array array['gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash'] loop
    assert public.begin_ai_chat_request(uid,rid,other_model,'chat',fp,250001,1)->>'code'='AI_CHAT_INPUT_INVALID';
    assert public.begin_ppt_request(uid,rid,other_model,'page',fp,250001,1)->>'code'='PPT_INPUT_INVALID';
  end loop;

  foreach task in array array['chat','blender','3d_free','game_free','3d_demo','game_demo'] loop
    rid := gen_random_uuid();
    if task='game_free' then
      receipt := public.begin_persistent_ai_chat_request(uid,rid,opus,task,fp,input_max,output_max,100);
      assert (receipt#>>'{meter,run_budget}')::numeric=100;
    else
      receipt := public.begin_ai_chat_request(uid,rid,opus,task,fp,input_max,output_max);
    end if;
    assert receipt->>'leader'='true';
    if task in ('chat','blender') then
      receipt := public.finish_ai_chat_request(uid,rid,'{"reply":"ok"}',measured,null);
    else
      receipt := public.finish_ai_chat_request(uid,rid,null,measured||'{"checkpoint_source":"partial"}','AI_CHAT_STOPPED');
      assert receipt#>>'{request,checkpoint_source}'='partial';
    end if;
    assert (receipt#>>'{request,billing,charged_credits}')::numeric=cost;
    assert public.read_ai_chat_request(uid,rid)=receipt;
    assert public.finish_ai_chat_request(uid,rid,null,null,'AI_CHAT_TIMEOUT')=receipt;
  end loop;
  rid := gen_random_uuid();
  assert public.begin_ppt_request(uid,rid,opus,'chat',fp,input_max,output_max)->>'leader'='true';
  receipt := public.finish_ppt_request(uid,rid,'{"reply":"ok"}',measured,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=cost;
  assert public.read_ppt_request(uid,rid)=receipt;
  reset role;
  assert (select balance=3000-7*cost and total_spent=7*cost from public.credit_accounts where user_id=uid);

  -- Strictly reject counter overflow without spending any additional credits.
  set local role service_role;
  rid := gen_random_uuid();
  assert public.begin_ai_chat_request(uid,rid,opus,'chat',fp,input_max,output_max)->>'leader'='true';
  receipt := public.finish_ai_chat_request(uid,rid,'{"reply":"ok"}',overflow,null);
  assert receipt#>>'{request,error_code}'='AI_CHAT_USAGE_UNCONFIRMED';
  assert public.begin_ppt_request(uid,rid,opus,'chat',fp,input_max,output_max)->>'leader'='true';
  receipt := public.finish_ppt_request(uid,rid,'{"reply":"ok"}',overflow,null);
  assert receipt#>>'{request,error_code}'='PPT_USAGE_UNCONFIRMED';
  reset role;
  assert (select balance=3000-7*cost and total_spent=7*cost from public.credit_accounts where user_id=uid);

  -- Tavern takes UTF-8 estimated bytes on entry, actual token usage on completion.
  set local role service_role;
  assert public.begin_tavern_request_with_bounds(uid,rid,fp,opus,'chat',3000000,output_max,'test')->>'leader'='true';
  receipt := public.apply_tavern_request(uid,rid,'completed',measured,'ok');
  assert (receipt#>>'{request,charged_credits}')::numeric=cost and receipt#>>'{request,billing_status}'='settled';
  rid := gen_random_uuid();
  assert public.begin_tavern_request_with_bounds(uid,rid,fp,opus,'summary',3000000,output_max,'test')->>'leader'='true';
  receipt := public.apply_tavern_request(uid,rid,'completed',overflow,'ok');
  assert receipt#>>'{request,billing_status}'='awaiting_review';
  reset role;
  assert (select total_spent=8*cost from public.credit_accounts where user_id=uid);
end;
$test$;
rollback;
