-- Scratch database only. Exercise service-role RPCs with synthetic rows.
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
  other uuid := gen_random_uuid();
  ppt uuid := gen_random_uuid();
  draft uuid := gen_random_uuid();
  old uuid := gen_random_uuid();
  tavern uuid := gen_random_uuid();
  small uuid := gen_random_uuid();
  review uuid := gen_random_uuid();
  fp text := repeat('b',64);
  astra constant text := 'gpt-6.3-astra';
  sol constant text := 'gpt-6.2-sol';
  flash constant text := 'deepseek-v4.1-flash';
  measured jsonb := '{"status":"confirmed","input_tokens":266384,"output_tokens":393216,"total_tokens":659600}';
  full_context jsonb := '{"status":"confirmed","input_tokens":655360,"output_tokens":393216,"total_tokens":1048576}';
  ppt_cost numeric := ceil((266384::numeric*12+393216*48)/100)/10000;
  tavern_cost numeric := ceil((655360::numeric*12+393216*48)/100)/10000;
  large_text text := repeat('x',3145728);
  body jsonb := '{"reply":""}';
  receipt jsonb;
  listing jsonb;
  rpc text;
begin
  foreach rpc in array array[
    'private.begin_ppt_request(uuid,uuid,text,text,text,integer,integer)',
    'private.finish_ppt_request(uuid,uuid,jsonb,jsonb,text)',
    'private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric)',
    'private.get_tavern_requests(uuid,uuid)',
    'private.list_tavern_billing_reviews(uuid)',
    'private.finish_tavern_request(uuid,uuid,text,jsonb,text,text,uuid,text)',
    'private.tavern_list_view(public.tavern_requests)'
  ] loop
    assert not has_function_privilege('anon',rpc,'execute');
    assert not has_function_privilege('authenticated',rpc,'execute');
    assert has_function_privilege('service_role',rpc,'execute') =
      (rpc not like 'private.finish_tavern_request(%' and rpc not like 'private.tavern_list_view(%');
    assert (select prosecdef=(rpc not like 'private.tavern_list_view(%') and 'search_path=""'=any(proconfig)
            from pg_proc where oid=rpc::regprocedure);
  end loop;
  assert not has_table_privilege('service_role','private.ppt_requests','select');
  assert not has_table_privilege('service_role','public.tavern_requests','select');

  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','cap_'||left(uid::text,10))),
          (other,other::text||'@example.invalid',now(),jsonb_build_object('username','adm_'||left(other::text,10)));
  update public.profiles set role='admin' where id=other;
  update public.credit_accounts set balance=1000,total_spent=0,total_refunded=0 where user_id=uid;
  set local role service_role;
  assert public.begin_ppt_request(uid,other,astra,'chat',fp,250001,1)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,other,astra,'chat',fp,1,128001)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,other,sol,'chat',fp,1,128001)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,other,flash,'chat',fp,1,393217)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,draft,astra,'page',fp,250000,128000)->>'leader'='true';
  assert public.begin_ppt_request(uid,old,sol,'chat',fp,250000,128000)->>'leader'='true';
  assert public.begin_ppt_request(uid,ppt,flash,'chat',fp,250000,393216)->>'leader'='true';
  assert public.begin_ppt_request(uid,ppt,flash,'chat',fp,250000,393216)->>'leader'='false';
  assert public.begin_ppt_request(uid,other,flash,'chat',fp,1,1)->>'code'='PPT_PENDING_LIMIT';

  -- The four MiB limit includes JSON syntax. An invalid attempt leaves the hold intact.
  body := jsonb_build_object('reply',repeat('a',4194304-octet_length(body::text)));
  begin
    perform public.finish_ppt_request(uid,ppt,jsonb_build_object('reply',(body->>'reply')||'!'),measured,null);
    raise exception 'oversized PPT result accepted';
  exception when raise_exception then assert sqlerrm='invalid PPT result';
  end;
  receipt := public.finish_ppt_request(uid,ppt,body,measured,null,null);
  assert receipt#>>'{request,reply}'=body->>'reply';
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=ppt_cost;
  assert public.finish_ppt_request(uid,ppt,null,null,'PPT_RESULT_EXPIRED')=receipt;
  assert public.read_ppt_request(uid,ppt)=receipt;
  receipt := public.finish_ppt_request(uid,old,'{"reply":"ok"}',
    measured||'{"input_tokens":266385,"total_tokens":659601}',null);
  assert receipt#>>'{request,error_code}'='PPT_USAGE_UNCONFIRMED';
  assert public.finish_ppt_request(uid,draft,null,null,'PPT_RESULT_INVALID')#>>'{request,billing,status}'='refunded';

  assert public.begin_tavern_request_with_bounds(uid,other,fp,astra,'chat',1,128001,'x')->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,other,fp,sol,'chat',1,128001,'x')->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,other,fp,flash,'chat',1,63,'x')->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,other,fp,flash,'chat',1,393217,'x')->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,tavern,fp,flash,'chat',2000000,393216,'x')->>'leader'='true';
  assert public.begin_tavern_request_with_bounds(uid,tavern,fp,flash,'chat',2000000,393216,'x')->>'leader'='false';
  assert public.begin_tavern_request_with_bounds(uid,review,fp,flash,'summary',10,64,'x')->>'leader'='true';
  assert public.begin_tavern_request(uid,small,fp,flash,'assist',1)->>'leader'='true';
  assert public.begin_tavern_request_with_bounds(uid,other,fp,flash,'chat',1,64,'x')->>'code'='TAVERN_PENDING_LIMIT';
  assert public.apply_tavern_request(uid,tavern,'completed',full_context,large_text||'!')->>'code'='TAVERN_EVENT_INVALID';
  receipt := public.apply_tavern_request(uid,tavern,'completed',full_context,large_text);
  assert receipt#>>'{request,billing_status}'='settled';
  assert (receipt#>>'{request,charged_credits}')::numeric=tavern_cost;
  assert public.apply_tavern_request(uid,tavern,'rejected')=receipt;
  assert public.get_tavern_requests(uid,tavern)#>>'{requests,0,response_text}'=large_text;
  assert public.get_tavern_requests(other,tavern)->'requests'='[]'::jsonb;

  -- A fixed hold still works. Oversized usage goes to review, without a debit.
  receipt := public.apply_tavern_request(uid,small,'completed',
    '{"status":"confirmed","input_tokens":100,"output_tokens":100,"total_tokens":200}',repeat('s',32768));
  assert (receipt#>>'{request,charged_credits}')::numeric=0.006;
  receipt := public.apply_tavern_request(uid,review,'completed',
    full_context||'{"input_tokens":655361,"total_tokens":1048577}',repeat('潮',10923));
  assert receipt#>>'{request,billing_status}'='awaiting_review';
  assert receipt#>>'{request,error_code}'='TAVERN_USAGE_UNCONFIRMED';
  listing := public.get_tavern_requests(uid)->'requests';
  assert jsonb_array_length(listing)=3;
  assert (select count(*)=2 from jsonb_array_elements(listing) r where r->'response_text'='null'::jsonb);
  assert (select r->>'response_text'=repeat('s',32768) from jsonb_array_elements(listing) r where r->>'request_id'=small::text);
  assert public.list_tavern_billing_reviews(uid)->>'code'='ADMIN_REQUIRED';
  assert (select r->'response_text'='null'::jsonb from jsonb_array_elements(public.list_tavern_billing_reviews(other)->'requests') r
    where r->>'request_id'=review::text);
  assert public.get_tavern_requests(uid,review)#>>'{requests,0,response_text}'=repeat('潮',10923);

  reset role;
  assert (select total_spent=ppt_cost+tavern_cost+0.006 from public.credit_accounts where user_id=uid);
  assert (select count(*)=3 from public.credit_transactions where user_id=uid and type='spend');
  begin
    update public.tavern_requests set response_text=large_text||'!' where user_id=uid and request_id=tavern;
    raise exception 'oversized text passed CHECK constraint';
  exception when check_violation then null;
  end;
  update public.tavern_requests set response_expires_at=now()-interval '1 second' where user_id=uid and request_id=tavern;
  assert public.get_tavern_requests(uid,tavern)#>'{requests,0,response_text}'='null'::jsonb;
end;
$test$;
rollback;
