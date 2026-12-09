begin;
insert into auth.users(id,email,email_confirmed_at)
values ('4ead3000-0000-4000-8000-000000000001','nano3-test@example.invalid',now());
select public.ensure_signup_bonus('4ead3000-0000-4000-8000-000000000001');
update public.credit_accounts set balance=100 where user_id='4ead3000-0000-4000-8000-000000000001';

do $$
declare
  u constant uuid := '4ead3000-0000-4000-8000-000000000001';
  owner constant text := 'user-'||u::text;
  model_id constant text := 'gemini-nano-banana-3';
  old_model constant text := 'gemini-nano-banana-2.1';
  fingerprint constant text := repeat('c',64);
  r jsonb; invalid record; rid uuid; gen uuid; token uuid; tier text; unit numeric; balance_before numeric;
  n integer; refs integer; actual integer; keys jsonb; owner_mode text; key_scope text;
begin
  -- Validate every advertised count at all three prices, including >8 references.
  foreach tier in array array['1K','2K','4K'] loop
    unit := case tier when '1K' then 1 when '2K' then 1.5 else 2 end;
    foreach refs in array array[0,8,9,14] loop
      assert private.image_tier_cost(model_id,tier,refs)=unit;
      assert private.image_tier_cost(old_model,tier,least(refs,8))=unit;
      for n in 1..4 loop
        rid := gen_random_uuid(); token := gen_random_uuid();
        select balance into balance_before from public.credit_accounts where user_id=u;
        r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,n,fingerprint,'fixture',refs,tier);
        assert r->>'ok'='true' and r->>'existing'='false',r::text;
        assert (r#>>'{job,unit_credit_cost}')::numeric=unit and (r#>>'{job,reference_count}')::integer=refs
          and r#>>'{job,pricing_resolution}'=tier and r#>>'{job,pricing_policy_version}'='3';
        gen := (r#>>'{job,generation_job_id}')::uuid;
        assert (select reserved_credits=n*unit and model=model_id and (metadata->>'model_cost')::numeric=unit
                    and metadata->>'resolution'=tier from public.generation_jobs where id=gen);
        assert (r->>'balance')::numeric=balance_before-n*unit;
        r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,n,fingerprint,'fixture',refs,tier);
        assert r->>'existing'='true' and (r->>'balance')::numeric=balance_before-n*unit;
        assert (select count(*) from public.credit_transactions where job_id=gen and type='reserve')=1;
        -- No /generations call when the upstream outcome is unknown. A declared failure refunds once.
        if refs in (0,9) then
          r := public.apply_image_tier_job(owner,rid,'submission_unknown');
          assert r#>>'{job,status}'='submission_unknown' and (select balance from public.credit_accounts where user_id=u)=balance_before-n*unit;
          perform public.apply_image_tier_job(owner,rid,'failed');
          perform public.apply_image_tier_job(owner,rid,'failed');
          assert (select balance from public.credit_accounts where user_id=u)=balance_before;
          assert (select count(*) from public.credit_transactions where job_id=gen and type='refund')=1;
        else
          perform public.apply_image_tier_job(owner,rid,'submitted','task_nano3_fixture');
          perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',token);
          actual := case when refs=8 then 1 else n end;
          select jsonb_agg('fixture-'||i::text||'.png') into keys from generate_series(1,actual) i;
          r := public.apply_image_tier_job(owner,rid,'completed',null,keys,token);
          assert r#>>'{job,status}'='completed',r::text;
          perform public.apply_image_tier_job(owner,rid,'completed',null,keys,token);
          assert (select generated_count=actual and charged_credits=unit*actual from public.generation_jobs where id=gen);
          assert (select balance from public.credit_accounts where user_id=u)=balance_before-unit*actual;
          assert (select count(*) from public.credit_transactions where job_id=gen and type='spend')=1;
        end if;
      end loop;
    end loop;
  end loop;

  update public.credit_accounts set balance=10 where user_id=u;
  for invalid in select * from (values ('8K',1,0),('1.5K',1,0),('2K',0,1),('2K',5,1),('2K',1,15),('2K',1,-1),
    (null::text,1,1),('1K',null::integer,1),('1K',1,null::integer)) as bad(res,num,ref_count)
  loop
    rid := gen_random_uuid();
    r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,invalid.num,fingerprint,'fixture',invalid.ref_count,invalid.res);
    assert r->>'code'='INVALID_IMAGE_TASK',r::text;
    assert not exists(select from public.apimart_image_jobs where request_id=rid) and not exists(select from public.generation_jobs where request_id=rid);
  end loop;
  r := public.begin_image_tier_job('another-scope',u,gen_random_uuid(),'platform',model_id,1,fingerprint,'fixture',0,'1K');
  assert r->>'code'='INVALID_IMAGE_TASK';
  -- The old RPC cannot create discounted Nano 3 jobs; its original Nano 2.1 limits and in-flight 2K price remain.
  r := public.begin_apimart_image_job_v3(owner,u,gen_random_uuid(),'platform',model_id,1,fingerprint,'legacy',0,'2K');
  assert r->>'ok'='false',r::text;
  r := public.begin_apimart_image_job_v3(owner,u,gen_random_uuid(),'platform',old_model,1,fingerprint,'legacy',9,'2K');
  assert r->>'ok'='false';
  rid := gen_random_uuid();token := gen_random_uuid();
  r := public.begin_apimart_image_job_v3(owner,u,rid,'platform',old_model,1,fingerprint,'legacy',0,'2K');
  assert r#>>'{job,pricing_policy_version}'='1' and (r#>>'{job,unit_credit_cost}')::numeric=1;
  gen := (r#>>'{job,generation_job_id}')::uuid;
  perform public.apply_image_job_v3(owner,rid,'submitted','task_nano_legacy');
  perform public.apply_image_job_v3(owner,rid,'claim',null,'[]',token);
  perform public.apply_image_job_v3(owner,rid,'completed',null,'["legacy.png"]',token);
  assert (select charged_credits from public.generation_jobs where id=gen)=1;

  rid := gen_random_uuid();
  r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,2,fingerprint,'fixture',14,'4K');
  gen := (r#>>'{job,generation_job_id}')::uuid;
  r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,2,fingerprint,'fixture',14,'2K');
  assert r->>'code'='IMAGE_REQUEST_CONFLICT';
  r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,1,fingerprint,'fixture',14,'4K');
  assert r->>'code'='IMAGE_REQUEST_CONFLICT';
  r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,2,fingerprint,'fixture',1,'4K');
  assert r->>'code'='IMAGE_REQUEST_CONFLICT';
  r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,2,repeat('d',64),'changed',14,'4K');
  assert r->>'code'='IMAGE_REQUEST_CONFLICT';
  perform public.apply_image_tier_job(owner,rid,'failed');
  assert (select balance from public.credit_accounts where user_id=u)=9;
  assert (select count(*) from public.credit_transactions where job_id=gen and type='refund')=1;

  update public.credit_accounts set balance=5 where user_id=u;
  rid := gen_random_uuid();
  r := public.begin_image_tier_job(owner,u,rid,'platform',model_id,4,fingerprint,'fixture',0,'2K');
  assert r->>'code'='CREDITS_INSUFFICIENT' and (r->>'required')::numeric=6;
  assert not exists(select from public.generation_jobs where request_id=rid) and (select balance from public.credit_accounts where user_id=u)=5;
  foreach owner_mode in array array['signed','guest'] loop
    rid := gen_random_uuid();token := gen_random_uuid();
    key_scope := (case when owner_mode='signed' then owner else 'guest-localtest123' end)||'-'||repeat('e',64);
    r := public.begin_image_tier_job(key_scope,case when owner_mode='signed' then u end,rid,'own_key',
      model_id,4,fingerprint,'fixture',14,'4K');
    gen := (r#>>'{job,generation_job_id}')::uuid;
    assert r->>'ok'='true' and (r#>>'{job,unit_credit_cost}')::numeric=0 and (gen is null)=(owner_mode='guest');
    perform public.apply_image_tier_job(key_scope,rid,'submitted','task_own_nano3');
    perform public.apply_image_tier_job(key_scope,rid,'claim',null,'[]',token);
    r := public.apply_image_tier_job(key_scope,rid,'completed',null,'["own.png"]',token);
    assert r#>>'{job,status}'='completed' and (select balance from public.credit_accounts where user_id=u)=5;
    assert not exists(select from public.credit_transactions where job_id=gen);
  end loop;
  assert not has_function_privilege('anon','private.begin_nano3_image_tier_job(text,uuid,uuid,text,integer,text,text,integer,text)','execute');
  assert not has_function_privilege('authenticated','private.begin_nano3_image_tier_job(text,uuid,uuid,text,integer,text,text,integer,text)','execute');
  assert has_function_privilege('service_role','private.begin_nano3_image_tier_job(text,uuid,uuid,text,integer,text,text,integer,text)','execute');
end;
$$;
rollback;
