-- Synthetic database only. No external requests, no retained test rows.
begin;
set local plpgsql.check_asserts=on;

do $$
declare
  actor uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  x jsonb;
  r jsonb;
  current_model text := 'health-fixture';
  name text;
  acl text;
  before_changes jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at)
    values(actor,actor||'@example.invalid',now()),(member,member||'@example.invalid',now());
  perform public.ensure_signup_bonus(actor);
  perform public.ensure_signup_bonus(member);
  update public.profiles set role='admin' where id=actor;
  assert public.get_admin_model_health(member,1)->>'code'='ADMIN_REQUIRED';
  assert public.set_model_pause(member,current_model,true)->>'code'='ADMIN_REQUIRED';
  assert public.get_admin_model_health(actor,0)->>'code'='MODEL_HEALTH_INVALID';
  assert public.set_model_pause(actor,'bad id',false)->>'code'='MODEL_HEALTH_INVALID';
  update public.profiles set status='frozen' where id=actor;
  assert public.set_model_pause(actor,current_model,true)->>'code'='ADMIN_REQUIRED';
  update public.profiles set status='active' where id=actor;
  foreach acl in array array['anon','authenticated'] loop
    foreach name in array array['get_model_health_status()','get_admin_model_health(uuid,integer)',
                                'set_model_pause(uuid,text,boolean)'] loop
      assert not has_function_privilege(acl,'public.'||name,'EXECUTE');
      assert not has_function_privilege(acl,'private.'||name,'EXECUTE');
      assert has_function_privilege('service_role','public.'||name,'EXECUTE');
    end loop;
    assert not has_table_privilege(acl,'private.model_pauses','UPDATE');
    assert not has_table_privilege(acl,'private.model_health_cache','SELECT');
    assert not has_table_privilege(acl,'private.model_health_events','SELECT');
    assert not has_function_privilege(acl,'private.health_snapshot()','EXECUTE');
    assert not has_function_privilege(acl,'private.get_model_pauses()','EXECUTE');
  end loop;

  update private.model_health_cache set observed_at=null,live='{}',alerts='[]';
  insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,requested_count,
    error_code,created_at,settled_at,prompt)
  select case when i=8 then actor else member end,gen_random_uuid(),
    case when i=13 then 'own_key' else 'platform' end,'never-reflect-provider',current_model,
    case when i<=8 then 'succeeded' else 'failed' end,1,
    case when i<=8 then null when i=11 then 'MUSIC_CONTENT_REJECTED'
         when i=12 then 'VIDEO_REFERENCE_INVALID' when i=14 then 'REFERENCE_UPLOAD_FAILED'
         else 'IMAGE_PROVIDER_TIMEOUT' end,
    now()-interval '30 minutes',now()-interval '30 minutes'+i*interval '1 second','never-reflect-prompt'
  from generate_series(1,14) i;

  insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,requested_count,
    error_code,created_at)
  select member,gen_random_uuid(),'platform','fixture',current_model,
    case when i=4 then 'running' else 'failed' end,1,
    case i when 1 then 'AI_CHAT_RESPONSE_INTERRUPTED' when 2 then 'VIDEO_PROVIDER_PERMISSION'
           when 3 then 'APIMART_TASK_FAILED' end,
    now()-i*interval '5 hours'
  from generate_series(1,4) i;
  x := public.get_admin_model_health(actor,1);
  assert x->>'ok'='true';
  assert position('never-reflect' in x::text)=0 and position(member::text in x::text)=0;
  select value into strict r from jsonb_array_elements(x->'rows')
    where value->>'model'=current_model and value->>'source'='platform';
  assert r @> '{"calls":12,"users":2,"success":8,"pending":0,"valid":10,"success_rate":80,
    "avg_ms":4500,"max_ms":8000,"timed":8,"live_valid":10,"live_success_rate":80,"status":"unstable",
    "failures":{"upstream":2,"content":1,"invalid":1,"custom":0}}',r::text;
  select value into strict r from jsonb_array_elements(x->'rows')
    where value->>'model'=current_model and value->>'source'='custom';
  assert r @> '{"calls":1,"valid":0,"success_rate":null,"failures":{"custom":1}}';
  assert public.get_model_health_status()#>>'{models,health-fixture}'='unstable';
  assert not (public.get_model_badges()->'health' ? current_model);
  assert public.get_model_badges()-'health'=private.get_model_badges();

  before_changes := x->'alerts';
  assert jsonb_array_length(before_changes)=1;
  x := public.get_admin_model_health(actor,6);
  assert x->'alerts'=before_changes;
  select value into strict r from jsonb_array_elements(x->'rows')
    where value->>'model'=current_model and value->>'source'='platform';
  assert r @> '{"calls":13,"valid":10,"failures":{"network":1}}';
  x := public.get_admin_model_health(actor,24);
  select value into strict r from jsonb_array_elements(x->'rows')
    where value->>'model'=current_model and value->>'source'='platform';
  assert r @> '{"calls":16,"valid":10,"success_rate":80,"status":"unstable","pending":1,
                  "failures":{"network":1,"platform":1,"unknown":1}}';
  assert (select value-'buckets' from jsonb_array_elements(public.get_admin_model_health(actor,168)->'rows')
      where value->>'model'=current_model and value->>'source'='platform')=r-'buckets';
  update private.model_health_cache set observed_at=null;
  assert public.get_admin_model_health(actor,1)->'alerts'=before_changes;

  -- Two successive changes. A cached read never invents a second notification.
  insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,requested_count,
    error_code,created_at)
  select member,gen_random_uuid(),'platform','fixture',current_model,'failed',1,'IMAGE_PROVIDER_TIMEOUT',
    now()-interval '15 minutes' from generate_series(1,10);
  assert public.get_admin_model_health(actor,1)#>>'{alerts,0,status}'='unstable';
  update private.model_health_cache set observed_at=null;
  x := public.get_admin_model_health(actor,1);
  assert x#>>'{alerts,0,status}'='down' and jsonb_array_length(x->'alerts')=2;
  assert not (public.get_model_badges()->'health' ? current_model);
  assert public.set_model_pause(actor,current_model,true) @> '{"ok":true,"paused":true,"status":"down"}';
  assert public.get_model_health_status()#>>'{models,health-fixture}'='paused';
  update public.generation_jobs set status='succeeded',error_code=null
    where model=current_model and error_code='IMAGE_PROVIDER_TIMEOUT' and billing_mode='platform';
  update private.model_health_cache set observed_at=null;
  x := public.get_admin_model_health(actor,1);
  assert x#>>'{alerts,0,status}'='healthy' and jsonb_array_length(x->'alerts')=3;
  assert public.get_model_badges()#>>'{health,health-fixture}'='paused';
  assert public.set_model_pause(actor,current_model,false)->>'paused'='false';
  assert not (public.get_model_health_status()->'models' ? current_model);
  assert not (public.get_model_badges()->'health' ? current_model);
  assert public.set_model_pause(actor,'unused-model',true)->>'status'='insufficient';
  assert public.get_admin_model_health(actor,1)->'rows' @>
    '[{"model":"unused-model","paused":true,"valid":0,"success_rate":null,"calls":0}]';
end; $$;

do $$
declare
  u uuid:=gen_random_uuid(); o text:='user-'||u::text; rid uuid:=gen_random_uuid();
  fp text:=repeat('e',64); m text:='gemini-nano-banana-3'; t text:='gpt-6.3-astra';
  before_balance numeric; before_ledger bigint; target text;
begin
  insert into auth.users(id,email,email_confirmed_at) values(u,u||'@example.invalid',now());
  perform public.ensure_signup_bonus(u);
  update public.profiles set role='admin' where id=u;
  update public.credit_accounts set balance=1000 where user_id=u;
  assert public.begin_nano3_svg_job(o,u,rid,'platform',m,1,fp,'sample',0,'2K')->>'existing'='false';
  foreach target in array array[m,t,'deepseek-v4.1-flash','suno','seedance-2.0-mini','seed-audio-1.5'] loop
    assert public.set_model_pause(u,target,true)->>'paused'='true';
  end loop;
  select balance into strict before_balance from public.credit_accounts where user_id=u;
  select count(*) into before_ledger from public.credit_transactions where user_id=u;
  assert public.begin_nano3_svg_job(o,u,rid,'platform',m,1,fp,'sample',0,'2K')->>'existing'='true';
  begin
    perform public.begin_nano3_svg_job(o,u,gen_random_uuid(),'platform',m,1,fp,'sample',0,'2K');
    raise exception 'image not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_ai_chat_request(u,gen_random_uuid(),t,'chat',fp,1500,1000);
    raise exception 'chat not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_canvas_text_request(u,gen_random_uuid(),t,'storyboard',fp,2000,1000);
    raise exception 'canvas not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_ppt_request(u,gen_random_uuid(),t,'generate',fp,15000,2000);
    raise exception 'PPT not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_tavern_request(u,gen_random_uuid(),fp,'deepseek-v4.1-flash','chat',1);
    raise exception 'tavern not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_music_job(o,u,gen_random_uuid(),'platform','suno','v6',fp);
    raise exception 'music not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_video_job(o,u,gen_random_uuid(),'platform','generate',fp,
      '{"model":"seedance-2.0-mini","prompt":"fixture","resolution":"480p","duration":5,"size":"16:9"}','[]');
    raise exception 'video not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  begin
    perform public.begin_seed_audio_job(o,u,gen_random_uuid(),'platform','generate',fp,'text',5000,'text',0.30);
    raise exception 'audio not blocked';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  assert public.begin_nano3_svg_job(o||'-own',u,gen_random_uuid(),'own_key',m,1,fp,'sample',0,'2K')->>'ok'='true';
  assert (select balance=before_balance from public.credit_accounts where user_id=u);
  assert (select count(*)=before_ledger from public.credit_transactions where user_id=u);
  perform public.apply_image_tier_job(o,rid,'failed');
  perform public.apply_image_tier_job(o,rid,'failed');
  assert (select balance=1000 from public.credit_accounts where user_id=u);
  perform public.set_model_pause(u,m,false);
  assert public.begin_nano3_svg_job(o,u,gen_random_uuid(),'platform',m,1,fp,'sample',0,'2K')->>'existing'='false';
end; $$;

-- Boundary cases, missing durations and rows that fall outside the live window.
do $$
declare
  actor uuid := gen_random_uuid();
  report jsonb;
  r jsonb;
  limits record;
  before_badges jsonb;
  fields jsonb;
begin
  insert into auth.users(id,email) values(actor,actor||'@example.invalid');
  insert into public.profiles(id,username,role) values(actor,actor::text,'admin')
    on conflict (id) do update set role='admin';
  assert public.get_admin_model_health(actor,1)->>'code'='ADMIN_REQUIRED';
  update auth.users set email_confirmed_at=now() where id=actor;

  -- Oldest four failures must stay on the report but not bias the live sample.
  insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,
    requested_count,created_at,error_code)
  select actor,gen_random_uuid(),'platform','fixture',name,
    case when i<=ok then 'succeeded' else 'failed' end,1,
    now()-i*interval '1 minute',case when i>ok then 'IMAGE_PROVIDER_TIMEOUT' end
  from (values ('edge-small',4,0),('edge-60',5,3),('edge-90',24,18)) as f(name,n,ok)
  cross join lateral generate_series(1,n) as t(i);
  update private.model_health_cache set observed_at=null;
  report := public.get_admin_model_health(actor,1);
  for limits in select * from (values
    ('edge-small',4,4,0,'insufficient'),('edge-60',5,5,60,'unstable'),('edge-90',24,20,90,'healthy')
  ) as f(name,n,live_n,rate,state) loop
    select value into strict r from jsonb_array_elements(report->'rows') where value->>'model'=limits.name;
    assert (r->>'valid')::integer=limits.n and (r->>'live_valid')::integer=limits.live_n;
    assert (r->>'live_success_rate')::numeric=limits.rate and r->>'status'=limits.state;
    assert r @> '{"timed":0,"avg_ms":null,"max_ms":null}';
  end loop;
  assert not (public.get_model_health_status()->'models' ? 'edge-small');
  assert (public.get_model_health_status()#>>'{models,edge-60}')='unstable';
  update public.generation_jobs set created_at=now()-interval '7 hours' where model='edge-60';
  update private.model_health_cache set observed_at=null;
  report := public.get_admin_model_health(actor,24);
  assert report->'rows' @> '[{"model":"edge-60","valid":5,"live_valid":0,"status":"insufficient"}]';
  assert not (public.get_model_health_status()->'models' ? 'edge-60');

  -- Preserve manual pauses and administrator badge edits independently of health.
  before_badges := public.get_model_badges();
  fields := jsonb_set(before_badges->'badges','{seedream-5-0-pro}','"hot"');
  assert public.update_model_badges(actor,(before_badges->>'revision')::bigint,fields)->>'ok'='true';
  assert public.get_model_badges()->'badges'=fields;
  assert public.update_model_badges(actor,(before_badges->>'revision')::bigint,fields)->>'code'='MODEL_BADGES_CONFLICT';
  begin
    delete from private.model_health_cache;
    assert public.get_model_badges()-'health'=private.get_model_badges();
    assert public.get_model_badges()->'health'=before_badges->'health';
    assert not exists(select from jsonb_each_text(public.get_model_badges()->'health') where value<>'paused');
    raise sqlstate 'ZT001';
  exception when sqlstate 'ZT001' then null; end;
end; $$;

-- Report time buckets share a single clock, even if the live cache is older.
do $$
declare
  actor uuid := gen_random_uuid();
  t_end timestamptz := statement_timestamp();
  t_start timestamptz;
  boundary timestamptz;
  span record;
  report jsonb;
  row_data jsonb;
  slots jsonb;
  target text;
begin
  insert into auth.users(id,email,email_confirmed_at) values(actor,actor||'@example.invalid',now());
  perform public.ensure_signup_bonus(actor);
  update public.profiles set role='admin' where id=actor;
  update private.model_health_cache set observed_at=t_end-interval '5 minutes';
  perform public.get_model_badges();
  assert (select observed_at=t_end-interval '5 minutes' from private.model_health_cache);
  update private.model_health_cache set observed_at=t_end-interval '40 seconds';
  for span in select * from (values (1,12,5),(6,18,20),(24,24,60),(168,21,480)) as f(hours,n,minutes) loop
    target := 'bucket-test-'||span.hours;
    t_start := t_end-make_interval(hours=>span.hours);
    boundary := t_start+make_interval(mins=>span.minutes);
    insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,
      requested_count,created_at,error_code)
    select actor,gen_random_uuid(),mode,'fixture',target,state,1,ts,reason from (values
      (t_start-interval '1 microsecond','platform','succeeded',null),
      (t_start,'platform','succeeded',null),
      (boundary-interval '1 microsecond','platform','running',null),
      (boundary,'platform','refunded','IMAGE_PROVIDER_TIMEOUT'),
      (boundary,'platform','failed','IMAGE_CONTENT_REJECTED'),
      (boundary,'own_key','succeeded',null),
      (boundary,'own_key','failed','IMAGE_PROVIDER_TIMEOUT'),
      (t_end-interval '1 microsecond','platform','succeeded',null),
      (t_end,'platform','succeeded',null),
      (t_end+interval '1 microsecond','platform','succeeded',null)
    ) as f(ts,mode,state,reason);
    report := public.get_admin_model_health(actor,span.hours);
    assert (report->>'period_end')::timestamptz=t_end;
    assert (report->>'updated_at')::timestamptz=t_end-interval '40 seconds';
    for row_data in select value from jsonb_array_elements(report->'rows') loop
      slots := row_data->'buckets';
      assert jsonb_array_length(slots)=span.n;
      assert (select coalesce(sum((value->>'calls')::int),0)=(row_data->>'calls')::int
        and coalesce(sum((value->>'success')::int),0)=(row_data->>'success')::int
        and coalesce(sum((value->>'valid')::int),0)=(row_data->>'valid')::int from jsonb_array_elements(slots));
      if row_data->>'model'=target and row_data->>'source'='platform' then
        assert row_data @> '{"calls":6,"success":3,"valid":4,"pending":1}';
        assert slots->0='{"calls":2,"success":1,"valid":1}';
        assert slots->1='{"calls":2,"success":0,"valid":1}';
        assert slots->2='null'::jsonb;
        assert slots->-1='{"calls":2,"success":2,"valid":2}';
      elsif row_data->>'model'=target then
        assert slots->1='{"calls":2,"success":1,"valid":0}';
      end if;
    end loop;
    assert (select count(*)=2 from jsonb_array_elements(report->'rows') where value->>'model'=target);
  end loop;
end; $$;

set local role service_role;
select public.get_model_badges()->'health' ? 'suno';
reset role;
rollback;
