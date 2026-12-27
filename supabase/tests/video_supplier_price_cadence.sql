-- Local only. Stub the transport inside a rollback transaction, keeping the
-- actual parser, timestamps and freeze-on-failure logic in place.
begin;
set local plpgsql.check_asserts=on;

create temporary table price_probes (target text);
create temporary table price_replies (status integer, content text);
create function pg_temp.mock_price_get(url text)
returns table(status integer,content text) language plpgsql as $$
begin
  insert into pg_temp.price_probes values(url);
  if exists(select from pg_temp.price_replies r where r.status=-1) then
    raise exception 'mock connection failure';
  end if;
  return query select * from pg_temp.price_replies;
end;
$$;

do $$
declare
  definition text := pg_get_functiondef('private.refresh_supplier_price(text)'::regprocedure);
begin
  if cardinality(string_to_array(definition,'extensions.http_get(target)'))<>2 then
    raise exception 'Refuse to run without a mocked transport';
  end if;
  execute replace(definition,'extensions.http_get(target)','pg_temp.mock_price_get(target)');
end;
$$;

do $$
declare
  fresh constant timestamptz := now()-interval '72 hours'+interval '1 microsecond';
  due constant timestamptz := now()-interval '72 hours';
  good constant jsonb := '{"720P":0.1}';
  before_count integer;
  expected integer;
  role_name text;
begin
  assert (select count(*)=1 and bool_and(active and schedule='*/15 * * * *'
    and command='select private.refresh_supplier_prices();')
    from cron.job where jobname='posterflow-supplier-prices');
  foreach role_name in array array['anon','authenticated','service_role'] loop
    assert not has_function_privilege(role_name,'private.refresh_supplier_prices()','EXECUTE');
    assert not has_function_privilege(role_name,'private.refresh_supplier_price(text)','EXECUTE');
  end loop;

  -- The old five-minute BuyToken shortcut must not bypass the shared clock.
  update private.supplier_price_cards set checked_at=fresh;
  perform private.refresh_supplier_prices();
  assert not exists(select from pg_temp.price_probes);

  -- Due at exactly 72 hours, even if the latest attempt has no usable card.
  update private.supplier_price_cards set checked_at=due where model='buytoken';
  insert into pg_temp.price_replies values(200,'{"schema_version":"1.0","currency":"CNY","price_unit":"per_1m_tokens",
    "success":true,"models":[
      {"model":"gpt-6.3-astra","group":"codex-plus号池-稳定","billing":"token","priced":true,
       "price":{"input":1.6,"output":8,"cache_read":0.08,"cache_write_5m":2}},
      {"model":"gpt-6.2-sol","group":"codex-plus号池-稳定","billing":"token","priced":true,
       "price":{"input":0.4,"output":2,"cache_read":0.02,"cache_write_5m":0.5}},
      {"model":"claude-opus-5-6","group":"cc-ccmax-ultra","billing":"token","priced":true,
       "price":{"input":4,"output":20,"cache_read":0.2,"cache_write_5m":5,"cache_write_1h":8}},
      {"model":"deepseek-v4.1-flash","group":"deepseek-promotion","billing":"token","priced":true,
       "price":{"input":0.35,"output":1.4,"cache_read":0.007}}]}');
  perform private.refresh_supplier_prices();
  assert (select count(*)=1 and bool_and(target like 'https://api.buytoken.work/%claude-opus-5-6%') from pg_temp.price_probes);
  assert exists(select from private.supplier_price_cards where model='buytoken' and checked_at=now()
    and refreshed_at=now() and last_error is null and (prices#>>'{gpt-6.3-astra,input}')::numeric=24);
  perform private.refresh_supplier_prices();
  assert (select count(*)=1 from pg_temp.price_probes);

  -- More than 16 cards. New entries go first, using slot only to break ties.
  insert into private.supplier_price_cards(model,slot,tiers)
    values ('fixture-later',32001,'{720P}'),('fixture-first',32000,'{720P}');
  update private.supplier_price_cards set checked_at=due-interval '2 hours' where model='buytoken';
  update private.supplier_price_cards set checked_at=due,prices=good,refreshed_at=due where model='muse-video-2-ext';
  update pg_temp.price_replies set content='{"success":true,"data":{"model_name":"fixture-first",
    "billing_type":"per_second","resolution_paid_prices":{"720P":0.1}}}';
  perform private.refresh_supplier_prices();
  assert (select count(*)=2 from pg_temp.price_probes);
  assert exists(select from private.supplier_price_cards where model='fixture-first' and checked_at=now()
    and prices=good and refreshed_at=now() and last_error is null);
  assert exists(select from private.supplier_price_cards where model='fixture-later' and checked_at is null);
  assert exists(select from private.supplier_price_cards where model='buytoken' and checked_at<due);

  update pg_temp.price_replies set status=503,content='unavailable';
  perform private.refresh_supplier_prices();
  assert exists(select from private.supplier_price_cards where model='fixture-later' and checked_at=now()
    and prices is null and last_error='invalid_response');
  perform private.refresh_supplier_prices();
  assert exists(select from private.supplier_price_cards where model='buytoken' and checked_at=now()
    and (prices#>>'{gpt-6.3-astra,input}')::numeric=24 and last_error='invalid_response');
  assert exists(select from private.supplier_price_cards where model='muse-video-2-ext' and checked_at=due);
  update pg_temp.price_replies set status=-1;
  perform private.refresh_supplier_prices();
  assert exists(select from private.supplier_price_cards where model='muse-video-2-ext'
    and prices=good and refreshed_at=due and checked_at=now() and last_error='refresh_failed');
  select count(*) into before_count from pg_temp.price_probes;
  update pg_temp.price_replies set status=200,content='{}';
  perform private.refresh_supplier_prices();
  assert (select count(*)=before_count from pg_temp.price_probes);

  -- Simulate a full backlog. Every invocation attempts exactly one card.
  -- Invalid replies preserve all known rates and never trigger immediate retries.
  update private.supplier_price_cards set checked_at=due;
  select count(*) into expected from private.supplier_price_cards;
  assert expected>16;
  for i in 1..expected loop
    perform private.refresh_supplier_prices();
    assert (select count(*)=i from private.supplier_price_cards where checked_at=now());
    assert (select count(*)=before_count+i from pg_temp.price_probes);
  end loop;
  perform private.refresh_supplier_prices();
  assert (select count(*)=before_count+expected from pg_temp.price_probes);
  assert exists(select from private.supplier_price_cards where model='muse-video-2-ext'
    and prices=good and refreshed_at=due and last_error='invalid_card');
end;
$$;
rollback;
