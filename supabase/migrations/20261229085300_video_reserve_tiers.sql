-- New platform video holds only. No changes to prices, charges or existing rows.
-- Keep this versioned allowlist aligned with backend/video_reserve_tiers.json.
-- The earlier Seedance 2.5 RPC uses the separately verified v2 tariff.
create function private.video_reserve_quote(
  p_model text, p_profile jsonb, p_resolution text, p_duration integer, p_reference_ms bigint,
  p_estimate numeric, p_ceiling numeric
) returns table (credits numeric, snapshot jsonb)
language plpgsql immutable security invoker set search_path = ''
as $reserve$
declare
  pct integer;
begin
  credits := p_ceiling;
  snapshot := p_profile;
  if p_estimate is null or p_ceiling is null or p_estimate <= 0 or p_ceiling < p_estimate
     or p_resolution is null or lower(p_resolution) = '4k' then
    return next;
    return;
  end if;

  select t.fixed into pct
    from (values
      ('seedance-2.5', 'seedance25-draft3d-original-input-half-v3', 10),
      ('seedance-2.0', 'seedance20-usd7-cny038-markup20-half-v2', 10),
      ('kling-v4.5-preview', 'kling45-gold-usd-half-v1', 10),
      ('wan3.0-video', 'wan30-usd7-cny038-markup20-half-v1', 10),
      ('seedance-2-6', 'seedance26-gold-half-v1', 20),
      ('seedance-2-5-flash', 'seedance25-flash-gold-half-v1', 20),
      ('seedance-2.0-fast', 'seedance20fast-usd7-cny038-markup20-half-v1', 20),
      ('muse-video-2-ext', 'muse-video-gold-usd-half-v1', 20),
      ('MiniMax-H3', 'minimax-h3-usd7-cny038-markup20-half-v1', 20),
      ('MiniMax-H3-Max', 'minimax-h3-max-usd7-cny038-markup20-half-v1', 20),
      ('happywan', 'happywan-gold-usd-half-v1', 20),
      ('happywan-prime', 'happywan-gold-usd-half-v1', 20),
      ('gemini-omni-1.1-flash', 'omni11-usd7-cny038-markup20-half-v1', 20),
      ('seedance-2.0-mini', 'seedance-mini-gold-usd-half-v1', null),
      ('seedance-2-6-flash', 'seedance26-flash-gold-half-v1', null),
      ('flux-3-video', 'flux3-usd7-cny038-markup20-half-v1', null),
      ('seedance-2.5', 'seedance25-usd7-cny038-markup20-half-v2', 10)
    ) t(model, version, fixed)
    where t.model = p_model and t.version = p_profile->>'version';
  if pct is not null then
    if p_duration is null or p_duration <= 0 or p_reference_ms is distinct from 0 then
      pct := 20;
    end if;
    credits := least(p_ceiling, ceil(p_estimate * (100 + pct) / 50) / 2);
    snapshot := p_profile || jsonb_build_object(
      'reserve_policy', 'video-tiers-v1', 'reserve_basis', 'estimated_credits',
      'reserve_multiplier', (100 + pct)::numeric / 100);
  end if;
  return next;
end
$reserve$;
revoke all on function private.video_reserve_quote(text,jsonb,text,integer,bigint,numeric,numeric)
  from public, anon, authenticated, service_role;

-- Keep each provider's input validation, idempotency, rate selection, original maximum
-- and ledger writes intact. Compute the final hold before checking the locked balance.
-- All targeted definer functions have a fixed search path and keep their original ACLs.
do $patch$
declare
  item record;
  fn regprocedure;
  src text;
  anchor text;
  inline_profile text;
  change text;
  hold_var text;
  estimate_var text;
begin
  for item in select * from (values
    ('begin_seedance20_job',      'seconds', 'ref_ms', 'b'),
    ('begin_seedance20_fast_job', 'seconds', 'ref_ms', 'b'),
    ('begin_seedance25_job',      'seconds', 'ref_ms', 'b'),
    ('begin_seedance25_job_v2',   'seconds', 'ref_ms', 'b'),
    ('begin_seedance25_flash_job','output_seconds', 'video_ms', 'account_balance'),
    ('begin_seedance26_job',      'output_seconds', 'video_ms', 'account_balance'),
    ('begin_kling45_job',         'requested_seconds', '0', 'balance_before'),
    ('begin_muse_video_job',      'requested_seconds', '0', 'balance_now'),
    ('begin_happywan_job',        'requested_seconds', 'video_ms', 'balance_before'),
    ('begin_wan30_job',           'seconds', 'ref_ms', 'b'),
    ('begin_omni_flash_job',      '-1', 'ref_ms', 'b'),
    ('begin_minimax_h3_job',      'seconds', 'ref_ms', 'b'),
    ('begin_minimax_h3_max_job',  'seconds', 'ref_ms', 'b')
    -- Mini and FLUX have no comparable paid jobs. Keep their original RPCs and holds.
  ) t(name, duration_arg, reference_arg, balance_var)
  loop
    fn := format('private.%I(text,uuid,uuid,text,text,text,jsonb,jsonb)', item.name)::regprocedure;
    src := pg_get_functiondef(fn);
    if position('private.video_reserve_quote(' in src) > 0 then
      raise exception 'Duplicate video hold adjustment in %', fn;
    end if;

    -- These two older RPCs write a literal profile. Hoist it without altering the tariff.
    if item.name in ('begin_seedance25_job','begin_seedance25_job_v2') then
      inline_profile := substring(src from $re$source_id,('[{]"version":"seedance25-[^']+[}]')\) returning$re$);
      if inline_profile is null or position('declare j public.video_jobs;' in src) = 0 then
        raise exception 'Expected Seedance 2.5 profile not found in %', fn;
      end if;
      src := replace(src, 'source_id,' || inline_profile || ') returning', 'source_id,profile) returning');
      src := replace(src, 'declare j public.video_jobs;', 'declare j public.video_jobs; profile jsonb := ' || inline_profile || ';');
    elsif item.name = 'begin_seedance25_flash_job' then
      if position('profile constant jsonb :=' in src) = 0 then
        raise exception 'Expected Flash profile not found in %', fn;
      end if;
      src := replace(src, 'profile constant jsonb :=', 'profile jsonb :=');
    end if;

    hold_var := case when item.balance_var = 'b' then 'reserve' else 'reserved' end;
    estimate_var := case when item.balance_var = 'b' then 'estimate' else 'estimated' end;
    anchor := case when item.balance_var = 'b' then 'if p_mode=''platform'' and b<reserve then'
                   else 'if ' || item.balance_var || '<reserved then' end;
    if (length(src) - length(replace(src, anchor, ''))) <> length(anchor) then
      raise exception 'Expected one reserve check in %', fn;
    end if;

    change := format($call$if p_mode='platform' and p_operation='generate' and %1$I>0 then
    select q.credits, q.snapshot into strict %1$I, profile
      from private.video_reserve_quote(p_parameters->>'model', profile, res, %2$s, %3$s, %4$I, %1$I) q;
  end if;
  $call$,hold_var,item.duration_arg,item.reference_arg,estimate_var);
    execute replace(src, anchor, change || anchor);
  end loop;
end
$patch$;
