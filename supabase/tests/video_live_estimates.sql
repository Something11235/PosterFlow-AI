-- No upstream calls. Install synthetic rate cards locally, exercise the real
-- public reservation and settlement RPCs, then roll back all fixtures.
begin;
insert into auth.users(id,email,email_confirmed_at)
values('a4180000-0000-4000-8000-000000000030','live-video-test@example.invalid',now());
select public.ensure_signup_bonus('a4180000-0000-4000-8000-000000000030');

do $$
declare
  u constant uuid := 'a4180000-0000-4000-8000-000000000030';
  owner constant text := 'user-'||u::text;
  fp constant text := repeat('a',64);
  base constant jsonb := '{"prompt":"fixture","resolution":"480p","duration":5,"size":"16:9"}';
  mini constant jsonb := base||'{"model":"seedance-2.0-mini"}';
  happy constant jsonb := '{"model":"happywan","prompt":"fixture","duration":5,"resolution":"720p","aspect_ratio":"adaptive","omni_reference_task_type":"auto","audio":true,"return_last_frame":false,"watermark":false,"nsfw_check":false}';
  flux constant jsonb := '{"model":"flux-3-video","prompt":"fixture","resolution":"hd","duration":5,"aspect_ratio":"auto","draft":false,"audio":true,"safety_tolerance":2,"nsfw_check":false}';
  short_video constant jsonb := '[{"kind":"video","id":"v","duration_ms":2500}]';
  video constant jsonb := '[{"id":"v","kind":"video","duration_ms":3000,"width":854,"height":480}]';
  long_video constant jsonb := '[{"id":"video.mp4","kind":"video","size":1024,"width":854,"height":480,"duration_ms":3000,"fps":24,"codec":"avc1"}]';
  h3_video constant jsonb := jsonb_set(long_video,'{0,audio_codecs}','["mp4a"]');
  images jsonb;
  item record;
  rid uuid;
  result jsonb;
  snapshot jsonb;
  create_sql text;
  settle_sql text;
  expected numeric;
  hold numeric;
  balance_before numeric;
begin
  update public.credit_accounts set balance=1000,total_spent=0,total_refunded=0 where user_id=u;
  select jsonb_agg(jsonb_build_object('id','image-'||i,'kind','image','size',1024,'width',256,'height',384))
    into images from generate_series(1,6) i;
  for item in select * from (values
    ('seedance_mini',mini,'[]'::jsonb,'{"480P":0.2}'::jsonb,1,null::numeric),
    ('seedance_mini',mini,video,'{"480P-input":0.07}',0.56,null),
    ('seedance20',base||'{"model":"seedance-2.0","resolution":"4k"}','[]','{"4K":0.2}',1,null),
    ('seedance20_fast',base||'{"model":"seedance-2.0-fast"}',video,'{"480P-input":0.07}',0.56,null),
    ('seedance25',base||'{"model":"seedance-2.5","draft":false,"duration":-1}',video,'{"480P-input":0.07}',2.31,null),
    ('seedance25_flash',base||'{"model":"seedance-2-5-flash"}',video,'{"480P-input":0.07}',0.56,null),
    ('kling45','{"model":"kling-v4.5-preview","prompt":"fixture","duration":5,"resolution":"1080p","aspect_ratio":"16:9","nsfw_check":false}',
      '[]','{"1080P":0.2}',1,null),
    ('omni_flash','{"model":"gemini-omni-1.1-flash","prompt":"fixture","resolution":"720p","aspect_ratio":"16:9","task":"auto"}',
      '[]','{"720P":0.2}',2,null),
    ('wan30',base||'{"model":"wan3.0-video","resolution":"720p","watermark":false,"audio":true,"nsfw_check":false}',
      long_video,'{"720P":0.2}',1.6,null),
    -- Whole equivalent output seconds for the hold, precise seconds for the estimate.
    ('happywan',happy,short_video,'{"720P":0.2}',1.5,1.6),
    ('happywan',happy||'{"model":"happywan-prime"}',short_video,'{"720P":0.2,"720P-input":0.07}',1.175,1.2),
    -- 5 output seconds, 3 reference seconds and one paid image.
    ('minimax_h3',base||'{"model":"MiniMax-H3","resolution":"768p","watermark":false,"nsfw_check":false}',
      h3_video||images,'{"768P":0.2,"768P-input":0.07,"image":0.11}',1.32,null),
    ('minimax_h3_max',base||'{"model":"MiniMax-H3-Max","resolution":"768p","watermark":false}',
      h3_video||(images-5-4-3),'{"768P":0.2,"768P-input":0.07,"image":0.11}',1.32,null),
    ('flux3',flux,'[]','{"HD":0.2}',1,null),
    ('flux3',flux||'{"draft":true}','[]','{"DRAFT":0.2}',1,null),
    ('flux3',flux||'{"resolution":"fhd"}','[]','{"FHD":0.2}',1,null),
    ('flux3',flux,long_video,'{"V2V-HD":0.2}',1,null),
    ('flux3',flux||'{"draft":true}',long_video,'{"V2V-DRAFT":0.2}',1,null),
    ('flux3',flux||'{"resolution":"fhd"}',long_video,'{"V2V-FHD":0.2}',1,null)
  ) as cases(rpc,params,refs,rates,expected_usd,hold_usd)
  loop
    -- Set unused tiers to a third value so incorrect tier selection cannot pass.
    update private.supplier_price_cards c set refreshed_at=now(),
      prices=(select jsonb_object_agg(t,0.37) from unnest(c.tiers) t)||item.rates
      where c.model=item.params->>'model' and c.tiers @> array(select jsonb_object_keys(item.rates));
    assert found,item.params::text;

    create_sql:=format('select public.%I($1,$2,$3,''platform'',''generate'',$4,$5,$6)',
      case when item.rpc='seedance25' then 'begin_seedance25_job_v2' else 'begin_'||item.rpc||'_job' end);
    settle_sql:=format('select public.%I($1,$2,''completed'',p_cost_usd=>0.17)',
      case when item.rpc='seedance25_flash' then 'apply_seedance25_job' else 'apply_'||item.rpc||'_job' end);

    expected:=ceil(item.expected_usd*7*1.2*2/0.38)/2;
    hold:=ceil(coalesce(item.hold_usd,item.expected_usd)*1.6*7*1.2*2/0.38)/2;
    if item.rpc not in ('seedance_mini','flux3') and item.params->>'resolution'<>'4k' then
      hold:=least(hold,ceil(expected*case when item.rpc='kling45' then 2.2 else 2.4 end)/2);
    end if;
    select balance into balance_before from public.credit_accounts where user_id=u;
    rid:=gen_random_uuid();
    execute create_sql into result using owner,u,rid,fp,item.params,item.refs;
    assert (result->>'ok')::boolean,item.rpc||' '||result::text;
    assert (result#>>'{job,estimated_credits}')::numeric=expected and (result#>>'{job,reserved_credits}')::numeric=hold,result::text;
    assert (result->>'balance')::numeric=balance_before-hold;
    snapshot:=result->'job';

    -- A later refresh must not re-price the existing hold or change the cost formula.
    update private.supplier_price_cards c set prices=(select jsonb_object_agg(t,0.43) from unnest(c.tiers) t)
      where c.model=item.params->>'model';
    execute create_sql into result using owner,u,rid,fp,item.params,item.refs;
    assert (result->>'existing')::boolean and result->'job'=snapshot,result::text;
    execute settle_sql into result using owner,rid;
    assert (result#>>'{job,charged_credits}')::numeric=4 and (result->>'balance')::numeric=balance_before-4,result::text;
    assert result#>'{job,pricing_profile}'=snapshot->'pricing_profile';

    rid:=gen_random_uuid();
    execute create_sql into result using owner,u,rid,fp,item.params,item.refs;
    assert (result#>>'{job,estimated_credits}')::numeric>expected and (result#>>'{job,reserved_credits}')::numeric>hold,result::text;
    perform public.apply_video_job(owner,rid,'failed');
    assert (select balance from public.credit_accounts where user_id=u)=balance_before-4;
  end loop;

  -- A missing card returns to the bundled quote. A custom key never reserves credits.
  update private.supplier_price_cards set prices=null,refreshed_at=null where model='seedance-2.0-mini';
  result:=public.begin_seedance_mini_job(owner||'-'||repeat('b',64),u,gen_random_uuid(),'own_key','generate',fp,mini,'[]');
  assert (result#>>'{job,estimated_credits}')::numeric=2.5 and (result#>>'{job,reserved_credits}')::numeric=0,result::text;
end;
$$;
rollback;
