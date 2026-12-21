-- Isolated fixtures. No outside provider or storage access.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  u uuid := gen_random_uuid();
  owner constant text := 'user-'||u;
  peer uuid := gen_random_uuid();
  fp constant text := repeat('a',64);
  model_id constant text := 'doubao-seed-tts-3.0';
  today date := (now() at time zone 'Asia/Shanghai')::date;
  acl text;
  fn text;
  rid uuid;
  jid uuid;
  sample record;
  balance_now numeric := 100;
  initial jsonb;
  reported jsonb;
  r jsonb;
  n integer;
begin
  foreach fn in array array['begin_seed_tts_job(text,uuid,uuid,text,integer,numeric)',
                            'finish_seed_tts_job(text,uuid,boolean,text)'] loop
    foreach acl in array array['anon','authenticated'] loop
      assert not has_function_privilege(acl,'public.'||fn,'execute');
      assert not has_function_privilege(acl,'private.'||fn,'execute');
    end loop;
    assert has_function_privilege('service_role','public.'||fn,'execute');
    assert has_function_privilege('service_role','private.'||fn,'execute');
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.invalid',now()),(peer,peer||'@example.invalid',null);
  perform public.ensure_signup_bonus(u);
  update public.credit_accounts set balance=balance_now where user_id=u;
  initial := public.get_admin_seed_audio_overview(today,today)->'metrics';

  rid := gen_random_uuid();
  r := public.begin_seed_tts_job('guest-fixture',null,rid,fp,1,0.5);
  assert r->>'code'='AUTH_REQUIRED';
  r := public.begin_seed_tts_job('user-'||peer,u,rid,fp,1,0.5);
  assert r->>'code'='AUTH_REQUIRED';
  r := public.begin_seed_tts_job('user-'||peer,peer,rid,fp,1,0.5);
  assert r->>'code'='EMAIL_UNVERIFIED';
  update public.profiles set status='frozen' where id=u;
  r := public.begin_seed_tts_job(owner,u,rid,fp,1,0.5);
  assert r->>'code'='ACCOUNT_FROZEN';
  update public.profiles set status='active' where id=u;

  foreach n in array array[null::integer,0,-1,20001] loop
    r := public.begin_seed_tts_job(owner,u,rid,fp,n,0.5);
    assert r->>'code'='INVALID_AUDIO_INPUT';
  end loop;
  r := public.begin_seed_tts_job(owner,u,rid,'bad hash',1,0.5);
  assert r->>'code'='INVALID_AUDIO_INPUT';
  r := public.begin_seed_tts_job(owner,u,rid,fp,10000,33.5);
  assert r->>'code'='AUDIO_QUOTE_CHANGED' and (r->>'reserved_credits')::numeric=4.75;
  r := public.begin_seed_tts_job(owner,u,rid,fp,10000,null);
  assert r->>'code'='AUDIO_QUOTE_CHANGED';
  assert not exists(select from public.seed_audio_jobs where request_id=rid);
  assert (select balance=balance_now from public.credit_accounts where user_id=u);

  -- Exact and just-over boundaries, with no exchange-rate multiplier.
  for sample in select * from (values
      (1,0.05),(1055,0.5),(1056,0.55),(9500,4.5),(9501,4.55),(10000,4.75),(20000,9.5)
    ) expected(characters,price) loop
    rid := gen_random_uuid();
    set local role service_role;
    r := public.begin_seed_tts_job(owner,u,rid,fp,sample.characters,sample.price);
    assert r->>'ok'='true' and r->>'existing'='false',r::text;
    assert r#>>'{job,model}'=model_id and r#>>'{job,task_type}'='tts' and r#>>'{job,price_kind}'='tts';
    assert r#>>'{job,billing_mode}'='platform' and r#>>'{job,billing_status}'='reserved';
    assert (r#>>'{job,pricing_profile,characters}')::integer=sample.characters;
    assert (r#>>'{job,pricing_profile,provider_cost_cny}')::numeric=sample.characters*0.00015;
    assert not ((r#>'{job,pricing_profile}') ? 'usd_cny');
    jid := (r#>>'{job,id}')::uuid;
    balance_now := balance_now-sample.price;
    assert (r->>'balance')::numeric=balance_now;
    r := public.begin_seed_tts_job(owner,u,rid,fp,sample.characters,999);
    assert r->>'existing'='true' and (r#>>'{job,reserved_credits}')::numeric=sample.price;
    r := public.begin_seed_tts_job(owner,u,rid,repeat('b',64),sample.characters,sample.price);
    assert r->>'code'='AUDIO_REQUEST_CONFLICT';
    r := public.begin_seed_tts_job(owner,u,rid,fp,case when sample.characters=1 then 2 else 1 end,sample.price);
    assert r->>'code'='AUDIO_REQUEST_CONFLICT';
    r := public.finish_seed_tts_job('user-'||peer,rid,true);
    assert r->>'code'='AUDIO_JOB_NOT_FOUND';
    r := public.apply_seed_audio_job(owner,rid,'failed');
    assert r->>'code'='AUDIO_JOB_NOT_FOUND';
    r := public.finish_seed_tts_job(owner,rid,false,'SEED_TTS_TIMEOUT');
    assert r#>>'{job,status}'='submitting' and r#>>'{job,billing_status}'='reserved';
    r := public.finish_seed_tts_job(owner,rid,true);
    assert r#>>'{job,status}'='completed' and r#>>'{job,billing_status}'='settled',r::text;
    assert (r#>>'{job,charged_credits}')::numeric=sample.price and (r->>'balance')::numeric=balance_now;
    perform public.finish_seed_tts_job(owner,rid,true);
    r := public.finish_seed_tts_job(owner,rid,false,'SEED_TTS_FAILED');
    assert r#>>'{job,billing_status}'='settled';
    reset role;
    assert (select count(*)=2 and count(*) filter(where type='spend')=1 and sum(delta)=-sample.price
              from public.credit_transactions where seed_audio_job_id=jid);
    assert (select balance=balance_now from public.credit_accounts where user_id=u);
  end loop;

  reported := public.get_admin_seed_audio_overview(today,today,rid::text);
  assert (reported#>>'{metrics,credits}')::numeric-(initial->>'credits')::numeric=100-balance_now;
  assert (reported#>>'{metrics,completed}')::bigint-(initial->>'completed')::bigint=7;
  assert reported#>>'{jobs,0,model}'=model_id and reported#>>'{jobs,0,price_kind}'='tts';
  assert (reported#>>'{jobs,0,characters}')::integer=20000;
  assert (reported#>>'{metrics,characters}')::bigint-(initial->>'characters')::bigint=51113;
  assert not ((reported#>'{jobs,0}') ? 'pricing_profile');
  assert exists(select from jsonb_array_elements(reported->'modes') m where m->>'price_kind'='tts');

  -- Failures, including timed-out submissions and a later race to succeed,
  -- release each reservation once and record a machine code only.
  for sample in select * from (values
      ('SEED_TTS_TIMEOUT',true,'SEED_TTS_TIMEOUT'),
      ('SEED_TTS_PROVIDER_TIMEOUT',false,'SEED_TTS_PROVIDER_TIMEOUT'),
      ('SEED_TTS_FAILED',false,'SEED_TTS_FAILED'),
      ('raw text from a provider',false,'SEED_TTS_FAILED')
    ) expected(reason,stale,stored_code) loop
    rid := gen_random_uuid();
    r := public.begin_seed_tts_job(owner,u,rid,fp,10000,4.75);
    jid := (r#>>'{job,id}')::uuid;
    if sample.stale then update public.seed_audio_jobs set created_at=now()-interval '16 minutes' where id=jid; end if;
    r := public.finish_seed_tts_job(owner,rid,false,sample.reason);
    assert r#>>'{job,status}'='failed' and r#>>'{job,error_code}'=sample.stored_code;
    assert (r->>'balance')::numeric=balance_now;
    assert (select outcome=case when sample.stored_code='SEED_TTS_PROVIDER_TIMEOUT' then 'upstream' else 'unknown' end
            from private.model_health_events where request_id=rid and model=model_id);
    reported := public.get_admin_seed_audio_overview(today,today,rid::text);
    assert (reported#>>'{jobs,0,characters}')::integer=10000 and (reported#>>'{jobs,0,charged_credits}')::numeric=0;
    assert (reported#>>'{metrics,characters}')::bigint-(initial->>'characters')::bigint=51113;
    perform public.finish_seed_tts_job(owner,rid,false,sample.reason);
    r := public.finish_seed_tts_job(owner,rid,true);
    assert r#>>'{job,billing_status}'='refunded';
    assert (select count(*)=2 and count(*) filter(where type='refund')=1 and sum(delta)=0
              from public.credit_transactions where seed_audio_job_id=jid);
    assert (select balance=balance_now from public.credit_accounts where user_id=u);
  end loop;

  -- Old minute-priced jobs still run, and a TTS callback cannot claim them.
  rid := gen_random_uuid();
  perform public.begin_seed_audio_job(owner,u,rid,'platform','generate',fp,'text',5000,'text',0.30);
  r := public.begin_seed_tts_job(owner,u,rid,fp,1,0.5);
  assert r->>'code'='AUDIO_REQUEST_CONFLICT';
  r := public.finish_seed_tts_job(owner,rid,true);
  assert r->>'code'='AUDIO_JOB_NOT_FOUND';
  r := public.apply_seed_audio_job(owner,rid,'completed',null,null,null,60000);
  assert (r#>>'{job,charged_credits}')::numeric=3.35;
  balance_now := balance_now-3.35;

  update public.profiles set role='admin' where id=u;
  assert public.set_model_pause(u,model_id,true)->>'ok'='true';
  rid := gen_random_uuid();
  begin
    perform public.begin_seed_tts_job(owner,u,rid,fp,10000,4.75);
    raise exception 'Pause was ignored';
  exception when sqlstate 'PT423' then null;
  end;
  assert (select balance=balance_now from public.credit_accounts where user_id=u);
  assert public.set_model_pause(u,model_id,false)->>'ok'='true';
  update public.credit_accounts set balance=4.74 where user_id=u;
  r := public.begin_seed_tts_job(owner,u,rid,fp,10000,4.75);
  assert r->>'code'='INSUFFICIENT_CREDITS';
  assert not exists(select from public.seed_audio_jobs where request_id=rid);
end;
$$;
rollback;
