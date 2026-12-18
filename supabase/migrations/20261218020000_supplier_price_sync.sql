-- Quotes only use complete public rate cards. No API keys, task data or customer
-- identifiers are sent to either supplier. Reservations never perform network I/O.
set local lock_timeout = '5s';

create table private.supplier_price_cards (
  model text primary key,
  slot smallint not null unique,
  tiers text[] not null,
  prices jsonb,
  refreshed_at timestamptz,
  checked_at timestamptz,
  last_error text
);
alter table private.supplier_price_cards enable row level security;
revoke all on private.supplier_price_cards from public,anon,authenticated,service_role;
insert into private.supplier_price_cards(model,slot,tiers) values
  ('buytoken',-1,'{}'),
  ('seedance-2.0-mini',0,'{480P,720P,480P-input,720P-input}'),
  ('seedance-2.0',1,'{480P,720P,1080P,4K,480P-input,720P-input,1080P-input,4K-input}'),
  ('seedance-2.0-fast',2,'{480P,720P,480P-input,720P-input}'),
  ('seedance-2.5',3,'{480P,720P,1080P,4K,480P-input,720P-input,1080P-input,4K-input}'),
  ('seedance-2-5-flash',4,'{480P,720P,480P-input,720P-input}'),
  ('kling-v4.5-preview',5,'{480P,1080P}'),
  ('happywan',6,'{480P,720P,1080P}'),
  ('happywan-prime',7,'{480P,720P,1080P,480P-input,720P-input,1080P-input}'),
  ('wan3.0-video',8,'{480P,720P,1080P}'),
  ('gemini-omni-1.1-flash',9,'{360P,720P,1080P,4K}'),
  ('MiniMax-H3',10,'{768P,2K,768P-input,2K-input,image}'),
  ('MiniMax-H3-Max',11,'{480P,768P,1080P,480P-input,768P-input,1080P-input,image}'),
  ('flux-3-video',12,'{DRAFT,HD,FHD,V2V-DRAFT,V2V-HD,V2V-FHD}');

create function private.video_price_usd(p_model text,p_tier text,p_fallback numeric)
returns numeric language sql stable security definer set search_path='' as $$
  select coalesce((select (prices->>p_tier)::numeric from private.supplier_price_cards where model=p_model),p_fallback);
$$;

create function private.read_video_prices(p_model text, p_payload jsonb)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  data jsonb := p_payload->'data';
  key text;
  tiers text[];
  result jsonb := '{}';
  amount jsonb;
  mini_max boolean := p_model in ('MiniMax-H3','MiniMax-H3-Max');
begin
  select c.tiers into strict tiers from private.supplier_price_cards c where c.model=p_model and c.slot>=0;
  if p_payload->'success' is distinct from 'true'::jsonb
     or data->>'model_name' is distinct from p_model
     or data->>'billing_type' is distinct from 'per_second'
     or jsonb_typeof(data->'resolution_paid_prices') is distinct from 'object' then return null; end if;
  if mini_max and (data->>'input_image_free_count' is distinct from
    (case p_model when 'MiniMax-H3' then '5' else '2' end)
    or coalesce(data->>'video_ref_billing_type','per_second') <> 'per_second'
    or coalesce(data->>'video_ref_billing_mode','additive_duration') <> 'additive_duration')
  then return null; end if;
  foreach key in array tiers loop
    amount := case
      when key='image' then data->'input_image_paid_price'
      when mini_max and right(key,6)='-input' then data->'video_ref_paid_prices'->left(key,-6)
      else data->'resolution_paid_prices'->key end;
    if jsonb_typeof(amount) is distinct from 'number' or amount::numeric<=0 or amount::numeric>100
       or trunc(amount::numeric,8)<>amount::numeric then return null; end if;
    result := result || jsonb_build_object(key,amount);
  end loop;
  return result;
end; $$;

-- Prices in BuyToken's "price" already include the group multiplier. All amounts
-- here are per million tokens. The settlement functions round only the final sum.
create function private.read_text_prices(p_payload jsonb)
returns jsonb language plpgsql immutable set search_path='' as $$
declare
  model_id text; entry jsonb; base jsonb; amount numeric; factor numeric;
  prices jsonb := '{}'; item jsonb; tier text; price_key text;
  gpt_group constant text := 'codex-plus号池-稳定';
begin
  if p_payload->'success' is distinct from 'true'::jsonb or p_payload->>'schema_version' is distinct from '1.0'
     or p_payload->>'currency' is distinct from 'CNY' or p_payload->>'price_unit' is distinct from 'per_1m_tokens'
     or jsonb_typeof(p_payload->'models') is distinct from 'array' then return null; end if;
  foreach model_id in array array['gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash'] loop
    select x into strict entry from jsonb_array_elements(p_payload->'models') x
      where x->>'model'=model_id and x->>'group'=case when model_id='deepseek-v4.1-flash'
        then 'deepseek-promotion' else gpt_group end;
    if entry->>'billing' is distinct from 'token' or entry->'priced' is distinct from 'true'::jsonb
       or (entry->'long_context' is not null and coalesce((entry#>>'{long_context,threshold_tokens}')::numeric,0)<250000)
       then return null; end if;
    base := entry->'price';
    item := '{}';
    foreach tier in array array['input','output','cache_read','cache_write'] loop
      price_key := case tier when 'cache_write' then 'cache_write_5m' else tier end;
      if tier='cache_write' and model_id='deepseek-v4.1-flash' then
        if coalesce(base->>price_key,'0')<>'0' then return null; end if;
        continue;
      end if;
      if jsonb_typeof(base->price_key) is distinct from 'number' then return null; end if;
      amount := (base->>price_key)::numeric;
      if amount<=0 or amount>1000 or trunc(amount,8)<>amount then return null; end if;
      item := item || jsonb_build_object(tier,amount*15);
    end loop;
    prices := prices || jsonb_build_object(model_id,item);
    if model_id='deepseek-v4.1-flash' then
      factor := 1;
      if entry->>'peak' is not null then
        if jsonb_typeof(entry#>'{peak,factor}') is distinct from 'number'
          or coalesce(p_payload->>'peak_note','') !~ '09:00[–-]12:00.*14:00[–-]18:00' then return null; end if;
        factor := (entry#>>'{peak,factor}')::numeric;
        if factor<1 or factor>10
           or (entry#>>'{peak,input}')::numeric is distinct from (base->>'input')::numeric*factor
           or (entry#>>'{peak,output}')::numeric is distinct from (base->>'output')::numeric*factor then return null; end if;
      end if;
      prices := prices || jsonb_build_object('deepseek_peak',
        (select jsonb_object_agg(key,value::numeric*factor) from jsonb_each(item)));
    elsif entry->>'peak' is not null then return null;
    end if;
  end loop;
  return prices;
exception when no_data_found or too_many_rows or data_exception then return null;
end; $$;

-- BuyToken's current Beijing workday windows. Dates from the State Council
-- holiday notices (2026 and 2027), including weekend make-up days.
create function private.buytoken_peak(at_time timestamptz)
returns boolean language sql stable set search_path='' as $$
  with local_time as (select at_time at time zone 'Asia/Shanghai' as t)
  select (t::time>=time '09:00' and t::time<time '12:00' or t::time>=time '14:00' and t::time<time '18:00')
    and (t::date in ('2026-01-04','2026-02-14','2026-02-28','2026-05-09','2026-09-20','2026-10-10',
                    '2027-01-31','2027-02-14','2027-05-08','2027-09-26','2027-10-09')
      or (extract(isodow from t)<=5 and not exists(
        select 1 from (values
          ('2026-01-01','2026-01-03'),('2026-02-15','2026-02-23'),('2026-04-04','2026-04-06'),
          ('2026-05-01','2026-05-05'),('2026-06-19','2026-06-21'),('2026-09-25','2026-09-27'),
          ('2026-10-01','2026-10-07'),('2027-01-01','2027-01-03'),('2027-02-05','2027-02-13'),
          ('2027-04-03','2027-04-05'),('2027-05-01','2027-05-05'),('2027-06-09','2027-06-09'),
          ('2027-09-15','2027-09-15'),('2027-10-01','2027-10-07')
        ) d(first_day,last_day) where t::date between first_day::date and last_day::date)))
  from local_time;
$$;

create function private.live_text_rates(p_scope text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare card jsonb;
begin
  select prices into card from private.supplier_price_cards where model='buytoken';
  -- Until first successful refresh preserve the previous scope's prices.
  if card is null then
    card := '{"gpt-6.3-astra":{"input":24,"output":120,"cache_read":1.2,"cache_write":30},
      "gpt-6.2-sol":{"input":12,"output":60,"cache_read":0.6,"cache_write":15},
      "deepseek-v4.1-flash":{"input":6,"output":24,"cache_read":0.12},
      "deepseek_peak":{"input":12,"output":48,"cache_read":0.24}}';
    if p_scope='ai_chat' then card := jsonb_set(card,'{deepseek-v4.1-flash}',card->'deepseek_peak'); end if;
  elsif p_scope in ('ai_chat','tavern') and private.buytoken_peak(now()) then
    card := jsonb_set(card,'{deepseek-v4.1-flash}',card->'deepseek_peak');
  end if;
  if p_scope in ('canvas','ppt') then
    card := jsonb_set(card,'{deepseek-v4.1-flash}',card->'deepseek_peak');
  end if;
  return card - 'deepseek_peak';
end; $$;

create function private.get_supplier_prices() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'video',coalesce((select jsonb_object_agg(model,prices) from private.supplier_price_cards
                       where slot>=0 and prices is not null),'{}'::jsonb),
    'ai_chat',private.live_text_rates('ai_chat'),'tavern',private.live_text_rates('tavern'),
    'ppt',private.live_text_rates('ppt'),'canvas',private.live_text_rates('canvas'));
$$;
create function public.get_supplier_prices() returns jsonb
language sql stable security invoker set search_path='' as $$ select private.get_supplier_prices(); $$;

-- A failed refresh never replaces the last good card. Never store HTTP content,
-- user data or headers. The only HTTP targets are these two public endpoints.
create function private.refresh_supplier_price(p_model text)
returns void language plpgsql security definer set search_path='' as $$
declare
  target text; status_code integer; response_body text; prices_next jsonb; issue text;
begin
  if not exists(select 1 from private.supplier_price_cards where model=p_model) then return; end if;
  target := case p_model when 'buytoken' then
    'https://api.buytoken.work/api/v1/pricing?model=gpt-6.3-astra,gpt-6.2-sol,deepseek-v4.1-flash'
    else 'https://api.apimart.ai/api/pricing/model?model='||p_model end;
  begin
    perform set_config('http.curlopt_timeout_ms','8000',true);
    select status,content into strict status_code,response_body from extensions.http_get(target);
    if status_code=200 and octet_length(response_body) between 2 and 524288 then
      prices_next := case p_model when 'buytoken' then private.read_text_prices(response_body::jsonb)
                          else private.read_video_prices(p_model,response_body::jsonb) end;
      if prices_next is null then issue := 'invalid_card'; end if;
    else issue := 'invalid_response';
    end if;
  exception when others then
    issue := 'refresh_failed';
  end;
  update private.supplier_price_cards set
    prices=coalesce(prices_next,prices), checked_at=now(), last_error=issue,
    refreshed_at=case when prices_next is not null then now() else refreshed_at end
  where model=p_model;
end; $$;

-- Spread the 13 APIMart GETs across 15 minutes instead of fanning out on page
-- load. One BuyToken response covers all text models, every five minutes.
create function private.refresh_supplier_prices() returns void
language plpgsql security definer set search_path='' as $$
declare m integer := extract(minute from now())::integer; video_model text;
begin
  select model into video_model from private.supplier_price_cards where slot=m%15;
  if m%5=0 then perform private.refresh_supplier_price('buytoken'); end if;
  if video_model is not null then perform private.refresh_supplier_price(video_model); end if;
end; $$;

revoke all on function private.video_price_usd(text,text,numeric),private.read_video_prices(text,jsonb),
  private.read_text_prices(jsonb),private.buytoken_peak(timestamptz),private.live_text_rates(text),
  private.get_supplier_prices(),public.get_supplier_prices(),private.refresh_supplier_price(text),
  private.refresh_supplier_prices() from public,anon,authenticated,service_role;
grant execute on function private.get_supplier_prices(),public.get_supplier_prices() to service_role;
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('posterflow-supplier-prices','* * * * *','select private.refresh_supplier_prices();');
  end if;
end; $$;
