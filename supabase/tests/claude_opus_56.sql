-- In-memory/scratch database only. No real keys, supplier calls or balances.
begin;
set local plpgsql.check_asserts=on;
update private.supplier_price_cards set prices=null where model='buytoken';

do $test$
declare
  uid uuid := gen_random_uuid(); admin_id uuid := gen_random_uuid();
  chat_id uuid := gen_random_uuid(); ppt_id uuid := gen_random_uuid(); canvas_id uuid := gen_random_uuid();
  tavern_id uuid := gen_random_uuid(); review_id uuid := gen_random_uuid(); rid uuid;
  opus constant text := 'claude-opus-5-6'; astra constant text := 'gpt-6.3-astra';
  flash constant text := 'deepseek-v4.1-flash'; fp text := repeat('b',64);
  rate constant jsonb := '{"input":60,"output":300,"cache_read":3,"cache_write":75,"cache_write_1h":120}';
  usage_report constant jsonb := '{"status":"confirmed","input_tokens":1001,"output_tokens":100,"total_tokens":1101,
    "cache_read_tokens":400,"cache_miss_tokens":601,"cache_write_tokens":200,"cache_write_1h_tokens":50,"reasoning_tokens":99}';
  first_two constant jsonb := '[{"model":"gpt-6.3-astra","outcome":"timeout"},{"model":"gpt-6.2-sol","outcome":"unavailable"}]';
  opus_ok constant jsonb := first_two || '[{"model":"claude-opus-5-6","outcome":"succeeded"}]'::jsonb;
  flash_ok constant jsonb := '[{"model":"deepseek-v4.1-flash","outcome":"succeeded"}]';
  fallback jsonb; prices jsonb; card jsonb; receipt jsonb; scope text; task text; before_pause numeric; version text;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','user_'||left(uid::text,10))),
          (admin_id,admin_id::text||'@example.invalid',now(),jsonb_build_object('username','admin_'||left(admin_id::text,10)));
  update public.profiles set role='admin' where id=admin_id;
  update public.credit_accounts set balance=10,total_spent=0,total_refunded=0 where user_id=uid;

  -- Confirm cold-start and rolling-release behavior before the next price poll.
  foreach scope in array array['anon','authenticated','service_role'] loop
    assert not has_function_privilege(scope,'private.text_cache_write_cost(jsonb,numeric,numeric)','execute');
  end loop;
  assert private.tavern_usage(usage_report)=usage_report;
  assert private.tavern_usage(usage_report||'{"cache_write_1h_tokens":201}')->>'status'='invalid';
  assert private.tavern_usage(usage_report||'{"cache_write_1h_tokens":0.1}')->>'status'='invalid';
  assert private.tavern_usage(usage_report||'{"cache_write_1h_tokens":"50"}')->>'status'='invalid';
  assert private.tavern_usage(usage_report-'cache_write_tokens')->>'status'='invalid';
  assert private.text_cache_write_cost(usage_report,75,null) is null;
  assert (select held=.15 from private.text_price_hold('ai_chat',opus,1000,100));
  prices := public.get_supplier_prices();
  foreach scope in array array['ai_chat','tavern','ppt','canvas'] loop
    assert prices->scope->opus=rate;
  end loop;
  card := ((prices->'tavern')-opus)||jsonb_build_object('deepseek_peak',prices->'ppt'->flash);
  update private.supplier_price_cards set prices=card where model='buytoken';
  set local role service_role;
  assert public.begin_ai_chat_request(uid,chat_id,opus,'chat',fp,250000,128001)->>'code'='AI_CHAT_INPUT_INVALID';
  assert public.begin_ppt_request(uid,ppt_id,opus,'chat',fp,1000,128001)->>'code'='PPT_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,tavern_id,fp,opus,'chat',1000,128001,'test')->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request(uid,tavern_id,fp,opus,'chat',1)->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_canvas_text_request(uid,canvas_id,opus,'prompt',fp,1000,1000)->>'code'='CANVAS_AI_INPUT_INVALID';
  receipt := public.begin_ai_chat_request(uid,chat_id,opus,'chat',fp,250000,128000);
  assert receipt#>'{meter,rates}'=jsonb_build_object(opus,rate);
  receipt := public.begin_ppt_request(uid,ppt_id,opus,'chat',fp,250000,128000);
  assert receipt#>'{meter,rates}'=jsonb_build_object(opus,rate);
  receipt := public.begin_canvas_text_request(uid,canvas_id,astra,'prompt',fp,2000,1000);
  assert receipt#>'{meter,rates}'=prices->'canvas';
  receipt := public.begin_tavern_request_with_bounds(uid,tavern_id,fp,opus,'chat',10000,128000,'test');
  assert receipt#>'{meter,rates}'=jsonb_build_object(opus,rate);
  receipt := public.begin_tavern_request_with_bounds(uid,review_id,fp,opus,'assist',10000,128000,'test');
  assert receipt#>'{meter,rates}'=jsonb_build_object(opus,rate);
  perform public.extend_text_budget('tavern',uid,review_id,.1);
  assert public.apply_tavern_request(uid,review_id,'completed',null,'retained')#>>'{request,billing_status}'='awaiting_review';
  reset role;

  -- An in-flight request must never pick up the next synchronization's rates.
  update private.supplier_price_cards set prices=card||jsonb_build_object(opus,
    '{"input":13,"output":123,"cache_read":2,"cache_write":15,"cache_write_1h":152}'::jsonb) where model='buytoken';
  set local role service_role;
  assert public.get_supplier_prices()#>>'{ai_chat,claude-opus-5-6,cache_write_1h}'='152';
  -- 401 ordinary + 400 reads + 150 five-minute writes + 50 one-hour writes
  -- + 100 output = .07251 credits, rounded up just once to .0726.
  receipt := public.finish_ai_chat_request(uid,chat_id,'{"reply":"ok"}',usage_report,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0726;
  receipt := public.finish_ppt_request(uid,ppt_id,'{"reply":"ok"}',usage_report,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0726;
  receipt := public.finish_canvas_text_request(uid,canvas_id,'{"prompt":"ok"}',usage_report,null,opus,opus_ok);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0726;
  assert public.finish_canvas_text_request(uid,canvas_id,null,null,'CANVAS_AI_PROVIDER_FAILED',null,'[]')=receipt;
  receipt := public.apply_tavern_request(uid,tavern_id,'completed',usage_report,'ok');
  assert (receipt#>>'{request,charged_credits}')::numeric=.0726;
  assert public.resolve_tavern_request(admin_id,uid,review_id,'settle',
    usage_report||'{"cache_write_1h_tokens":201}','review test')->>'code'='TAVERN_USAGE_UNSETTLEABLE';
  receipt := public.resolve_tavern_request(admin_id,uid,review_id,'settle',usage_report,'review test');
  assert (receipt#>>'{request,charged_credits}')::numeric=.0726;
  reset role;
  assert (select total_spent=5*.0726 and balance=10-total_spent from public.credit_accounts where user_id=uid);
  assert (select count(*)=1 from public.credit_transactions where user_id=uid and type='spend'
    and metadata->>'media_type'='canvas' and metadata->>'model'=opus);

  update private.supplier_price_cards set prices=card where model='buytoken';
  set local role service_role;
  foreach task in array array['chat','blender','game_free','game_demo','3d_free','3d_demo'] loop
    rid := gen_random_uuid();
    receipt := public.begin_persistent_ai_chat_request(uid,rid,opus,task,fp,10000,128000,.5);
    assert receipt#>'{meter,rates}'=jsonb_build_object(opus,rate);
    if task in ('chat','blender') then
      receipt := public.finish_ai_chat_request(uid,rid,'{"reply":"ok"}',usage_report-'cache_write_1h_tokens',null);
      assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0703;
    else
      receipt := public.finish_ai_chat_request(uid,rid,null,usage_report||'{"checkpoint_source":"partial"}','AI_CHAT_STOPPED');
      assert receipt#>>'{request,checkpoint_source}'='partial';
      assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0726;
    end if;
  end loop;

  -- Old snapshots must accept the old chain, new snapshots must support
  -- both old and new workers. Only a successful final attempt is billed.
  foreach version in array array['old_snapshot','old_worker','new_worker'] loop
    rid := gen_random_uuid();
    perform public.begin_canvas_text_request(uid,rid,astra,'prompt',fp,2000,1000);
    if version='old_snapshot' then
      reset role;
      update private.canvas_text_requests set model_rates=model_rates-opus where user_id=uid and request_id=rid;
      set local role service_role;
      begin
        perform public.finish_canvas_text_request(uid,rid,'{"prompt":"ok"}',usage_report,null,opus,opus_ok);
        raise exception 'Opus accepted without a price snapshot';
      exception when raise_exception then assert sqlerrm='invalid canvas attempts'; end;
    end if;
    fallback := case when version<>'new_worker' then first_two||flash_ok
      else first_two||'[{"model":"claude-opus-5-6","outcome":"unavailable"}]'::jsonb||flash_ok end;
    receipt := public.finish_canvas_text_request(uid,rid,'{"prompt":"ok"}',
      '{"status":"confirmed","input_tokens":1000,"output_tokens":100,"total_tokens":1100}',null,flash,fallback);
    assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0168;
  end loop;
  reset role;
  select balance into before_pause from public.credit_accounts where user_id=uid;
  insert into private.model_pauses(model,paused) values(opus,true)
    on conflict(model) do update set paused=true;
  set local role service_role;
  foreach scope in array array['ai_chat','ppt','tavern'] loop
    begin
      if scope='ai_chat' then
        perform public.begin_ai_chat_request(uid,gen_random_uuid(),opus,'chat',fp,1000,1000);
      elsif scope='ppt' then
        perform public.begin_ppt_request(uid,gen_random_uuid(),opus,'page',fp,1000,1000);
      else
        perform public.begin_tavern_request_with_bounds(uid,gen_random_uuid(),fp,opus,'summary',1000,1000,'test');
      end if;
      raise exception 'paused Opus accepted in %',scope;
    exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  end loop;
  reset role;
  assert (select balance=before_pause and balance=10-total_spent from public.credit_accounts where user_id=uid);
end;
$test$;
rollback;
