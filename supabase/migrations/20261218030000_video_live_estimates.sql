-- Replace only the rate used by each existing quote and hold. No job rows, settlement
-- functions, conversion profiles or permissions are changed. A missing card falls
-- back to the same in-function Gold rate used before synchronization.
set local lock_timeout='5s';

do $migration$
declare
  signature regprocedure;
  definition text;
  fn text;
  expected text;
  replacement text;
begin
  perform 'private.video_price_usd(text,text,numeric)'::regprocedure;
  for fn,expected,replacement in values
    -- Seedance uses the video-input rate on the combined duration whenever
    -- reference video is present. The existing automatic/draft logic supplies it.
    ('begin_seedance_mini_job',
      $old$estimated_usd := (requested_seconds+video_ms/1000.0)*rate;$old$,
      $new$rate := private.video_price_usd(model_id,upper(res)||case when video_ms>0 then '-input' else '' end,rate);
  estimated_usd := (requested_seconds+video_ms/1000.0)*rate;$new$),
    ('begin_seedance20_job',
      $old$estimate:=private.seedance20_charge($old$,
      $new$rate:=private.video_price_usd('seedance-2.0',upper(res)||case when ref_ms>0 then '-input' else '' end,rate);
  estimate:=private.seedance20_charge($new$),
    ('begin_seedance20_fast_job',
      $old$estimate:=private.seedance20_fast_charge($old$,
      $new$rate:=private.video_price_usd('seedance-2.0-fast',upper(res)||case when ref_ms>0 then '-input' else '' end,rate);
  estimate:=private.seedance20_fast_charge($new$),
    ('begin_seedance25_job',
      $old$estimate:=private.seedance25_charge($old$,
      $new$rate:=private.video_price_usd('seedance-2.5',upper(res)||case when ref_ms>0 then '-input' else '' end,rate);
  estimate:=private.seedance25_charge($new$),
    ('begin_seedance25_job_v2',
      $old$estimate:=private.seedance25_charge($old$,
      $new$rate:=private.video_price_usd('seedance-2.5',upper(res)||case when ref_ms>0 then '-input' else '' end,rate);
  estimate:=private.seedance25_charge($new$),
    ('begin_seedance25_flash_job',
      $old$estimated_usd := ((case when output_seconds=-1$old$,
      $new$usd_per_second := private.video_price_usd(model_id,upper(res)||case when video_ms>0 then '-input' else '' end,usd_per_second);
    estimated_usd := ((case when output_seconds=-1$new$),

    ('begin_kling45_job',
      $old$estimated_usd := requested_seconds*output_rate;$old$,
      $new$output_rate := private.video_price_usd(model_id,upper(res),output_rate);
  estimated_usd := requested_seconds*output_rate;$new$),
    ('begin_omni_flash_job',
      $old$estimate:=private.omni_flash_charge($old$,
      $new$rate:=private.video_price_usd('gemini-omni-1.1-flash',upper(res),rate);
 estimate:=private.omni_flash_charge($new$),
    ('begin_wan30_job',
      $old$(case res when '480p' then .03288 when '720p' then .06575 else .1315 end)$old$,
      $new$private.video_price_usd('wan3.0-video',upper(res),case res when '480p' then .03288 when '720p' then .06575 else .1315 end)$new$),

    -- HappyWan Prime has separate per-second rates. Both are read in one query
    -- so a concurrent refresh cannot make the two sides use different cards.
    ('begin_happywan_job',
      $old$select r.output_usd,r.input_usd into strict output_rate,input_rate from (values$old$,
      $new$select private.video_price_usd(model_id,upper(res),r.output_usd),
    private.video_price_usd(model_id,upper(res)||case when model_id='happywan-prime' then '-input' else '' end,r.input_usd)
    into strict output_rate,input_rate from (values$new$),

    -- Both H3 versions charge output, input video and excess images separately,
    -- even when the published input and output rates initially match.
    ('begin_minimax_h3_job',
      $old$usd:=(seconds+ref_ms::numeric/1000)*(case res when '768p' then .05712 else .09144 end)+greatest(images-5,0)*.02288;$old$,
      $new$usd:=seconds*private.video_price_usd('MiniMax-H3',upper(res),case res when '768p' then .05712 else .09144 end)
  +ref_ms::numeric/1000*private.video_price_usd('MiniMax-H3',upper(res)||'-input',case res when '768p' then .05712 else .09144 end)
  +greatest(images-5,0)*private.video_price_usd('MiniMax-H3','image',.02288);$new$),
    ('begin_minimax_h3_max_job',
      $old$usd:=seconds*(case res when '480p' then .03768 when '768p' then .05712 else .128 end)
  +ref_ms::numeric/1000*(case res when '480p' then .04232 when '768p' then .11088 else .11936 end)
  +greatest(images-2,0)*.05712;$old$,
      $new$usd:=seconds*private.video_price_usd('MiniMax-H3-Max',upper(res),case res when '480p' then .03768 when '768p' then .05712 else .128 end)
  +ref_ms::numeric/1000*private.video_price_usd('MiniMax-H3-Max',upper(res)||'-input',case res when '480p' then .04232 when '768p' then .11088 else .11936 end)
  +greatest(images-2,0)*private.video_price_usd('MiniMax-H3-Max','image',.05712);$new$),

    -- A FLUX continuation bills output only, using the V2V variant of its tier.
    ('begin_flux3_job',
      $old$usd:=seconds*(case when continuation then case when draft then .096 when res='hd' then .328 else .424 end else case when draft then .048 when res='hd' then .136 else .232 end end);$old$,
      $new$usd:=seconds*private.video_price_usd('flux-3-video',
  (case when continuation then 'V2V-' else '' end)||(case when draft then 'DRAFT' else upper(res) end),
  case when continuation then case when draft then .096 when res='hd' then .328 else .424 end
  else case when draft then .048 when res='hd' then .136 else .232 end end);$new$)
  loop
    signature := format('private.%I(text,uuid,uuid,text,text,text,jsonb,jsonb)',fn)::regprocedure;
    definition := replace(pg_get_functiondef(signature),E'\r\n',E'\n');
    expected := replace(expected,E'\r\n',E'\n');
    if cardinality(string_to_array(definition,expected))<>2 then
      raise exception 'Unexpected video estimate definition for %',signature;
    end if;
    execute replace(definition,expected,replacement);
  end loop;
end;
$migration$;
