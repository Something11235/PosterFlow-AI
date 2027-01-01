-- Synthetic accounts, no network requests and no persistent writes.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  u uuid := gen_random_uuid();
  owner constant text := 'user-' || u;
  fp constant text := repeat('9',64);
  mj constant text := 'midjourney-v9';
  fn text;
  op record;
  rid uuid;
  token uuid;
  gen_id uuid;
  r jsonb;
  keys jsonb;
  settings jsonb;
  balance_before numeric;
  today date := (now() at time zone 'Asia/Shanghai')::date;
  start_metrics jsonb;
  end_metrics jsonb;
  scope text;
  caller uuid;
begin
  foreach fn in array array['public','private'] loop
    fn := fn || '.begin_midjourney_v9_image_job(text,uuid,uuid,text,text,integer,text,text,integer,text,text,boolean,boolean)';
    assert not has_function_privilege('anon',fn,'execute');
    assert not has_function_privilege('authenticated',fn,'execute');
    assert has_function_privilege('service_role',fn,'execute');
  end loop;
  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.invalid',now());
  perform public.ensure_signup_bonus(u);
  -- The launch labels are ordinary editable settings. Old forms must reload.
  settings := public.get_model_badges();
  assert settings->'badges' @> '{"midjourney-v8.2":"","midjourney-niji-8":"","midjourney-v9":"new"}'::jsonb;
  assert public.update_model_badges(u,(settings->>'revision')::bigint-1,settings->'badges')->>'code'='MODEL_BADGES_CONFLICT';
  r := public.update_model_badges(u,(settings->>'revision')::bigint,
    settings->'badges' || '{"midjourney-v9":"","midjourney-v8.2":"hot"}'::jsonb);
  assert r->>'ok'='true';
  assert public.get_model_badges()->'badges' @> '{"midjourney-v9":"","midjourney-v8.2":"hot"}'::jsonb;
  assert public.get_model_badges()->'health'=settings->'health' and public.get_model_badges()->'order'=settings->'order';
  update public.credit_accounts set balance=200 where user_id=u;
  start_metrics := public.get_admin_overview_fast(today,today)->'metrics';

  -- The four published combinations, fully and partially delivered. Repeat
  -- submission and conflicting replays must never reserve a second time.
  for op in select * from (values
    ('imagine',0,false,false,2,4),('imagine',4,true,false,3,3),
    ('imagine',1,false,true,4,4),('imagine',2,true,true,5,2),
    ('variation',0,true,true,5,4),('reroll',0,false,true,4,1)
  ) t(action,refs,hd,thinking,unit,delivered) loop
    rid := gen_random_uuid();
    token := gen_random_uuid();
    select balance into balance_before from public.credit_accounts where user_id=u;
    set local role service_role;
    r := public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',op.refs,'fast',op.action,op.hd,op.thinking);
    assert r->>'ok'='true' and r->>'existing'='false',r::text;
    assert r#>>'{job,mj_speed}'='fast' and r#>>'{job,mj_action}'=op.action;
    assert (r#>>'{job,mj_hd}')::boolean=op.hd and (r#>>'{job,mj_thinking}')::boolean=op.thinking;
    assert (r#>>'{job,unit_credit_cost}')::numeric=op.unit and (r->>'balance')::numeric=balance_before-4*op.unit;
    gen_id := (r#>>'{job,generation_job_id}')::uuid;
    r := public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',op.refs,'fast',op.action,op.hd,op.thinking);
    assert r->>'existing'='true' and (r->>'balance')::numeric=balance_before-4*op.unit;
    r := public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',op.refs,'fast',op.action,op.hd,not op.thinking);
    assert r->>'code'='IMAGE_REQUEST_CONFLICT';
    r := public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',op.refs,'fast',op.action,not op.hd,op.thinking);
    assert r->>'code'='IMAGE_REQUEST_CONFLICT';
    perform public.apply_image_tier_job(owner,rid,'submitted','task_mj9_fixture');
    perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',token);
    select jsonb_agg('image-'||i::text||'.png') into keys from generate_series(1,op.delivered) i;
    r := public.apply_image_tier_job(owner,rid,'completed',null,keys,token);
    assert r#>>'{job,status}'='completed' and (r->>'balance')::numeric=balance_before-op.unit*op.delivered,r::text;
    perform public.apply_image_tier_job(owner,rid,'completed',null,keys,token);
    perform public.apply_image_tier_job(owner,rid,'failed');
    reset role;
    assert (select reserved_credits=4*op.unit and charged_credits=op.unit*op.delivered and generated_count=op.delivered
             and metadata->>'mj_action'=op.action and (metadata->>'mj_thinking')::boolean=op.thinking
             from public.generation_jobs where id=gen_id);
    assert (select count(*) filter(where type='reserve')=1 and count(*) filter(where type='spend')=1
              and sum(delta)=-op.unit*op.delivered from public.credit_transactions where job_id=gen_id);
    select parameters into strict settings from public.get_prompt_history(u,now()-interval '1 day')
      where parameters->>'_request_id'=rid::text;
    assert settings @> jsonb_build_object('mj_speed','fast','mj_hd',op.hd,'mj_thinking',op.thinking)
      and not settings ? 'mj_action',settings::text;
  end loop;
  end_metrics := public.get_admin_overview_fast(today,today)->'metrics';
  assert (end_metrics->>'generated_images')::integer - (start_metrics->>'generated_images')::integer = 18;
  assert (end_metrics->>'credits_consumed')::numeric - (start_metrics->>'credits_consumed')::numeric = 67;
  assert exists(select from private.model_health_events where model=mj and user_id=u and outcome='success');

  -- A malformed task cannot enter through the dedicated or older RPCs.
  for op in select * from (values
    ('midjourney-v8.2','fast','imagine',4,0,false,false),
    (mj,'relax','imagine',4,0,false,false),(mj,'turbo','imagine',4,0,true,true),
    (mj,null,'imagine',4,0,false,false),(mj,'fast','edits',4,1,false,true),
    (mj,'fast','upscale',1,0,false,false),(mj,'fast','upscale_creative',4,0,true,true),
    (mj,'fast','variation',4,1,true,true),(mj,'fast','imagine',4,5,true,true),
    (mj,'fast','imagine',1,0,false,false),(mj,'fast','imagine',4,0,null,true),
    (mj,'fast','imagine',4,0,false,null)
  ) t(model,mode,action,num,refs,hd,thinking) loop
    rid := gen_random_uuid();
    r := public.begin_midjourney_v9_image_job(owner,u,rid,'platform',op.model,op.num,fp,'prompt',op.refs,op.mode,op.action,op.hd,op.thinking);
    assert r->>'code'='INVALID_IMAGE_TASK',r::text;
    assert not exists(select from public.generation_jobs where request_id=rid);
  end loop;
  r := public.begin_midjourney_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',0,'fast','imagine',false);
  assert r->>'code'='INVALID_IMAGE_TASK';
  r := public.begin_midjourney_v9_image_job('other-owner',u,rid,'platform',mj,4,fp,'prompt',0,'fast','imagine',true,true);
  assert r->>'code'='INVALID_IMAGE_TASK';

  -- Pause and balance checks precede any upstream bill. Unknown submissions
  -- retain the full reservation until a terminal failure releases it once.
  update public.profiles set role='admin' where id=u;
  assert public.set_model_pause(u,mj,true)->>'ok'='true';
  begin
    perform public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',0,'fast','imagine',true,true);
    raise exception 'Paused V9 accepted a platform job';
  exception when sqlstate 'PT423' then null;
  end;
  assert public.set_model_pause(u,mj,false)->>'ok'='true';
  update public.credit_accounts set balance=19 where user_id=u;
  r := public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',0,'fast','imagine',true,true);
  assert r->>'code'='CREDITS_INSUFFICIENT' and (r->>'required')::numeric=20;
  assert not exists(select from public.apimart_image_jobs where request_id=rid);
  perform public.begin_midjourney_v9_image_job(owner,u,rid,'platform',mj,4,fp,'prompt',0,'fast','imagine',false,true);
  begin
    update public.apimart_image_jobs set mj_thinking=false where request_id=rid;
    raise exception 'Price incompatible with flags was accepted';
  exception when check_violation then null;
  end;
  perform public.apply_image_tier_job(owner,rid,'submission_unknown');
  assert (select balance=3 from public.credit_accounts where user_id=u);
  perform public.apply_image_tier_job(owner,rid,'failed');
  perform public.apply_image_tier_job(owner,rid,'failed');
  assert (select balance=19 from public.credit_accounts where user_id=u);
  assert (select status='refunded' and charged_credits=0 from public.generation_jobs where request_id=rid);

  foreach caller in array array[u,null::uuid] loop
    rid := gen_random_uuid();
    token := gen_random_uuid();
    scope := case when caller is null then 'guest-fixture' else owner end||'-'||repeat('c',64);
    r := public.begin_midjourney_v9_image_job(scope,caller,rid,'own_key',mj,4,fp,'prompt',0,'fast','imagine',true,true);
    assert r->>'ok'='true' and (r#>>'{job,unit_credit_cost}')::numeric=0;
    gen_id := (r#>>'{job,generation_job_id}')::uuid;
    assert (gen_id is null)=(caller is null);
    perform public.apply_image_tier_job(scope,rid,'submitted','task_mj9_fixture');
    perform public.apply_image_tier_job(scope,rid,'claim',null,'[]',token);
    r := public.apply_image_tier_job(scope,rid,'completed',null,'["own.png"]',token);
    assert r#>>'{job,status}'='completed' and (select balance=19 from public.credit_accounts where user_id=u);
    assert not exists(select from public.credit_transactions where job_id=gen_id);
  end loop;
end;
$$;
rollback;
