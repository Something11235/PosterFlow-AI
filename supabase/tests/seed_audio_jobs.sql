-- Run against the migrated database in a transaction; create no lasting jobs.
begin;
do $$
declare
  uid uuid:=gen_random_uuid();
  own text:='user-'||uid;
  rid uuid;
  response jsonb;
  initial_balance numeric:=300;
  pricing record;
begin
  insert into auth.users(id,email,email_confirmed_at) values(uid,uid||'@example.invalid',now());
  insert into public.profiles(id,username,status) values(uid,'audio-'||uid,'active') on conflict(id) do nothing;
  insert into public.credit_accounts(user_id,balance) values(uid,initial_balance)
    on conflict(user_id) do update set balance=excluded.balance;
  -- Reserve using each input estimate, settle using actual usage, and keep the first quote on retries.
  for pricing in select * from (values
    ('generate','text',5000,'text',0.30,3.35),('generate','reference',28000,'text',1.55,3.35),
    ('generate','reference-video',10000,'media',3.35,19.90),('dubbing','dubbing',30000,'media',6.65,13.30),
    ('separate','separate',120000,'stems',2.25,1.15)) as p(task,kind,ms,basis,held,one_minute) loop
    rid:=gen_random_uuid();
    response:=public.begin_seed_audio_job(own,uid,rid,'platform',pricing.task,repeat('a',64),pricing.kind,pricing.ms,pricing.basis,pricing.held);
    assert (response->>'ok')::boolean and (response->'job'->>'reserved_credits')::numeric=pricing.held;
    assert (response->'job'->'pricing_profile'->>'estimated_duration_ms')::bigint=pricing.ms;
    assert response->'job'->'pricing_profile'->>'estimate_source'=pricing.basis;
    assert (select balance=initial_balance-pricing.held from public.credit_accounts where user_id=uid);
    response:=public.begin_seed_audio_job(own,uid,rid,'platform',pricing.task,repeat('a',64),pricing.kind,pricing.ms+1000,pricing.basis,999);
    assert (response->>'existing')::boolean;
    response:=public.begin_seed_audio_job(own,uid,rid,'platform',pricing.task,repeat('b',64),pricing.kind,pricing.ms,pricing.basis,pricing.held);
    assert response->>'code'='AUDIO_REQUEST_CONFLICT';
    perform public.apply_seed_audio_job(own,rid,'submitted','task_'||rid);
    response:=public.apply_seed_audio_job(own,rid,'completed');
    assert (response->>'billing_pending')::boolean;
    response:=public.apply_seed_audio_job(own,rid,'failed');
    assert (response->'job'->>'billing_status')='reserved';
    response:=public.apply_seed_audio_job(own,rid,'completed',null,null,null,60000);
    assert response->'job'->>'billing_status'='settled' and (response->'job'->>'charged_credits')::numeric=pricing.one_minute;
    response:=public.apply_seed_audio_job(own,rid,'completed',null,null,12,60000);
    assert (response->'job'->>'charged_credits')::numeric=pricing.one_minute;
    initial_balance:=initial_balance-pricing.one_minute;
    assert (select balance=initial_balance from public.credit_accounts where user_id=uid);
  end loop;
  rid:=gen_random_uuid();
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','dubbing',repeat('c',64),'dubbing',10000,'media',2.25);
  perform public.apply_seed_audio_job(own,rid,'submission_unknown');
  update public.seed_audio_jobs set last_checked_at=null where owner_scope=own and request_id=rid;
  response:=public.apply_seed_audio_job(own,rid,'checked');
  assert response->'job'->>'last_checked_at' is not null and response->'job'->>'status'='submission_unknown';
  assert (select balance=initial_balance-2.25 from public.credit_accounts where user_id=uid);
  perform public.apply_seed_audio_job(own,rid,'failed',null,'UPSTREAM_DECLINED');
  perform public.apply_seed_audio_job(own,rid,'failed');
  assert (select balance=initial_balance from public.credit_accounts where user_id=uid);
  rid:=gen_random_uuid();
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','separate',repeat('d',64),'separate',30000,'stems',0.60);
  response:=public.apply_seed_audio_job(own,rid,'completed',null,null,0.38,360000);
  assert response->'job'->>'billing_status'='settled' and (response->'job'->>'charged_credits')::numeric=8.4;
  initial_balance:=initial_balance-8.4;
  rid:=gen_random_uuid();
  perform public.begin_seed_audio_job('guest-opaque',null,rid,'own_key','separate',repeat('e',64),'separate',null,null,null);
  response:=public.apply_seed_audio_job(own,rid,'completed');
  assert response->>'code'='AUDIO_JOB_NOT_FOUND';
  response:=public.apply_seed_audio_job('guest-opaque',rid,'completed');
  assert response->'job'->>'billing_status'='not_applicable' and (response->'job'->>'charged_credits')::numeric=0;
  -- An in-flight job created under the older maximum-hold policy keeps its price and reserve.
  rid:=gen_random_uuid();
  insert into public.seed_audio_jobs(owner_scope,user_id,request_id,request_fingerprint,billing_mode,billing_status,task_type,price_kind,pricing_profile,reserved_credits)
    values(own,uid,rid,repeat('b',64),'platform','reserved','generate','reference-video',
           '{"version":1,"usd_per_minute":0.90,"usd_cny":7,"credit_cny":0.38,"markup":1.2,"max_billable_minutes":6}',119.5);
  update public.credit_accounts set balance=balance-119.5 where user_id=uid;
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('b',64),'reference-video',10000,'media',3.35);
  assert (response->>'existing')::boolean and (response->'job'->>'reserved_credits')::numeric=119.5;
  response:=public.apply_seed_audio_job(own,rid,'completed',null,null,null,10000);
  assert (response->'job'->>'charged_credits')::numeric=3.5;
  initial_balance:=initial_balance-3.5;
  assert (select balance=initial_balance from public.credit_accounts where user_id=uid);
  -- No input, an inconsistent estimate, or a price mismatch cannot freeze credits or create a job.
  rid:=gen_random_uuid();
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('f',64),'reference-video',null,null,null);
  assert response->>'code'='INVALID_AUDIO_ESTIMATE';
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('f',64),'reference-video',10000,'text',3.5);
  assert response->>'code'='INVALID_AUDIO_ESTIMATE';
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('f',64),'reference-video',10000,'media',119.5);
  assert response->>'code'='AUDIO_QUOTE_CHANGED' and (response->>'reserved_credits')::numeric=3.35;
  assert not exists(select from public.seed_audio_jobs where owner_scope=own and request_id=rid);
  assert (select balance=initial_balance from public.credit_accounts where user_id=uid);
  -- A user with the exact short-clip quote can submit and recover the full hold after failure.
  update public.credit_accounts set balance=3.35 where user_id=uid;
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('f',64),'reference-video',10000,'media',3.35);
  assert (response->>'ok')::boolean and (select balance=0 from public.credit_accounts where user_id=uid);
  perform public.apply_seed_audio_job(own,rid,'failed');
  assert (select balance=3.35 from public.credit_accounts where user_id=uid);
  update public.credit_accounts set balance=20 where user_id=uid;
  rid:=gen_random_uuid();
  response:=public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('f',64),'reference-video',66000,'media',21.9);
  assert response->>'code'='INSUFFICIENT_CREDITS';
  perform public.begin_seed_audio_job(own,uid,rid,'platform','generate',repeat('f',64),'text',360000,'text',19.9);
  response:=public.apply_seed_audio_job(own,rid,'completed',null,null,1,null);
  assert response->'job'->>'billing_status'='awaiting_balance';
  perform public.apply_seed_audio_job(own,rid,'failed');
  update public.credit_accounts set balance=10 where user_id=uid;
  response:=public.apply_seed_audio_job(own,rid,'completed',null,null,12,null);
  assert (response->'job'->>'charged_credits')::numeric=22.15;
  assert (select balance=7.75 from public.credit_accounts where user_id=uid);
  assert not has_function_privilege('anon','public.begin_seed_audio_job(text,uuid,uuid,text,text,text,text,bigint,text,numeric)','execute');
  assert not has_table_privilege('authenticated','public.seed_audio_voices','select');
  assert not has_table_privilege('anon','public.seed_audio_jobs','insert');
  assert has_function_privilege('service_role','public.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint)','execute');
end;
$$;
rollback;
