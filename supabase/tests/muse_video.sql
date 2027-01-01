-- Synthetic, isolated fixtures. No network or real accounts.
begin;
set local plpgsql.check_asserts=on;
insert into auth.users(id,email,email_confirmed_at)
values ('a4180000-0000-4000-8000-000000000050','muse-test@example.invalid',now());
select public.ensure_signup_bonus('a4180000-0000-4000-8000-000000000050');
do $$
declare
  u constant uuid := 'a4180000-0000-4000-8000-000000000050';
  o constant text := 'user-'||u::text;
  custom constant text := o||'-'||repeat('e',64);
  fp constant text := repeat('b',64);
  m constant text := 'muse-video-2-ext';
  base constant jsonb := '{"model":"muse-video-2-ext","prompt":"fixture","duration":10,"resolution":"720p","aspect_ratio":"auto"}';
  frame constant jsonb := base||'{"generation_type":"frame"}';
  reference constant jsonb := base||'{"generation_type":"reference"}';
  img constant jsonb := '[{"id":"image","kind":"image","size":1024,"width":640,"height":320}]';
  ten jsonb;
  rid uuid:=gen_random_uuid();
  jid uuid;
  today date := (now() at time zone 'Asia/Shanghai')::date;
  r jsonb;
  item record;
  badges jsonb;
begin
  update public.profiles set role='admin' where id=u;
  update public.credit_accounts set balance=100,total_spent=0,total_refunded=0 where user_id=u;
  assert not has_function_privilege('authenticated','public.begin_muse_video_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','execute');
  assert not has_function_privilege('anon','public.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert not has_function_privilege('authenticated','private.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert has_function_privilege('service_role','public.begin_muse_video_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','execute');
  assert has_function_privilege('service_role','public.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert exists(select from private.supplier_price_cards where slot=13 and model=m and tiers='{720P}'::text[]);
  update private.supplier_price_cards set prices=null where model=m;
  select jsonb_agg(jsonb_build_object('id','i'||i,'kind','image','size',case when i=10 then 2097152 else 1048576 end))
    into ten from generate_series(1,10) i;

  for item in select * from (values
    (base||'{"prompt":"   "}','[]'::jsonb), (base||'{"duration":3}','[]'), (base||'{"duration":31}','[]'),
    (base||'{"duration":4.5}','[]'), (base||'{"resolution":"1080p"}','[]'), (base||'{"aspect_ratio":"5:4"}','[]'),
    (base||'{"generation_type":"auto"}','[]'), (base||'{"audio":false}','[]'), (base||'{"rate":0}','[]'),
    (frame,'[]'), (frame,img||(ten->0)), (reference,'[]'), (reference,ten||img), (base,ten||img),
    (reference,img||img), (base,'[{"id":"v","kind":"video","size":1000}]'),
    (base,'[{"id":"i","kind":"image","role":"first_frame","size":1000}]'),
    (base,'[{"id":"i","kind":"image"}]'), (base,'[{"id":"i","kind":"image","size":0}]')
  ) as cases(params,refs)
  loop
    r:=public.begin_muse_video_job(o,u,rid,'platform','generate',fp,item.params,item.refs);
    assert (r->>'ok')::boolean=false,r::text;
  end loop;
  r:=public.begin_muse_video_job(o,u,rid,'platform','generate',fp,reference,jsonb_set(ten,'{9,size}','2097153'));
  assert r->>'code'='VIDEO_REFERENCE_SIZE',r::text;
  assert public.begin_muse_video_job(o,u,rid,'platform','asset_review',fp,'{}',img)->>'code'='INVALID_VIDEO_INPUT';
  assert not exists(select from public.video_jobs where user_id=u);

  -- Check fallback, receipt, missing cost and a single refund despite repeated polls.
  r:=public.begin_muse_video_job(o,u,rid,'platform','generate',fp,base,'[]');
  assert (r#>>'{job,estimated_credits}')::numeric=3 and (r#>>'{job,reserved_credits}')::numeric=4,r::text;
  jid:=(r#>>'{job,id}')::uuid;
  assert public.begin_muse_video_job(o,u,rid,'platform','generate',repeat('d',64),base,'[]')->>'code'='VIDEO_REQUEST_CONFLICT';
  assert public.apply_muse_video_job(custom,rid,'completed')->>'code'='VIDEO_NOT_FOUND';
  perform public.apply_muse_video_job(o,rid,'submitted','task_muse_fixture');
  r:=public.apply_video_job(o,rid,'completed');
  assert (r->>'billing_pending')::boolean and r#>>'{job,billing_status}'='awaiting_provider';
  assert public.apply_muse_video_job(o,rid,'completed',p_cost_usd=>-1)->>'code'='VIDEO_BILLING_INVALID';
  r:=public.apply_muse_video_job(o,rid,'completed',p_cost_usd=>0.08,p_tokens=>234);
  assert (r#>>'{job,charged_credits}')::numeric=2 and (r->>'balance')::numeric=98;
  perform public.apply_muse_video_job(o,rid,'completed',p_cost_usd=>1);
  perform public.apply_muse_video_job(o,rid,'failed');
  assert (select count(*)=3 and sum(delta)=-2 from public.credit_transactions where video_job_id=jid);
  assert exists(select from private.model_health_events where model=m and source='platform' and outcome='success' and request_id=rid);
  r:=public.get_admin_music_overview(today,today,'muse-test',100);
  assert exists(select from jsonb_array_elements(r->'video_jobs') x where x->>'model'=m and x->>'billing_unit'='actual_cost'
    and (x->>'charged_credits')::numeric=2 and (x->>'provider_cost_usd')::numeric=.08 and (x->>'completion_tokens')::integer=234);

  -- Ten images totaling exactly 11 MiB are valid in both auto and reference modes.
  for item in select * from (values (base,ten),(frame||'{"duration":4,"aspect_ratio":"3:2"}',img),
    (reference||'{"duration":30,"aspect_ratio":"2:3"}',ten)) as cases(params,refs)
  loop
    rid:=gen_random_uuid();
    r:=public.begin_muse_video_job(o,u,rid,'platform','generate',fp,item.params,item.refs);
    assert r#>'{job,history_parameters}'=item.params and r#>'{job,reference_metadata}'=item.refs,r::text;
    perform public.apply_muse_video_job(o,rid,'submission_unknown');
    perform public.apply_muse_video_job(o,rid,'rejected');
    perform public.apply_muse_video_job(o,rid,'rejected');
    assert (select balance from public.credit_accounts where user_id=u)=98;
  end loop;

  -- Manual display labels are independent from pauses, which affect only platform requests.
  badges:=public.get_model_badges();
  badges:=public.update_model_badges(u,(badges->>'revision')::bigint,(badges->'badges')||jsonb_build_object(m,'new'));
  assert public.get_model_badges()->'badges'->>m='new';
  badges:=public.update_model_badges(u,(badges->>'revision')::bigint,(badges->'badges')||jsonb_build_object(m,''));
  assert public.get_model_badges()->'badges'->>m='';
  assert public.set_model_pause(u,m,true)->>'paused'='true';
  rid:=gen_random_uuid();
  begin
    perform public.begin_muse_video_job(o,u,rid,'platform','generate',fp,base,'[]');
    raise exception 'Muse platform request bypassed pause';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  assert not exists(select from public.video_jobs where request_id=rid);
  r:=public.begin_muse_video_job(custom,u,rid,'own_key','generate',fp,base,'[]');
  assert (r#>>'{job,reserved_credits}')::numeric=0;
  r:=public.apply_muse_video_job(custom,rid,'completed',p_cost_usd=>1);
  assert r#>>'{job,billing_status}'='not_applicable' and (r#>>'{job,charged_credits}')::numeric=0;
  assert (select balance from public.credit_accounts where user_id=u)=98;
  assert public.set_model_pause(u,m,false)->>'paused'='false';

  -- Read a live card on new reservations. Pin both quote and actual cost across retries.
  update private.supplier_price_cards set prices=private.read_video_prices(m,
    '{"success":true,"data":{"model_name":"muse-video-2-ext","billing_type":"per_second","resolution_paid_prices":{"720P":0.02}}}')
    where model=m;
  assert (public.get_supplier_prices()#>>'{video,muse-video-2-ext,720P}')::numeric=0.02;
  update public.credit_accounts set balance=7.5 where user_id=u;
  rid:=gen_random_uuid();
  r:=public.begin_muse_video_job(o,u,rid,'platform','generate',fp,reference,img);
  assert (r#>>'{job,estimated_credits}')::numeric=4.5 and (r#>>'{job,reserved_credits}')::numeric=5.5;
  update private.supplier_price_cards set prices='{"720P":0.03}' where model=m;
  r:=public.begin_muse_video_job(o,u,rid,'platform','generate',fp,reference,img);
  assert (r->>'existing')::boolean and (r#>>'{job,pricing_profile,output_usd_per_second}')::numeric=0.02;
  r:=public.apply_muse_video_job(o,rid,'completed',p_cost_usd=>0.4);
  assert r#>>'{job,billing_status}'='awaiting_balance' and (r->>'required_credits')::numeric=1.5;
  assert public.begin_muse_video_job(o,u,gen_random_uuid(),'platform','generate',fp,base,'[]')->>'code'='VIDEO_UNSETTLED_BALANCE';
  update public.credit_accounts set balance=balance+2 where user_id=u;
  r:=public.apply_muse_video_job(o,rid,'completed',p_cost_usd=>1);
  assert (r#>>'{job,charged_credits}')::numeric=9 and (r->>'balance')::numeric=0.5;
end;
$$;
rollback;
