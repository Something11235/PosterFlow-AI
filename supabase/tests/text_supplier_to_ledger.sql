-- Run only on a disposable database. The price card, clock and user roll back.
begin;
set local plpgsql.check_asserts=on;

create or replace function private.buytoken_peak(at_time timestamptz) returns boolean
language sql stable set search_path='' as $$
  select current_setting('test.price_band')='peak';
$$;
set local test.price_band='normal';

do $test$
declare
  uid uuid:=gen_random_uuid(); canvas uuid:=gen_random_uuid(); ppt uuid:=gen_random_uuid();
  chat uuid:=gen_random_uuid(); new_chat uuid:=gen_random_uuid();
  fp constant text:=repeat('a',64);
  flash constant text:='deepseek-v4.1-flash';
  astra constant text:='gpt-6.3-astra';
  card jsonb:='{"success":true,"schema_version":"1.0","currency":"CNY","price_unit":"per_1m_tokens",
    "peak_note":"09:00-12:00, 14:00-18:00","models":[
    {"model":"deepseek-v4.1-flash","group":"deepseek-promotion","priced":true,"billing":"token",
     "price":{"input":0.35,"output":1.4,"cache_read":0.007},"peak":{"factor":2,"input":0.70,"output":2.8}},
    {"model":"gpt-6.3-astra","group":"codex-plus号池-稳定","priced":true,"billing":"token",
     "price":{"input":1.6,"output":8,"cache_read":0.08,"cache_write_5m":2}},
    {"model":"gpt-6.2-sol","group":"codex-plus号池-稳定","priced":true,"billing":"token",
     "price":{"input":0.4,"output":2,"cache_read":0.02,"cache_write_5m":0.5}},
    {"model":"claude-opus-5-6","group":"cc-ccmax-ultra","priced":true,"billing":"token",
     "price":{"input":4,"output":20,"cache_read":0.2,"cache_write_5m":5,"cache_write_1h":8}}]}';
  attempts constant jsonb:='[{"model":"gpt-6.3-astra","outcome":"timeout"},
    {"model":"gpt-6.2-sol","outcome":"unavailable"},{"model":"claude-opus-5-6","outcome":"timeout"},
    {"model":"deepseek-v4.1-flash","outcome":"succeeded"}]';
  -- Same 401 ordinary inputs and 2 outputs. One more cache read crosses a credit tick at peak.
  below constant jsonb:='{"status":"confirmed","input_tokens":427,"cache_read_tokens":26,
    "cache_miss_tokens":401,"output_tokens":2,"total_tokens":429}';
  above constant jsonb:=below||'{"input_tokens":428,"cache_read_tokens":27,"total_tokens":430}'::jsonb;
  receipt jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','user_'||left(uid::text,10)));
  update public.credit_accounts set balance=10,total_spent=0,total_refunded=0 where user_id=uid;
  update private.supplier_price_cards set prices=private.read_text_prices(card) where model='buytoken';
  assert found and private.read_text_prices(card) is not null;

  set local role service_role;
  assert public.begin_ai_chat_request(uid,chat,flash,'chat',fp,1000,100)->>'leader'='true';
  assert public.begin_ppt_request(uid,ppt,flash,'chat',fp,1000,100)->>'leader'='true';
  assert public.begin_canvas_text_request(uid,canvas,astra,'prompt',fp,1000,100)->>'leader'='true';
  reset role;

  -- The supplier doubles input prices and the time band flips before delivery.
  card:=jsonb_set(jsonb_set(card,'{models,0,price,input}','0.70'),'{models,0,peak,input}','1.40');
  update private.supplier_price_cards set prices=private.read_text_prices(card) where model='buytoken';
  assert found and private.read_text_prices(card) is not null;
  set local test.price_band='peak';
  set local role service_role;
  assert public.begin_ai_chat_request(uid,new_chat,flash,'chat',fp,1000,100)->>'leader'='true';

  -- (401*0.35 + 2*1.4 + hits*0.007) * 15 * 2 / 1e6 = .00429996 or .00430017.
  receipt:=public.finish_ppt_request(uid,ppt,'{"reply":"ok"}',below,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0043, 'PPT must round once at peak';
  receipt:=public.finish_canvas_text_request(uid,canvas,'{"prompt":"ok"}',above,null,flash,attempts);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0044, 'fallback must use original peak price';
  assert receipt#>>'{request,model}'=flash;

  -- A late answer from the timed-out primary cannot replace or charge the delivered result.
  assert public.finish_canvas_text_request(uid,canvas,'{"prompt":"late"}',below,null,astra,
    '[{"model":"gpt-6.3-astra","outcome":"succeeded"}]')=receipt;
  assert public.begin_canvas_text_request(uid,canvas,astra,'prompt',fp,1000,100)->'request'=receipt->'request';
  receipt:=public.finish_ai_chat_request(uid,chat,'{"reply":"ok"}',above,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0022, 'existing chat must stay off-peak';
  receipt:=public.finish_ai_chat_request(uid,new_chat,'{"reply":"ok"}',above,null);
  assert (receipt#>>'{request,billing,charged_credits}')::numeric=.0086, 'new chat must see both changes';
  reset role;

  assert (select count(*)=1 and bool_and(metadata->>'model'=flash and metadata->'attempts'=attempts)
    from public.credit_transactions where user_id=uid and type='spend' and metadata->>'request_id'=canvas::text);
  assert (select total_spent=.0195 and balance=10-total_spent from public.credit_accounts where user_id=uid);
end;
$test$;
rollback;
