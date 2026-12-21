-- Scratch database only. Exercise the real service-role RPCs and rollback all fixtures.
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
  chat uuid := gen_random_uuid();
  game uuid := gen_random_uuid();
  scene uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  fp text := repeat('a',64);
  model_id text := 'gpt-6.3-astra';
  max_output constant integer := 393216;
  max_usage constant integer := 659600;
  measured jsonb := jsonb_build_object('status','confirmed','input_tokens',250000,
    'output_tokens',max_output,'total_tokens',250000+max_output);
  cost numeric := ceil((250000::numeric*24+max_output*120)/100)/10000;
  full_cost numeric := ceil(((max_usage-max_output)::numeric*24+max_output*120)/100)/10000;
  receipt jsonb;
  body jsonb;
  draft text := repeat('潮',357717)||'!';
  rpc text;
  namespace text;
begin
  foreach rpc in array array['begin_ai_chat_request(uuid,uuid,text,text,text,integer,integer)',
                              'extend_text_budget(text,uuid,uuid,numeric,text)',
                              'finish_ai_chat_request(uuid,uuid,jsonb,jsonb,text)'] loop
    foreach namespace in array array['public.','private.'] loop
      assert not has_function_privilege('anon',namespace||rpc,'execute');
      assert not has_function_privilege('authenticated',namespace||rpc,'execute');
      assert has_function_privilege('service_role',namespace||rpc,'execute');
      assert (select prosecdef=(namespace='private.') and 'search_path=""'=any(proconfig)
              from pg_proc where oid=(namespace||rpc)::regprocedure);
    end loop;
  end loop;
  assert not has_table_privilege('service_role','private.ai_chat_requests','select');
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','cap_'||left(uid::text,10)));
  update public.credit_accounts set balance=1000,total_spent=0,total_refunded=0 where user_id=uid;
  set local role service_role;
  assert public.begin_ai_chat_request(uid,other,model_id,'chat',fp,250001,1)->>'code'='AI_CHAT_INPUT_INVALID';
  assert public.begin_ai_chat_request(uid,other,model_id,'chat',fp,1000,max_output+1)->>'code'='AI_CHAT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,other,model_id,'chat',fp,1000,128001)->>'code'='PPT_INPUT_INVALID';

  -- An older request, a new long response and another pending studio job coexist.
  assert public.begin_ai_chat_request(uid,game,model_id,'game_free',fp,100,16000)->>'leader'='true';
  assert public.begin_ai_chat_request(uid,chat,model_id,'chat',fp,250000,max_output)->>'leader'='true';
  assert public.begin_ai_chat_request(uid,scene,model_id,'3d_free',fp,250000,max_output)->>'leader'='true';
  assert public.begin_ai_chat_request(uid,chat,model_id,'chat',fp,250000,max_output)->>'leader'='false';
  assert public.begin_ai_chat_request(uid,other,model_id,'blender',fp,50,4096)->>'code'='AI_CHAT_PENDING_LIMIT';

  -- The byte guard covers the entire reply envelope, including continuation metadata.
  body := jsonb_build_object('reply','','continuation_reason','length');
  body := body || jsonb_build_object('reply',repeat('x',4194304-octet_length(body::text)));
  begin
    perform public.finish_ai_chat_request(uid,chat,body||jsonb_build_object('reply',(body->>'reply')||'!'),measured,null);
    raise exception 'oversize reply accepted';
  exception when raise_exception then assert sqlerrm='invalid reply';
  end;
  receipt := public.finish_ai_chat_request(uid,chat,body,measured,null);
  assert receipt#>>'{request,continuation_reason}'='length';
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=cost;
  assert public.finish_ai_chat_request(uid,chat,null,null,'AI_CHAT_TIMEOUT')=receipt;
  assert public.read_ai_chat_request(uid,chat)=receipt;
  assert public.read_ai_chat_request(other,chat)->>'code'='AI_CHAT_NOT_FOUND';

  -- Oversize and non-prefix checkpoints cannot displace a valid saved draft.
  assert octet_length(draft)=1073152;
  begin
    perform public.extend_text_budget('ai_chat',uid,game,1,draft||'!');
    raise exception 'oversize checkpoint accepted';
  exception when raise_exception then assert sqlerrm='invalid budget target';
  end;
  perform public.extend_text_budget('ai_chat',uid,game,1,draft);
  perform public.extend_text_budget('ai_chat',uid,game,1,'different');
  receipt := public.finish_ai_chat_request(uid,game,null,jsonb_build_object('checkpoint_source',draft||'!'),'AI_CHAT_TIMEOUT');
  assert receipt#>>'{request,checkpoint_source}'=draft;
  assert receipt#>>'{request,billing,status}'='refunded';
  measured := measured || jsonb_build_object('input_tokens',max_usage-max_output,'total_tokens',max_usage);
  receipt := public.finish_ai_chat_request(uid,scene,null,measured||jsonb_build_object('checkpoint_source',draft),'AI_CHAT_OUTPUT_LIMIT');
  assert receipt#>>'{request,checkpoint_source}'=draft;
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=full_cost;
  assert public.read_ai_chat_request(uid,scene)=receipt;
  assert not (receipt#>'{request,billing,usage}' ? 'checkpoint_source');

  assert public.begin_ai_chat_request(uid,other,model_id,'blender',fp,100,4096)->>'leader'='true';
  measured := measured || jsonb_build_object('input_tokens',max_usage+1-max_output,'total_tokens',max_usage+1);
  receipt := public.finish_ai_chat_request(uid,other,'{"reply":"recovered"}',measured,null);
  assert receipt#>>'{request,error_code}'='AI_CHAT_USAGE_UNCONFIRMED';
  reset role;
  assert (select balance=1000-cost-full_cost and total_spent=cost+full_cost from public.credit_accounts where user_id=uid);
  assert (select count(*)=2 from public.credit_transactions where user_id=uid and type='spend');
  assert not exists(select 1 from public.credit_transactions where user_id=uid and metadata::text like '%潮%');
end;
$test$;
rollback;
