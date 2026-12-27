-- BuyToken CC-Max Ultra. Supplier prices are CNY per million tokens including
-- the group multiplier. Convert once to credits, round only the final bill.
set local lock_timeout = '5s';

CREATE OR REPLACE FUNCTION private.read_text_prices(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $fn$
declare
  model_id text; entry jsonb; base jsonb; amount numeric; factor numeric;
  prices jsonb := '{}'; item jsonb; tier text; price_key text;
  gpt_group constant text := 'codex-plus号池-稳定';
begin
  if p_payload->'success' is distinct from 'true'::jsonb or p_payload->>'schema_version' is distinct from '1.0'
     or p_payload->>'currency' is distinct from 'CNY' or p_payload->>'price_unit' is distinct from 'per_1m_tokens'
     or jsonb_typeof(p_payload->'models') is distinct from 'array' then return null; end if;
  foreach model_id in array array['gpt-6.3-astra','gpt-6.2-sol','claude-opus-5-6','deepseek-v4.1-flash'] loop
    select x into strict entry from jsonb_array_elements(p_payload->'models') x
      where x->>'model'=model_id and x->>'group'=case model_id
        when 'deepseek-v4.1-flash' then 'deepseek-promotion'
        when 'claude-opus-5-6' then 'cc-ccmax-ultra'
        else gpt_group end;
    if entry->>'billing' is distinct from 'token' or entry->'priced' is distinct from 'true'::jsonb
       or (model_id='claude-opus-5-6' and entry->>'long_context' is not null)
       or (entry->'long_context' is not null and coalesce((entry#>>'{long_context,threshold_tokens}')::numeric,0)<250000)
       then return null; end if;
    base := entry->'price';
    item := '{}';
    foreach tier in array array['input','output','cache_read','cache_write','cache_write_1h'] loop
      if tier='cache_write_1h' and model_id<>'claude-opus-5-6' then continue; end if;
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
end; $fn$;

do $migration$
declare
  sync_fn text := pg_get_functiondef('private.refresh_supplier_price(text)'::regprocedure);
  old_query constant text := 'model=gpt-6.3-astra,gpt-6.2-sol,deepseek-v4.1-flash';
begin
  if strpos(sync_fn,old_query)=0 then raise exception 'Unexpected BuyToken supplier endpoint'; end if;
  execute replace(sync_fn,old_query,'model=gpt-6.3-astra,gpt-6.2-sol,claude-opus-5-6,deepseek-v4.1-flash');
end;
$migration$;

CREATE OR REPLACE FUNCTION private.live_text_rates(p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $fn$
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
  -- Also handles the existing three-model card until the next scheduled refresh.
  if not (card ? 'claude-opus-5-6') then
    card := card || '{"claude-opus-5-6":{"input":60,"output":300,"cache_read":3,"cache_write":75,"cache_write_1h":120}}';
  end if;
  return card - 'deepseek_peak';
end; $fn$;

CREATE OR REPLACE FUNCTION private.text_price_hold(p_scope text, p_model text, p_input_bound integer, p_output_bound integer, OUT snapshot jsonb, OUT held numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $fn$
declare
  live jsonb := private.live_text_rates(p_scope);
  models text[] := case when p_scope = 'canvas'
    then array['gpt-6.3-astra','gpt-6.2-sol','claude-opus-5-6','deepseek-v4.1-flash']
    else array[p_model] end;
  m text; r jsonb; highest numeric := 0;
begin
  snapshot := '{}'::jsonb;
  foreach m in array models loop
    r := live->m;
    if jsonb_typeof(r->'input') is distinct from 'number'
       or jsonb_typeof(r->'output') is distinct from 'number'
       or jsonb_typeof(r->'cache_read') is distinct from 'number'
       or (m='claude-opus-5-6' and jsonb_typeof(r->'cache_write_1h') is distinct from 'number')
       or ((m <> 'deepseek-v4.1-flash' or r->>'cache_write' is not null)
           and jsonb_typeof(r->'cache_write') is distinct from 'number') then
      return;
    end if;
    if (r->>'input')::numeric <= 0 or (r->>'output')::numeric <= 0
       or (r->>'cache_read')::numeric < 0 or (r->>'cache_write')::numeric < 0
       or (m='claude-opus-5-6' and (r->>'cache_write_1h')::numeric <= 0) then
      return;
    end if;
    snapshot := snapshot || jsonb_build_object(m,r);
    highest := greatest(highest,
      p_input_bound * greatest((r->>'input')::numeric, (r->>'cache_read')::numeric, (r->>'cache_write')::numeric,
                               (r->>'cache_write_1h')::numeric)
      + p_output_bound * (r->>'output')::numeric);
  end loop;
  held := ceil(highest/100)/10000;
end; $fn$;

-- input_tokens includes both read and write tokens. cache_write_tokens
-- includes the optional one-hour subset. Never charge the subset twice.
CREATE OR REPLACE FUNCTION private.tavern_usage(p_usage jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $fn$
declare k text; v numeric; bad boolean := false; result jsonb;
begin
  if p_usage is null or jsonb_typeof(p_usage) <> 'object' then return null; end if;
  result := jsonb_build_object('status',case when p_usage->>'status' in ('confirmed','partial','missing','invalid')
    then p_usage->>'status' else 'invalid' end);
  foreach k in array array['input_tokens','output_tokens','total_tokens','cache_read_tokens','cache_miss_tokens','reasoning_tokens',
                           'cache_write_tokens','cache_write_1h_tokens'] loop
    if k in ('cache_write_tokens','cache_write_1h_tokens') and not (p_usage ? k) then continue; end if;
    v := null;
    if p_usage ? k and p_usage->k <> 'null'::jsonb then
      if jsonb_typeof(p_usage->k) <> 'number' then bad := true;
      else
        v := (p_usage->>k)::numeric;
        if v < 0 or v > 9007199254740991 or trunc(v) <> v then v := null; bad := true; end if;
      end if;
    end if;
    result := result || jsonb_build_object(k,v);
  end loop;
  if coalesce((result->>'cache_write_1h_tokens')::numeric,0) >
     coalesce((result->>'cache_write_tokens')::numeric,0) then bad := true; end if;
  if bad then result := jsonb_set(result,'{status}','"invalid"'); end if;
  return result;
end; $fn$;

create function private.text_cache_write_cost(p_usage jsonb, p_rate numeric, p_hour numeric)
returns numeric language sql immutable set search_path = '' as $fn$
  select case when h>w or (h>0 and p_hour is null) or (w>0 and p_rate is null) then null
    else (w-h)*coalesce(p_rate,0) + h*coalesce(p_hour,0) end
  from (select coalesce((p_usage->>'cache_write_tokens')::numeric,0) as w,
               coalesce((p_usage->>'cache_write_1h_tokens')::numeric,0) as h) counters;
$fn$;
revoke all on function private.text_cache_write_cost(jsonb,numeric,numeric)
  from public, anon, authenticated, service_role;

-- Chat, Studio and PPT store typed snapshot columns. Tavern and Canvas
-- already snapshot the complete rate object. Do not backfill old requests.
alter table private.ai_chat_requests add column cache_write_1h_rate numeric;
alter table private.ppt_requests add column cache_write_1h_rate numeric;
alter table public.tavern_requests
  drop constraint tavern_requests_model_check,
  add constraint tavern_requests_model_check check (
    model in ('gpt-6.3-astra','gpt-6.2-sol','claude-opus-5-6','deepseek-v4.1-flash')
  );

-- Keep the existing ACLs, idempotency, pause checks, per-task caps, stop
-- and checkpoint handling. Abort if any source guard has changed.
do $migration$
declare
  scope text; start_fn text; finish_fn text;
  supported constant text := $s$p_model not in ('gpt-6.3-astra','gpt-6.2-sol','deepseek-v4.1-flash')$s$;
  with_claude constant text := $s$p_model not in ('gpt-6.3-astra','gpt-6.2-sol','claude-opus-5-6','deepseek-v4.1-flash')$s$;
  tavern_guard constant text := $s$p_model not in ('deepseek-v4.1-flash','gpt-6.3-astra','gpt-6.2-sol')$s$;
  bound_guard constant text := 'p_output_bound not between 1 and 393216';
  columns_old constant text := 'cache_rate,cache_write_rate)';
  values_old constant text := $s$(rate->>'cache_write')::numeric) returning * into j;$s$;
  cost_old constant text := 'w*coalesce(j.cache_write_rate,0)';
  tavern_cost constant text := $s$w*coalesce((rate->>'cache_write')::numeric,0)$s$;
  canvas_cost constant text := $s$w*coalesce((rates->>'cache_write')::numeric,0)$s$;
  canvas_route constant text := $s$route := array[j.requested_model,'gpt-6.2-sol','deepseek-v4.1-flash'];$s$;
begin
  foreach scope in array array['ai_chat','ppt'] loop
    start_fn := pg_get_functiondef(format('private.begin_%s_request(uuid,uuid,text,text,text,integer,integer)',scope)::regprocedure);
    finish_fn := pg_get_functiondef(format('private.finish_%s_request(uuid,uuid,jsonb,jsonb,text)',scope)::regprocedure);
    if strpos(start_fn,supported)=0 or strpos(start_fn,columns_old)=0 or strpos(start_fn,values_old)=0
       or (scope='ai_chat' and strpos(start_fn,bound_guard)=0) or strpos(finish_fn,cost_old)=0
       or strpos(finish_fn,'private.tavern_usage(p_usage)')=0 then
      raise exception 'Unexpected % meter or settlement version', scope;
    end if;
    start_fn := replace(start_fn,supported,with_claude);
    if scope='ai_chat' then
      start_fn := replace(start_fn,bound_guard,bound_guard||$s$ or (p_model='claude-opus-5-6' and p_output_bound>128000)$s$);
    end if;
    start_fn := replace(start_fn,columns_old,'cache_rate,cache_write_rate,cache_write_1h_rate)');
    start_fn := replace(start_fn,values_old,
      $s$(rate->>'cache_write')::numeric,(rate->>'cache_write_1h')::numeric) returning * into j;$s$);
    execute start_fn;
    execute replace(finish_fn,cost_old,'private.text_cache_write_cost(u,j.cache_write_rate,j.cache_write_1h_rate)');
  end loop;

  start_fn := pg_get_functiondef(
    'private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric)'::regprocedure);
  finish_fn := pg_get_functiondef('private.tavern_snapshot_charge(public.tavern_requests,jsonb)'::regprocedure);
  if strpos(start_fn,tavern_guard)=0 or strpos(start_fn,$s$p_legacy_hold is not null and p_model <> 'deepseek-v4.1-flash'$s$)=0
     or strpos(finish_fn,tavern_cost)=0 or strpos(finish_fn,'if rate is null then')=0 then
    raise exception 'Unexpected Tavern price snapshot version';
  end if;
  execute replace(start_fn,tavern_guard,with_claude);
  finish_fn := replace(finish_fn,'if rate is null then',
    $s$if rate is null and (p_usage->>'cache_write_1h_tokens')::numeric>0 then return null; end if;
  if rate is null then$s$);
  execute replace(finish_fn,tavern_cost,
    $s$private.text_cache_write_cost(p_usage,(rate->>'cache_write')::numeric,(rate->>'cache_write_1h')::numeric)$s$);

  -- Old workers may finish with the original three-step chain. Only allow an
  -- Opus attempt if the request actually acquired an Opus price snapshot.
  finish_fn := pg_get_functiondef('private.finish_canvas_text_request(uuid,uuid,jsonb,jsonb,text,text,jsonb)'::regprocedure);
  if strpos(finish_fn,canvas_cost)=0 or strpos(finish_fn,canvas_route)=0 then
    raise exception 'Unexpected Canvas routing or settlement version';
  end if;
  finish_fn := replace(finish_fn,canvas_route,canvas_route||$s$
  if j.model_rates ? 'claude-opus-5-6' and p_attempts#>>'{2,model}'='claude-opus-5-6' then
    route := array[j.requested_model,'gpt-6.2-sol','claude-opus-5-6','deepseek-v4.1-flash'];
  end if;$s$);
  execute replace(finish_fn,canvas_cost,
    $s$private.text_cache_write_cost(u,(rates->>'cache_write')::numeric,(rates->>'cache_write_1h')::numeric)$s$);
end;
$migration$;
