-- Exercise parsing, scope, ACL and freeze-on-error without HTTP or production accounts.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  mini jsonb := '{"success":true,"data":{"model_name":"seedance-2.0-mini","billing_type":"per_second",
    "resolution_prices":{"480P":90},"resolution_paid_prices":{"480P":0.0181512,"720P":0.0390344,
    "480P-input":0.011048,"720P-input":0.02376}}}';
  card jsonb := '{"schema_version":"1.0","currency":"CNY","price_unit":"per_1m_tokens","success":true,
    "peak_note":"工作日 09:00–12:00、14:00–18:00","models":[
      {"model":"gpt-6.3-astra","group":"other","billing":"token","priced":true,"price":{"input":432}},
      {"model":"gpt-6.3-astra","group":"codex-plus号池-稳定","billing":"token","priced":true,
       "price":{"input":1.6,"output":8,"cache_read":0.08,"cache_write_5m":2},"long_context":{"threshold_tokens":272000}},
      {"model":"gpt-6.2-sol","group":"codex-plus号池-稳定","billing":"token","priced":true,
       "price":{"input":0.4,"output":2,"cache_read":0.02,"cache_write_5m":0.5}},
      {"model":"deepseek-v4.1-flash","group":"deepseek-promotion","billing":"token","priced":true,
       "price":{"input":0.35,"output":1.4,"cache_read":0.007},"peak":{"factor":2,"input":0.7,"output":2.8}},
      {"model":"claude-opus-5-6","group":"cc-ccmax-ultra","billing":"token","priced":true,
       "price":{"input":4,"output":20,"cache_read":0.2,"cache_write_5m":5,"cache_write_1h":8}},
      {"model":"claude-opus-5-6","group":"other","billing":"token","priced":true,"price":{"input":432}}]}';
  rates jsonb;
begin
  assert not has_function_privilege('anon','public.get_supplier_prices()','execute');
  assert not has_function_privilege('authenticated','public.get_supplier_prices()','execute');
  assert not has_function_privilege('service_role','private.refresh_supplier_price(text)','execute');
  assert not has_table_privilege('authenticated','private.supplier_price_cards','select');
  assert has_function_privilege('service_role','public.get_supplier_prices()','execute');
  assert private.buytoken_peak('2026-12-18 09:00+08') and not private.buytoken_peak('2026-12-18 12:00+08');
  assert private.buytoken_peak('2026-12-18 14:00+08') and not private.buytoken_peak('2026-12-18 18:00+08');
  assert not private.buytoken_peak('2027-01-01 10:30+08') and private.buytoken_peak('2027-01-31 10:30+08');

  rates := private.read_video_prices('seedance-2.0-mini',mini);
  assert rates=mini#>'{data,resolution_paid_prices}';
  assert private.read_video_prices('seedance-2.0',mini) is null;
  assert private.read_video_prices('seedance-2.0-mini',mini#-'{data,resolution_paid_prices,480P-input}') is null;
  assert private.read_video_prices('seedance-2.0-mini',jsonb_set(mini,'{data,resolution_paid_prices,480P}','0')) is null;
  assert private.read_video_prices('seedance-2.0-mini',jsonb_set(mini,'{data,billing_type}','"token"')) is null;
  assert private.read_video_prices('seedance-2.0-mini',jsonb_set(mini,'{data,resolution_paid_prices,720P}','"1"')) is null;

  rates := private.read_text_prices(card);
  assert rates->'gpt-6.3-astra'='{"input":24,"output":120,"cache_read":1.2,"cache_write":30}'::jsonb;
  assert rates->'gpt-6.2-sol'='{"input":6,"output":30,"cache_read":0.3,"cache_write":7.5}'::jsonb;
  assert rates->'deepseek-v4.1-flash'='{"input":5.25,"output":21,"cache_read":0.105}'::jsonb;
  assert rates->'deepseek_peak'='{"input":10.5,"output":42,"cache_read":0.21}'::jsonb;
  assert rates->'claude-opus-5-6'='{"input":60,"output":300,"cache_read":3,"cache_write":75,"cache_write_1h":120}'::jsonb;
  assert private.read_text_prices(jsonb_set(card,'{models,4,group}','"other"')) is null;
  assert private.read_text_prices(jsonb_set(card,'{models,5,group}','"cc-ccmax-ultra"')) is null;
  assert private.read_text_prices(card#-'{models,4,price,cache_write_1h}') is null;
  assert private.read_text_prices(jsonb_set(card,'{models,4,price,cache_write_5m}','0')) is null;
  assert private.read_text_prices(card||'{"currency":"USD"}') is null;
  assert private.read_text_prices(jsonb_set(card,'{models,1,group}','"other"')) is null;
  assert private.read_text_prices(jsonb_set(card,'{models,3,peak,factor}','3')) is null;
  assert private.read_text_prices(card#-'{models,1,price,cache_write_5m}') is null;
  assert private.read_text_prices(jsonb_set(card,'{models,1,long_context,threshold_tokens}','200000')) is null;
  assert private.read_text_prices(jsonb_set(card,'{models,2,price,input}','-2')) is null;
  update private.supplier_price_cards set prices=rates where model='buytoken';
  assert private.live_text_rates('canvas')=private.live_text_rates('ppt');
  assert private.live_text_rates('ppt')->'deepseek-v4.1-flash'=rates->'deepseek_peak';
  assert private.live_text_rates('tavern')=private.live_text_rates('ai_chat');
end; $$;
rollback;
