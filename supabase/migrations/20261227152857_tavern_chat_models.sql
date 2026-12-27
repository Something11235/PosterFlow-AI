-- Only new, metered Tavern requests gain model selection. The fixed-hold
-- compatibility RPC and all pre-existing price snapshots retain their terms.
set local lock_timeout = '5s';

do $migration$
declare
  start_fn text := pg_get_functiondef(
    'private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric)'::regprocedure);
  model_guard constant text := $s$p_model is distinct from 'deepseek-v4.1-flash'$s$;
  output_guard constant text := 'p_output_bound not between 64 and 393216';
  rate_lookup constant text := $s$private.text_price_hold('tavern',p_model,p_input_bound,p_output_bound)$s$;
begin
  if strpos(start_fn,model_guard)=0 or strpos(start_fn,output_guard)=0
     or strpos(start_fn,rate_lookup)=0 or strpos(start_fn,'rate_snapshot')=0
     or strpos(start_fn,$s$'rates',jsonb_build_object(p_model,rate)$s$)=0 then
    raise exception 'Unexpected Tavern meter or supplier price version';
  end if;

  -- Keep the existing identity, grants, lock order, idempotency checks and
  -- pause trigger. A manual choice does not start a model fallback chain.
  start_fn := replace(start_fn,model_guard,
    $s$p_model is null or p_model not in ('deepseek-v4.1-flash','gpt-6.3-astra','gpt-6.2-sol')
     or (p_legacy_hold is not null and p_model <> 'deepseek-v4.1-flash')$s$);
  start_fn := replace(start_fn,output_guard,
    $s$p_output_bound not between 64 and (case when p_model='deepseek-v4.1-flash' then 393216 else 128000 end)$s$);

  -- Preserve the live peak/off-peak rules and Tavern's existing fallback
  -- price for DeepSeek before the first successful supplier refresh.
  execute start_fn;

  alter table public.tavern_requests
    drop constraint tavern_requests_model_check,
    add constraint tavern_requests_model_check check (
      model in ('deepseek-v4.1-flash','gpt-6.3-astra','gpt-6.2-sol')
    );
end;
$migration$;
