-- Synthetic, isolated fixtures. No network or real accounts.
begin;
set local plpgsql.check_asserts=on;
insert into auth.users(id,email,email_confirmed_at)
values ('a4260000-0000-4000-8000-000000000050','seedance26-test@example.invalid',now());
select public.ensure_signup_bonus('a4260000-0000-4000-8000-000000000050');
do $$
declare
  u constant uuid := 'a4260000-0000-4000-8000-000000000050';
  o constant text := 'user-'||u::text;
  custom constant text := o||'-'||repeat('e',64);
  fp constant text := repeat('b',64);
  m constant text := 'seedance-2-6';
  base constant jsonb := '{"model":"seedance-2-6","prompt":"fixture","duration":5,"resolution":"720p",
    "size":"adaptive","omni_reference_task_type":"auto","tools":[{"type":"web_search"}],"output_format":"mp4","generate_audio":true,
    "watermark":false,"nsfw_check":false,"return_last_frame":false}';
  reference constant jsonb := base||'{"omni_reference_task_type":"reference"}';
  first_img constant jsonb := '[{"id":"i1","kind":"image","role":"first_frame","size":31457279}]';
  last_img constant jsonb := '[{"id":"i2","kind":"image","role":"last_frame"}]';
  audio constant jsonb := '[{"id":"a","kind":"audio","duration_ms":5000,"size":15728640}]';
  clip constant jsonb := '[{"id":"v","kind":"video","duration_ms":3250,"size":209715200,"codec":"avc1","fps":30}]';
  source_video constant jsonb := '[{"id":"v2","kind":"video","duration_ms":4250}]';
  full_refs jsonb;
  rid uuid;
  jid uuid;
  today date := (now() at time zone 'Asia/Shanghai')::date;
  r jsonb;
  params jsonb;
  item record;
  badges jsonb;
begin
  update public.profiles set role='admin' where id=u;
  update public.credit_accounts set balance=2000,total_spent=0,total_refunded=0 where user_id=u;
  assert not has_function_privilege('authenticated','public.begin_seedance26_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','execute');
  assert not has_function_privilege('anon','public.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert not has_function_privilege('authenticated','private.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert has_function_privilege('service_role','public.begin_seedance26_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','execute');
  assert has_function_privilege('service_role','public.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert exists(select from private.supplier_price_cards where slot=14 and model=m
    and tiers='{720P,1080P,4K,720P-input,1080P-input,4K-input}'::text[]);
  update private.supplier_price_cards set prices=null where model=m;

  -- Exercise the 30 images, 10 videos, 10 audio clips and both 30-second totals at once.
  select jsonb_agg(jsonb_build_object('id',i::text,'kind',case when i<=30 then 'image' when i<=40 then 'video' else 'audio' end)
    ||case when i>30 then '{"duration_ms":3000}'::jsonb else '{}'::jsonb end order by i)
    into full_refs from generate_series(1,50) i;
  for item in select * from (values
    ('720p',4,'auto','[]'::jsonb,22.5,27),
    ('720p',5,'auto','[]'::jsonb,28,34),
    ('720p',5,'reference',audio,28,34),
    ('1080p',5,'auto',first_img||last_img,69,83),
    ('4k',5,'auto','[]'::jsonb,112,179),
    ('720p',5,'reference',clip||audio,28,34),
    ('1080p',5,'extend',clip,68.5,82.5),
    ('4k',5,'reference',clip,113.5,182),
    ('720p',-1,'auto',source_video,114.5,137.5),
    ('720p',-1,'edit',source_video,114.5,137.5),
    ('4k',30,'reference',full_refs,825.5,1320.5)
  ) as cases(res,seconds,task,refs,estimate,hold)
  loop
    rid:=gen_random_uuid();
    params:=base||jsonb_build_object('resolution',item.res,'duration',item.seconds,'omni_reference_task_type',item.task);
    r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,params,item.refs);
    assert (r->>'ok')::boolean and (r#>>'{job,estimated_credits}')::numeric=item.estimate,r::text;
    assert (r#>>'{job,reserved_credits}')::numeric=item.hold and (r->>'balance')::numeric=2000-item.hold,r::text;
    assert r#>>'{job,pricing_profile,version}'='seedance26-gold-half-v1';
    assert r#>'{job,history_parameters}'=params and r#>'{job,reference_metadata}'=item.refs;
    perform public.apply_seedance26_job(o,rid,'submission_unknown');
    perform public.apply_seedance26_job(o,rid,'failed');
    r:=public.apply_seedance26_job(o,rid,'failed');
    assert r#>>'{job,billing_status}'='refunded' and (select balance from public.credit_accounts where user_id=u)=2000;
  end loop;

  for item in select * from (values
    (base||'{"duration":3}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"duration":31}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"resolution":"480p"}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"model":"seedance-2.5"}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"draft":true}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"draft_request_id":"test"}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (base||'{"api_key":"dummy"}','[]'::jsonb,'INVALID_VIDEO_INPUT'),
    (reference,'[]'::jsonb,'VIDEO_TASK_CONSTRAINT'),
    (base,source_video,'VIDEO_TASK_CONSTRAINT'),
    (base||'{"duration":-1}',clip,'VIDEO_TASK_CONSTRAINT'),
    (base||'{"duration":-1,"omni_reference_task_type":"edit"}',audio,'VIDEO_TASK_CONSTRAINT'),
    (base||'{"omni_reference_task_type":"extend","size":"16:9"}',clip,'VIDEO_TASK_CONSTRAINT'),
    (base,last_img,'VIDEO_REFERENCE_ROLE'),
    (base,first_img||audio,'VIDEO_TASK_CONSTRAINT'),
    (reference,first_img||clip,'VIDEO_TASK_CONSTRAINT'),
    (base||'{"size":"1:1"}',first_img,'VIDEO_TASK_CONSTRAINT'),
    (base,first_img||first_img,'VIDEO_REFERENCE_INVALID'),
    (base,'[{"id":"i","kind":"image","size":31457280}]','VIDEO_REFERENCE_SIZE'),
    (base,'[{"id":"a","kind":"audio","duration_ms":1999}]','VIDEO_REFERENCE_DURATION'),
    (reference,clip||'[{"id":"long","kind":"video","duration_ms":27000}]','VIDEO_REFERENCE_DURATION'),
    (reference,audio||'[{"id":"long","kind":"audio","duration_ms":26000}]','VIDEO_REFERENCE_DURATION'),
    (reference,(full_refs-49)||first_img,'VIDEO_REFERENCE_COUNT')
  ) as cases(args,refs,err)
  loop
    r:=public.begin_seedance26_job(o,u,gen_random_uuid(),'platform','generate',fp,item.args,item.refs);
    assert r->>'code'=item.err,r::text;
  end loop;

  -- Reviews preserve validated metadata but never hold credits or enter generation history.
  rid:=gen_random_uuid();
  r:=public.begin_seedance26_job(o,u,rid,'platform','asset_review',fp,jsonb_build_object('model',m),clip);
  assert r#>>'{job,billing_status}'='not_applicable' and r#>>'{job,history_parameters}' is null,r::text;
  assert public.apply_seedance26_job(o,rid,'completed',p_assets=>'[]')->>'code'='VIDEO_BAD_ASSET';
  r:=public.apply_seedance26_job(o,rid,'completed',p_assets=>'[{"status":"Active","asset_url":"asset://reviewed_video"}]');
  assert r#>>'{job,status}'='completed' and r#>>'{job,asset_results,0,codec}'='avc1' and r#>>'{job,asset_results,0,id}'='v';
  assert (select balance from public.credit_accounts where user_id=u)=2000;

  -- Polling via the old entry point must not mistake a hold for the final charge.
  rid:=gen_random_uuid();
  r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,base,'[]');
  jid:=(r#>>'{job,id}')::uuid;
  assert public.begin_seedance26_job(o,u,rid,'platform','generate',repeat('a',64),base,'[]')->>'code'='VIDEO_REQUEST_CONFLICT';
  assert public.apply_seedance26_job(custom,rid,'failed')->>'code'='VIDEO_NOT_FOUND';
  assert public.apply_seedance25_job(o,rid,'completed')->>'code'='VIDEO_NOT_FOUND';
  perform public.apply_seedance26_job(o,rid,'submitted','task_seedance26_fixture');
  r:=public.apply_video_job(o,rid,'completed');
  assert (r->>'billing_pending')::boolean and r#>>'{job,billing_status}'='awaiting_provider';
  r:=public.apply_seedance26_job(o,rid,'failed');
  assert r#>>'{job,billing_status}'='awaiting_provider';
  assert public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>-1)->>'code'='VIDEO_BILLING_INVALID';
  r:=public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>0.08,p_tokens=>234);
  assert (r#>>'{job,charged_credits}')::numeric=2 and (r->>'balance')::numeric=1998;
  perform public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>1);
  perform public.apply_seedance26_job(o,rid,'failed');
  assert (select count(*)=3 and sum(delta)=-2 from public.credit_transactions where video_job_id=jid);
  assert exists(select from private.model_health_events where model=m and source='platform' and outcome='success' and request_id=rid);
  r:=public.get_admin_music_overview(today,today,'seedance26-test',100);
  assert exists(select from jsonb_array_elements(r->'video_jobs') x where x->>'model'=m and x->>'billing_unit'='actual_cost'
    and (x->>'charged_credits')::numeric=2 and (x->>'provider_cost_usd')::numeric=.08 and (x->>'completion_tokens')::integer=234);

  -- Labels are independent from pauses, which affect only platform requests.
  badges:=public.get_model_badges();
  badges:=public.update_model_badges(u,(badges->>'revision')::bigint,(badges->'badges')||jsonb_build_object(m,'new'));
  assert public.get_model_badges()->'badges'->>m='new';
  badges:=public.update_model_badges(u,(badges->>'revision')::bigint,(badges->'badges')||jsonb_build_object(m,''));
  assert public.get_model_badges()->'badges'->>m='';
  assert public.set_model_pause(u,m,true)->>'paused'='true';
  rid:=gen_random_uuid();
  begin
    perform public.begin_seedance26_job(o,u,rid,'platform','generate',fp,base,'[]');
    raise exception 'Seedance 2.6 platform request bypassed pause';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  assert not exists(select from public.video_jobs where request_id=rid);
  r:=public.begin_seedance26_job(custom,u,rid,'own_key','generate',fp,base,'[]');
  assert (r#>>'{job,reserved_credits}')::numeric=0;
  r:=public.apply_seedance26_job(custom,rid,'completed',p_cost_usd=>1);
  assert r#>>'{job,billing_status}'='not_applicable' and (r#>>'{job,charged_credits}')::numeric=0;
  assert (select balance from public.credit_accounts where user_id=u)=1998;
  assert public.set_model_pause(u,m,false)->>'paused'='false';

  -- A complete live card changes only new quotes. Retries retain the quote and first actual charge.
  assert private.read_video_prices(m,'{"success":true,"data":{"model_name":"seedance-2-6","billing_type":"per_second",
    "resolution_paid_prices":{"720P":0.1}}}') is null;
  update private.supplier_price_cards set prices=private.read_video_prices(m,
    '{"success":true,"data":{"model_name":"seedance-2-6","billing_type":"per_second","resolution_paid_prices":{
      "720P":0.1,"1080P":0.2,"4K":0.3,"720P-input":0.08,"1080P-input":0.15,"4K-input":0.25}}}') where model=m;
  assert (public.get_supplier_prices()#>>'{video,seedance-2-6,720P-input}')::numeric=0.08;
  update public.credit_accounts set balance=23.5 where user_id=u;
  rid:=gen_random_uuid();
  r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,reference,clip);
  assert (r#>>'{job,estimated_credits}')::numeric=15 and (r#>>'{job,reserved_credits}')::numeric=18;
  update private.supplier_price_cards set prices='{"720P-input":0.5}' where model=m;
  r:=public.begin_seedance26_job(o,u,rid,'platform','generate',fp,reference,clip);
  assert (r->>'existing')::boolean and (r#>>'{job,pricing_profile,output_usd_per_second}')::numeric=0.08;
  r:=public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>1.1,p_tokens=>100);
  assert r#>>'{job,billing_status}'='awaiting_balance' and (r->>'required_credits')::numeric=1;
  assert public.begin_seedance26_job(o,u,gen_random_uuid(),'platform','generate',fp,base,'[]')->>'code'='VIDEO_UNSETTLED_BALANCE';
  update public.credit_accounts set balance=balance+1.5 where user_id=u;
  r:=public.apply_seedance26_job(o,rid,'completed',p_cost_usd=>1,p_tokens=>1);
  assert (r#>>'{job,charged_credits}')::numeric=24.5 and (r->>'balance')::numeric=0.5 and r#>>'{job,completion_tokens}'='100';
end;
$$;
rollback;
