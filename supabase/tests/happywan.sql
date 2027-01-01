-- Run against an isolated migrated database. No provider calls or persistent fixtures.
begin;
insert into auth.users(id,email,email_confirmed_at)
values('a4310000-0000-4000-8000-000000000001','happywan-test@example.invalid',now());
select public.ensure_signup_bonus('a4310000-0000-4000-8000-000000000001');
update public.credit_accounts set balance=2000 where user_id='a4310000-0000-4000-8000-000000000001';

do $$
declare
  u constant uuid := 'a4310000-0000-4000-8000-000000000001';
  owner constant text := 'user-'||u::text;
  own_key constant text := owner||'-'||repeat('c',64);
  fp constant text := repeat('a',64);
  base constant jsonb := '{"model":"happywan","prompt":"local fixture","duration":5,"resolution":"720p","aspect_ratio":"adaptive","omni_reference_task_type":"auto","audio":true,"return_last_frame":false,"watermark":false,"nsfw_check":false}';
  two_media constant jsonb := '[{"kind":"video","id":"v","duration_ms":2500},{"kind":"audio","id":"a","duration_ms":14500},{"kind":"image","id":"i"}]';
  params jsonb; refs jsonb; result jsonb; snapshot jsonb; item record; rid uuid; test_job_id uuid; api_signature text;
begin
  -- Whole, fractional and auto durations; for Prime the two Gold rate columns are independent.
  for item in select * from (values
    ('happywan','480p',5,2500,7.5,9),('happywan','720p',5,2500,14.5,17.5),('happywan','1080p',5,2500,28.5,34.5),
    ('happywan-prime','480p',5,2500,9.5,11.5),('happywan-prime','720p',5,2500,18.5,22.5),('happywan-prime','1080p',5,2500,37,44.5),
    ('happywan','1080p',-1,45000,341.5,410),('happywan-prime','1080p',-1,45000,409.5,491.5),
    ('happywan','720p',5,0,9.5,11.5),('happywan-prime','720p',5,0,14.5,17.5)
  ) as cases(model,res,seconds,ms,est,reserve)
  loop
    params := base||jsonb_build_object('model',item.model,'resolution',item.res,'duration',item.seconds);
    refs := case when item.ms=0 then two_media-0 else jsonb_set(two_media,'{0,duration_ms}',to_jsonb(item.ms)) end;
    rid := gen_random_uuid();
    result := public.begin_happywan_job(owner,u,rid,'platform','generate',fp,params,refs);
    assert (result->>'ok')::boolean and (result#>>'{job,estimated_credits}')::numeric=item.est,result::text;
    assert (result#>>'{job,reserved_credits}')::numeric=item.reserve,result::text;
    assert (result#>>'{job,reference_duration_ms}')::integer=item.ms and (result#>'{job,history_parameters}')=params;
    assert result#>>'{job,pricing_profile,version}'='happywan-gold-usd-half-v1';
    assert (result#>>'{job,pricing_profile,estimated_output_seconds}')::integer=case item.seconds when -1 then 45 else item.seconds end;
    result := public.apply_happywan_job(owner,rid,'submission_unknown');
    assert result#>>'{job,billing_status}'='reserved',result::text;
    perform public.apply_happywan_job(owner,rid,'failed');
    result := public.apply_happywan_job(owner,rid,'failed');
    assert result#>>'{job,billing_status}'='refunded' and (select balance from public.credit_accounts where user_id=u)=2000;
  end loop;

  -- Durations and object boundaries are enforced before any charge; old models cannot use the new RPC.
  for item in select * from (values
    ('{"model":"wan3.0-video"}'::jsonb,'[]'::jsonb),('{"duration":46}','[]'),('{"duration":1}','[]'),
    ('{"resolution":"4k"}','[]'),('{"duration":3.5}','[]'),('{"omni_reference_task_type":"edit"}',two_media),
    ('{"omni_reference_task_type":"extend"}','[]'),('{"aspect_ratio":"21:9","omni_reference_task_type":"edit","duration":-1}',two_media),
    ('{}','[{"id":"v","kind":"video"}]'),('{}','[{"id":"v","kind":"video","duration_ms":45001}]'),
    ('{}','[{"id":"a","kind":"audio","duration_ms":40000},{"id":"b","kind":"audio","duration_ms":8000}]'),
    ('{}','[{"id":"doc","kind":"document"}]'),('{"private_key":"invalid"}','[]')
  ) as cases(extra,media) loop
    result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','generate',fp,base||item.extra,item.media);
    assert result->>'ok'='false',result::text;
  end loop;
  result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','asset_review',fp,base,'[]');
  assert result->>'ok'='false';
  result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','generate',fp,base,
    (select jsonb_agg(jsonb_build_object('id',x,'kind','image')) from (select i::text as x from generate_series(1,51) i) as images));
  assert result->>'code'='VIDEO_REFERENCE_COUNT';
  assert (select balance from public.credit_accounts where user_id=u)=2000;

  -- Three in-flight requests are permitted per user; a fourth cannot reserve more funds.
  for i in 1..3 loop
    result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','generate',fp,base,'[]');
    assert result->>'ok'='true';
  end loop;
  result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','generate',fp,base,'[]');
  assert result->>'code'='VIDEO_QUEUE_FULL' and (select balance from public.credit_accounts where user_id=u)=1965.5;
  for rid in select request_id from public.video_jobs where user_id=u and status='submitting' loop
    perform public.apply_happywan_job(owner,rid,'rejected');
  end loop;
  assert (select balance from public.credit_accounts where user_id=u)=2000;

  -- A valid combined 50 images + 10 videos + 10 sounds can exceed the legacy 50-row metadata bound.
  select jsonb_agg(jsonb_build_object('id',i::text,'kind',case when i<=50 then 'image' when i<=60 then 'video' else 'audio' end)
         ||case when i>50 then '{"duration_ms":2000}'::jsonb else '{}' end)
  into refs from generate_series(1,70) i;
  rid := gen_random_uuid();
  result := public.begin_happywan_job(owner,u,rid,'platform','generate',fp,base||'{"generation_type":"reference"}',refs);
  assert (result->>'ok')::boolean and jsonb_array_length(result#>'{job,reference_metadata}')=70,result::text;
  perform public.apply_happywan_job(owner,rid,'rejected');

  rid := gen_random_uuid();
  params := base||'{"model":"happywan-prime","omni_reference_task_type":"edit","duration":-1}'::jsonb;
  result := public.begin_happywan_job(owner,u,rid,'platform','generate',fp,params,two_media);
  test_job_id := (result#>>'{job,id}')::uuid;
  snapshot := result#>'{job,pricing_profile}';
  result := public.begin_happywan_job(owner,u,rid,'platform','generate',fp,params,two_media);
  assert result->>'existing'='true' and result#>'{job,pricing_profile}'=snapshot and (select count(*) from public.credit_transactions where video_job_id=test_job_id and type='reserve')=1;
  result := public.begin_happywan_job(owner,u,rid,'platform','generate',repeat('b',64),params,two_media);
  assert result->>'code'='VIDEO_REQUEST_CONFLICT';
  result := public.apply_happywan_job('user-other',rid,'completed',null,null,'[]',1,0);
  assert result->>'code'='VIDEO_NOT_FOUND';
  result := public.apply_happywan_job(owner,rid,null,null,null,'[]',1,0);
  assert result->>'code'='INVALID_VIDEO_EVENT';
  result := public.apply_happywan_job(owner,rid,'completed');
  assert result#>>'{job,billing_status}'='awaiting_provider';
  result := public.apply_happywan_job(owner,rid,'completed',null,null,'[]',-0.8,0);
  assert result->>'code'='VIDEO_BILLING_INVALID';
  result := public.apply_happywan_job(owner,rid,'completed',null,null,'[]',0.8357,13500);
  assert result#>>'{job,billing_status}'='settled' and (result#>>'{job,charged_credits}')::numeric=18.5 and result#>'{job,pricing_profile}'=snapshot,result::text;
  perform public.apply_happywan_job(owner,rid,'completed',null,null,'[]',1000,0);
  assert (select balance from public.credit_accounts where user_id=u)=1981.5;
  assert (select count(*) from public.credit_transactions where video_job_id=test_job_id and type='spend')=1;
  assert exists(select from jsonb_array_elements(private.get_admin_music_overview(current_date-1,current_date+1,'happywan-test@example.invalid',100)->'video_jobs') j
       where j->>'request_id'=rid::text and j->>'billing_unit'='actual_cost');

  rid := gen_random_uuid();
  result := public.begin_happywan_job(own_key,u,rid,'own_key','generate',fp,base,'[]');
  assert (result#>>'{job,reserved_credits}')::numeric=0;
  result := public.apply_happywan_job(own_key,rid,'completed');
  assert result#>>'{job,billing_status}'='not_applicable' and (result#>>'{job,charged_credits}')::numeric=0;
  assert (select balance from public.credit_accounts where user_id=u)=1981.5;

  update public.credit_accounts set balance=16 where user_id=u;
  rid := gen_random_uuid();
  result := public.begin_happywan_job(owner,u,rid,'platform','generate',fp,base,'[]');
  assert (result#>>'{job,reserved_credits}')::numeric=11.5,result::text;
  result := public.apply_happywan_job(owner,rid,'completed',null,null,'[]',1,0);
  assert result#>>'{job,billing_status}'='awaiting_balance' and (result->>'required_credits')::numeric=6.5,result::text;
  result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','generate',fp,base,'[]');
  assert result->>'code'='VIDEO_UNSETTLED_BALANCE';
  result := public.apply_happywan_job(owner,rid,'failed');
  assert result->>'code'='VIDEO_ALREADY_GENERATED';
  update public.credit_accounts set balance=balance+10 where user_id=u;
  result := public.apply_happywan_job(owner,rid,'completed',null,null,'[]',9,0);
  assert result#>>'{job,billing_status}'='settled' and (result#>>'{job,charged_credits}')::numeric=22.5 and (result->>'balance')::numeric=3.5;
  result := public.begin_happywan_job(owner,u,gen_random_uuid(),'platform','generate',fp,base,'[]');
  assert result->>'code'='CREDITS_INSUFFICIENT';
  assert not has_function_privilege('authenticated','private.happywan_charge(numeric,jsonb)','execute');
  foreach api_signature in array array['begin_happywan_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','apply_happywan_job(text,uuid,text,text,text,jsonb,numeric,bigint)']
  loop
    assert not has_function_privilege('anon','public.'||api_signature,'execute') and not has_function_privilege('authenticated','public.'||api_signature,'execute');
    assert not has_function_privilege('anon','private.'||api_signature,'execute') and not has_function_privilege('authenticated','private.'||api_signature,'execute');
    assert has_function_privilege('service_role','public.'||api_signature,'execute') and has_function_privilege('service_role','private.'||api_signature,'execute');
  end loop;
end;
$$;
rollback;
