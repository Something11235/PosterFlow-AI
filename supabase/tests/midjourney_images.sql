-- Synthetic fixtures only. Exercise the real RPCs and ledger in a rolled-back transaction.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  u uuid := gen_random_uuid();
  owner constant text := 'user-' || u;
  fp constant text := repeat('f',64);
  mj constant text := 'midjourney-v8.2';
  niji constant text := 'midjourney-niji-8';
  model_id text;
  speed text;
  op record;
  unit numeric;
  rid uuid;
  generation_id uuid;
  token uuid;
  balance_before numeric;
  r jsonb;
  keys jsonb;
  start_metrics jsonb;
  end_metrics jsonb;
  today date := (now() at time zone 'Asia/Shanghai')::date;
  fn text;
  scope text;
  caller uuid;
begin
  foreach fn in array array['public','private'] loop
    fn := fn || '.begin_midjourney_image_job(text,uuid,uuid,text,text,integer,text,text,integer,text,text,boolean)';
    assert not has_function_privilege('anon',fn,'execute');
    assert not has_function_privilege('authenticated',fn,'execute');
    assert has_function_privilege('service_role',fn,'execute');
  end loop;

  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.invalid',now());
  perform public.ensure_signup_bonus(u);
  update public.credit_accounts set balance=200 where user_id=u;
  start_metrics := public.get_admin_overview_fast(today,today)->'metrics';

  foreach model_id in array array[mj,niji] loop
    foreach speed in array array['relax','fast'] loop
      unit := case when speed='relax' then 1.5 else 2 end;
      for op in select * from (values
          ('imagine',4,0,false,4),('imagine',4,3,true,2),('edits',4,4,false,4),
          ('variation',4,0,false,4),('reroll',4,0,false,4),
          ('upscale',1,0,false,1),('upscale_creative',1,0,false,1)
        ) fixture(action,num,refs,hd,delivered) loop
        rid := gen_random_uuid();
        token := gen_random_uuid();
        select balance into balance_before from public.credit_accounts where user_id=u;
        set local role service_role;
        r := public.begin_midjourney_image_job(owner,u,rid,'platform',model_id,op.num,fp,'prompt',op.refs,speed,op.action,op.hd);
        assert r->>'ok'='true' and r->>'existing'='false', r::text;
        assert r#>>'{job,mj_speed}'=speed and r#>>'{job,mj_action}'=op.action and (r#>>'{job,mj_hd}')::boolean=op.hd;
        assert (r#>>'{job,unit_credit_cost}')::numeric=unit and (r->>'balance')::numeric=balance_before-unit*op.num;
        generation_id := (r#>>'{job,generation_job_id}')::uuid;
        r := public.begin_midjourney_image_job(owner,u,rid,'platform',model_id,op.num,fp,'prompt',op.refs,speed,op.action,op.hd);
        assert r->>'existing'='true' and (r->>'balance')::numeric=balance_before-unit*op.num;
        r := public.apply_image_tier_job('different-owner',rid,'failed');
        assert r->>'code'='IMAGE_TASK_NOT_FOUND';
        perform public.apply_image_tier_job(owner,rid,'submitted','task_mj_fixture');
        perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',token);
        r := public.apply_image_tier_job(owner,rid,'completed',null,'["wrong.png"]',gen_random_uuid());
        assert r->>'code'='IMAGE_SAVE_CONFLICT';
        select jsonb_agg('image-'||i::text||'.png') into keys from generate_series(1,op.delivered) i;
        r := public.apply_image_tier_job(owner,rid,'completed',null,keys,token);
        assert r#>>'{job,status}'='completed' and (r->>'balance')::numeric=balance_before-unit*op.delivered,r::text;
        perform public.apply_image_tier_job(owner,rid,'completed',null,keys,token);
        perform public.apply_image_tier_job(owner,rid,'failed');
        reset role;
        assert (select model=model_id and generated_count=op.delivered and charged_credits=unit*op.delivered
                  and reserved_credits=unit*op.num and metadata->>'mj_speed'=speed
                  and metadata->>'mj_action'=op.action and (metadata->>'mj_hd')::boolean=op.hd
                from public.generation_jobs where id=generation_id);
        assert (select count(*) filter(where type='reserve')=1 and count(*) filter(where type='spend')=1
                  and sum(delta)=-unit*op.delivered from public.credit_transactions where job_id=generation_id);
        assert (select balance=balance_before-unit*op.delivered from public.credit_accounts where user_id=u);
      end loop;
    end loop;
  end loop;
  end_metrics := public.get_admin_overview_fast(today,today)->'metrics';
  assert (end_metrics->>'generated_images')::integer - (start_metrics->>'generated_images')::integer = 80;
  assert (end_metrics->>'credits_consumed')::numeric - (start_metrics->>'credits_consumed')::numeric = 140;

  -- Mismatched replays cannot change a running job. Uncertain submission keeps
  -- its reservation until a terminal failure; concurrent replays refund once.
  rid := gen_random_uuid();
  select balance into balance_before from public.credit_accounts where user_id=u;
  perform public.begin_midjourney_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',0,'relax','imagine',true);
  for op in select * from (values
      (mj,'fast','imagine',true),(niji,'relax','imagine',true),
      (mj,'relax','reroll',true),(mj,'relax','imagine',false)
    ) fixture(model,mode,action,hd) loop
    r := public.begin_midjourney_image_job(owner,u,rid,'platform',op.model,4,fp,'prompt',0,op.mode,op.action,op.hd);
    assert r->>'code'='IMAGE_REQUEST_CONFLICT';
  end loop;
  perform public.apply_image_tier_job(owner,rid,'submission_unknown');
  assert (select balance=balance_before-6 from public.credit_accounts where user_id=u);
  perform public.apply_image_tier_job(owner,rid,'failed');
  perform public.apply_image_tier_job(owner,rid,'failed');
  assert (select balance=balance_before from public.credit_accounts where user_id=u);
  assert (select status='refunded' and charged_credits=0 from public.generation_jobs where request_id=rid);
  assert (select parameters @> '{"mj_hd":true,"mj_speed":"relax"}' and not parameters ? 'mj_action'
          from public.get_prompt_history(u,now()-interval '1 day') where parameters->>'_request_id'=rid::text);

  for op in select * from (values
      ('unknown','relax','imagine',4,0,false),(mj,'turbo','imagine',4,0,false),
      (niji,null,'imagine',4,0,false),(niji,'relax','unknown',4,0,false),
      (mj,'relax','imagine',1,0,false),(mj,'relax','imagine',4,5,false),
      (mj,'relax','edits',4,0,false),(mj,'fast','upscale',4,0,false),
      (mj,'fast','variation',4,1,false),(mj,'relax','imagine',4,0,null)
    ) fixture(model,mode,action,num,refs,hd) loop
    rid := gen_random_uuid();
    r := public.begin_midjourney_image_job(owner,u,rid,'platform',op.model,op.num,fp,'prompt',op.refs,op.mode,op.action,op.hd);
    assert r->>'code'='INVALID_IMAGE_TASK',r::text;
    assert not exists(select from public.generation_jobs where request_id=rid);
  end loop;
  r := public.begin_apimart_image_job_v3(owner,u,gen_random_uuid(),'platform',mj,1,fp,'prompt',0,'1K');
  assert r->>'ok'='false';
  r := public.begin_midjourney_image_job('another-scope',u,gen_random_uuid(),'platform',mj,4,fp,'prompt',0,'relax','imagine',false);
  assert r->>'code'='INVALID_IMAGE_TASK';

  -- Admin pause rolls back the reservation. The standard platform ledger
  -- rejects a Fast batch even if the user can afford a Relax batch.
  update public.profiles set role='admin' where id=u;
  foreach model_id in array array[mj,niji] loop
    assert exists(select from private.model_health_events where user_id=u and model=model_id and outcome='success');
    assert public.set_model_pause(u,model_id,true)->>'ok'='true';
    rid := gen_random_uuid();
    begin
      perform public.begin_midjourney_image_job(owner,u,rid,'platform',model_id,4,fp,'prompt',0,'fast','imagine',false);
      raise exception 'Pause was ignored';
    exception when sqlstate 'PT423' then null;
    end;
    assert (select balance=balance_before from public.credit_accounts where user_id=u);
    assert not exists(select from public.generation_jobs where request_id=rid);
    assert public.set_model_pause(u,model_id,false)->>'ok'='true';
  end loop;
  update public.credit_accounts set balance=6 where user_id=u;
  r := public.begin_midjourney_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',0,'fast','imagine',false);
  assert r->>'code'='CREDITS_INSUFFICIENT' and (r->>'required')::numeric=8;
  assert not exists(select from public.apimart_image_jobs where request_id=rid);

  foreach caller in array array[u,null::uuid] loop
    rid := gen_random_uuid();
    token := gen_random_uuid();
    scope := case when caller is null then 'guest-fixture' else owner end||'-'||repeat('c',64);
    r := public.begin_midjourney_image_job(scope,caller,rid,'own_key',niji,4,fp,'prompt',0,'fast','imagine',false);
    assert r->>'ok'='true' and (r#>>'{job,unit_credit_cost}')::numeric=0;
    generation_id := (r#>>'{job,generation_job_id}')::uuid;
    assert (generation_id is null)=(caller is null);
    perform public.apply_image_tier_job(scope,rid,'submitted','task_mj_fixture');
    perform public.apply_image_tier_job(scope,rid,'claim',null,'[]',token);
    r := public.apply_image_tier_job(scope,rid,'completed',null,'["own.png"]',token);
    assert r#>>'{job,status}'='completed' and (select balance=6 from public.credit_accounts where user_id=u);
    assert not exists(select from public.credit_transactions where job_id=generation_id);
  end loop;
end;
$$;
rollback;
