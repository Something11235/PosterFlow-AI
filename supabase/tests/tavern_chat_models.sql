-- Synthetic accounts and price cards only. No model requests or network I/O.
begin;
set local plpgsql.check_asserts=on;
update private.supplier_price_cards set prices=null where model='buytoken';

do $test$
declare
  uid uuid := gen_random_uuid(); admin_id uuid := gen_random_uuid();
  rid uuid; chat_id uuid; fp text := repeat('b',64);
  astra constant text := 'gpt-6.3-astra'; sol constant text := 'gpt-6.2-sol';
  flash constant text := 'deepseek-v4.1-flash';
  model_id text; task text; max_out integer; report jsonb; expected numeric;
  rates jsonb; chat jsonb; receipt jsonb; before_pause numeric;
  counts jsonb := '{"status":"confirmed","input_tokens":5001,"cache_miss_tokens":3001,
                    "output_tokens":2000,"reasoning_tokens":1000,"total_tokens":7001}';
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','user_'||left(uid::text,10))),
          (admin_id,admin_id::text||'@example.invalid',now(),jsonb_build_object('username','admin_'||left(admin_id::text,10)));
  update public.profiles set role='admin' where id=admin_id;
  update public.credit_accounts set balance=100,total_spent=0,total_refunded=0 where user_id=uid;
  assert not has_function_privilege('authenticated','private.live_text_rates(text)','execute');
  set local role service_role;
  rates := public.get_supplier_prices();
  assert rates->'tavern'->flash='{"input":6,"output":24,"cache_read":0.12}'::jsonb;
  assert rates->'tavern'->astra=rates->'ai_chat'->astra and rates->'tavern'->sol=rates->'ai_chat'->sol;
  rid := gen_random_uuid();
  receipt := public.begin_tavern_request_with_bounds(uid,rid,fp,flash,'chat',10000,1000,'test');
  assert receipt#>'{meter,rates}'=jsonb_build_object(flash,rates->'tavern'->flash);
  perform public.apply_tavern_request(uid,rid,'not_submitted');
  assert public.begin_tavern_request_with_bounds(uid,gen_random_uuid(),fp,null,'chat',100,64,'test')->>'code'
         ='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request(uid,gen_random_uuid(),fp,sol,'chat',1)->>'code'='TAVERN_INPUT_INVALID';

  -- Compare both ledgers with an active price card. Exercise inferred cache
  -- reads, separately priced writes, hidden reasoning and round-once.
  reset role;
  update private.supplier_price_cards set prices=(rates->'ai_chat')||
    jsonb_build_object('deepseek_peak',rates->'ai_chat'->flash) where model='buytoken';
  set local role service_role;
  rates := public.get_supplier_prices();
  assert rates->'tavern'=rates->'ai_chat';
  foreach model_id in array array[flash,astra,sol] loop
    max_out := case when model_id=flash then 393216 else 128000 end;
    report := case when model_id=flash then counts else counts||'{"cache_write_tokens":1000}' end;
    expected := case model_id when astra then .3205 when sol then .1603 else .1325 end;
    chat_id := gen_random_uuid();
    chat := public.begin_ai_chat_request(uid,chat_id,model_id,'chat',fp,10000,max_out);
    assert chat#>'{meter,rates}'=jsonb_build_object(model_id,rates->'tavern'->model_id);
    perform public.finish_ai_chat_request(uid,chat_id,'{"reply":"ok"}',report,null);
    assert (public.read_ai_chat_request(uid,chat_id)#>>'{request,billing,charged_credits}')::numeric=expected;
    foreach task in array array['chat','summary','assist'] loop
      rid := gen_random_uuid();
      receipt := public.begin_tavern_request_with_bounds(uid,rid,fp,model_id,task,10000,max_out,'test');
      assert receipt->>'leader'='true' and receipt#>>'{request,model}'=model_id;
      assert receipt#>'{meter,rates}'=chat#>'{meter,rates}' and (receipt#>>'{meter,held}')::numeric=.05;
      assert public.begin_tavern_request_with_bounds(uid,rid,fp,
        case when model_id=flash then sol else flash end,task,10000,128000,'test')->>'code'='TAVERN_REQUEST_CONFLICT';
      assert (public.extend_text_budget('tavern',uid,rid,.10001)->>'held')::numeric=.1001;
      receipt := public.apply_tavern_request(uid,rid,'completed',report,'ok');
      assert receipt#>>'{request,billing_status}'='settled' and (receipt#>>'{request,charged_credits}')::numeric=expected;
      assert public.apply_tavern_request(uid,rid,'rejected')=receipt;
    end loop;

    reset role;
    select balance into before_pause from public.credit_accounts where user_id=uid;
    insert into private.model_pauses(model,paused) values(model_id,true)
      on conflict(model) do update set paused=true;
    set local role service_role;
    assert public.begin_tavern_request_with_bounds(uid,rid,fp,model_id,'assist',10000,max_out,'test')->>'leader'='false';
    begin
      perform public.begin_tavern_request_with_bounds(uid,gen_random_uuid(),fp,model_id,'chat',1,64,'test');
      raise exception 'paused Tavern model accepted';
    exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED';
    end;
    reset role;
    assert (select balance=before_pause from public.credit_accounts where user_id=uid);
    update private.model_pauses set paused=false where model=model_id;
    set local role service_role;
  end loop;
  reset role;
  assert (select total_spent=4*(.3205+.1603+.1325) and balance=100-total_spent
            from public.credit_accounts where user_id=uid);
  assert (select count(*)=9 from public.credit_transactions
            where user_id=uid and type='spend' and metadata->>'media_type'='tavern');

  -- An administrator settles a missing-usage Sol reply after a rate change.
  -- Reject impossible cache splits and preserve the original response.
  update private.supplier_price_cards set prices=jsonb_set(prices,array[sol],
    '{"input":22.2,"output":98.8,"cache_read":0.64,"cache_write":17.77}'::jsonb) where model='buytoken';
  rid := gen_random_uuid();
  report := '{"status":"confirmed","input_tokens":1001,"cache_read_tokens":400,"cache_miss_tokens":601,
              "cache_write_tokens":200,"output_tokens":100,"total_tokens":1101}';
  set local role service_role;
  receipt := public.begin_tavern_request_with_bounds(uid,rid,fp,sol,'chat',3000,2000,'test');
  assert (receipt#>>'{meter,rates,gpt-6.2-sol,cache_write}')::numeric=17.77;
  assert public.apply_tavern_request(uid,rid,'completed',null,'retained')#>>'{request,billing_status}'='awaiting_review';
  reset role;
  update private.supplier_price_cards set prices=null where model='buytoken';
  set local role service_role;
  assert public.resolve_tavern_request(uid,uid,rid,'settle',report,'review test')->>'code'='ADMIN_REQUIRED';
  assert public.resolve_tavern_request(admin_id,uid,rid,'settle',report||'{"cache_write_tokens":602}',
    'review test')->>'code'='TAVERN_USAGE_UNSETTLEABLE';
  receipt := public.resolve_tavern_request(admin_id,uid,rid,'settle',report,'review test');
  assert receipt#>>'{request,charged_credits}'='0.0226' and receipt#>>'{request,response_text}'='retained';
  assert public.resolve_tavern_request(admin_id,uid,rid,'refund',null,'review test')=receipt;
  reset role;
end;
$test$;
rollback;
