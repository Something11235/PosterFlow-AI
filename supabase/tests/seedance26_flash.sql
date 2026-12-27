-- Synthetic test account in a rollback-only fixture. No external API calls.
begin;
set local plpgsql.check_asserts=on;
insert into auth.users(id,email,email_confirmed_at)
values ('a4260000-0000-4000-8000-000000000051','flash26-test@example.invalid',now());
select public.ensure_signup_bonus('a4260000-0000-4000-8000-000000000051');
do $$
declare
  u constant uuid := 'a4260000-0000-4000-8000-000000000051';
  o constant text := 'user-'||u::text;
  custom constant text := o||'-'||repeat('d',64);
  m constant text := 'seedance-2-6-flash';
  fp constant text := repeat('c',64);
  base constant jsonb := '{"model":"seedance-2-6-flash","duration":5,"resolution":"720p","prompt":"fixture","size":"adaptive"}';
  clip constant jsonb := '[{"id":"v","kind":"video","duration_ms":5000}]';
  first_img constant jsonb := '[{"id":"i","kind":"image","role":"first_frame"}]';
  full_refs jsonb;
  rid uuid;
  r jsonb;
  args jsonb;
  item record;
  today date := (now() at time zone 'Asia/Shanghai')::date;
begin
  update public.profiles set role='admin' where id=u;
  update public.credit_accounts set balance=500,total_spent=0,total_refunded=0 where user_id=u;
  assert exists(select from private.supplier_price_cards where model=m and slot=15
    and tiers='{480P,720P,1080P,480P-input,720P-input,1080P-input}'::text[]);
  update private.supplier_price_cards set prices=null where model=m;
  -- The original model's live quote must not leak into Flash.
  update private.supplier_price_cards set prices='{"720P":0.99}' where model='seedance-2-6';
  select jsonb_agg(jsonb_build_object('id',i::text,'kind',case when i<=10 then 'image' when i<=15 then 'video' else 'audio' end)
    ||case when i>10 then '{"duration_ms":6000}'::jsonb else '{}'::jsonb end order by i)
    into full_refs from generate_series(1,20) i;
  for item in select * from (values
    ('480p',5,'auto','[]'::jsonb,4.5,7.5),
    ('720p',5,'auto','[]'::jsonb,9,14.5),
    ('1080p',5,'auto',first_img,18.5,29),
    ('480p',5,'reference',clip,5.5,9),
    ('720p',5,'extend',clip,11,17.5),
    ('1080p',5,'reference',clip,21.5,34.5),
    ('720p',-1,'auto','[]'::jsonb,54,86.5),
    ('1080p',30,'reference',full_refs,129,206.5)
  ) as cases(res,seconds,task,refs,estimate,hold)
  loop
    rid:=gen_random_uuid();
    args:=base||jsonb_build_object('resolution',item.res,'duration',item.seconds,'omni_reference_task_type',item.task);
    r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,args,item.refs);
    assert r#>>'{job,model}'=m and r#>>'{job,pricing_profile,version}'='seedance26-flash-gold-half-v1',r::text;
    assert (r#>>'{job,estimated_credits}')::numeric=item.estimate and (r#>>'{job,reserved_credits}')::numeric=item.hold,r::text;
    assert (r->>'balance')::numeric=500-item.hold;
    assert public.begin_seedance26_job(o,u,rid,'platform','generate',fp,base||'{"model":"seedance-2-6"}','[]')->>'code'='VIDEO_REQUEST_CONFLICT';
    perform public.apply_video_job(o,rid,'failed');
    r:=public.apply_seedance26_job(o,rid,'failed');
    assert r#>>'{job,billing_status}'='refunded' and (select balance from public.credit_accounts where user_id=u)=500;
  end loop;
  for item in select * from (values
    (base-'model','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"model":"other"}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"resolution":"4k"}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"draft":true}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base,first_img||'[{"id":"other","kind":"image","role":"reference_image"}]','VIDEO_TASK_CONSTRAINT'),
    (base,full_refs||first_img,'VIDEO_REFERENCE_COUNT'),
    (base,full_refs||clip,'VIDEO_REFERENCE_COUNT'),
    (base,full_refs||'[{"id":"a","kind":"audio","duration_ms":3000}]','VIDEO_REFERENCE_COUNT')
  ) as cases(args,refs,err)
  loop
    r:=public.begin_seedance26_job(o,u,gen_random_uuid(),'platform','generate',fp,item.args,item.refs);
    assert r->>'code'=item.err,r::text;
  end loop;
  rid:=gen_random_uuid();
  r:=public.begin_seedance26_job(o,u,rid,'platform','asset_review',fp,jsonb_build_object('model',m),clip);
  assert r#>>'{job,billing_status}'='not_applicable';
  r:=public.apply_seedance26_job(o,rid,'completed',p_assets=>'[{"status":"Active","asset_url":"asset://flashtest"}]');
  assert r#>>'{job,status}'='completed' and r#>>'{job,asset_results,0,id}'='v';
  assert public.set_model_pause(u,m,true)->>'paused'='true';
  rid:=gen_random_uuid();
  begin
    perform public.begin_seedance26_job(o,u,rid,'platform','generate',fp,base,'[]');
    raise exception 'Flash pause bypassed';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  r:=public.begin_seedance26_job(custom,u,rid,'own_key','generate',fp,base,'[]');
  assert (r#>>'{job,reserved_credits}')::numeric=0;
  r:=public.apply_seedance26_job(custom,rid,'completed',p_cost_usd=>1);
  assert (r#>>'{job,charged_credits}')::numeric=0 and (select balance from public.credit_accounts where user_id=u)=500;
  assert public.set_model_pause(u,m,false)->>'paused'='false';
  update private.supplier_price_cards set prices=private.read_video_prices(m,
    '{"success":true,"data":{"model_name":"seedance-2-6-flash","billing_type":"per_second","resolution_paid_prices":{
      "480P":0.03,"720P":0.1,"1080P":0.2,"480P-input":0.02,"720P-input":0.08,"1080P-input":0.15}}}') where model=m;
  assert (public.get_supplier_prices()#>>'{video,seedance-2-6-flash,720P}')::numeric=0.1;
  rid:=gen_random_uuid();
  r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,base,'[]');
  assert (r#>>'{job,estimated_credits}')::numeric=11.5 and (r#>>'{job,reserved_credits}')::numeric=18;
  update private.supplier_price_cards set prices='{"720P":0.2}' where model=m;
  r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,base,'[]');
  assert (r->>'existing')::boolean and (r#>>'{job,pricing_profile,output_usd_per_second}')::numeric=0.1;
  perform public.apply_seedance26_job(o,rid,'submitted','task_flash_fixture');
  r:=public.apply_video_job(o,rid,'completed');
  assert r#>>'{job,billing_status}'='awaiting_provider';
  r:=public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>0.08,p_tokens=>100);
  assert (r#>>'{job,charged_credits}')::numeric=2 and (r->>'balance')::numeric=498;
  perform public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>0.8);
  assert (select balance from public.credit_accounts where user_id=u)=498;
  r:=public.get_admin_music_overview(today,today,'flash26-test',100);
  assert exists(select from jsonb_array_elements(r->'video_jobs') x where x->>'model'=m and x->>'billing_unit'='actual_cost'
    and (x->>'charged_credits')::numeric=2 and (x->>'provider_cost_usd')::numeric=0.08);
end;
$$;
rollback;
