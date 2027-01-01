begin;
insert into auth.users(id,email,email_confirmed_at)
  values('4ead4000-0000-4000-8000-000000000001','v4-test@example.invalid',now());
select public.ensure_signup_bonus('4ead4000-0000-4000-8000-000000000001');
do $$
declare
  u constant uuid:='4ead4000-0000-4000-8000-000000000001';
  owner constant text:='user-'||u::text;
  fp constant text:=repeat('d',64);
  nano constant text:='gemini-nano-banana-3';
  nano21 constant text:='gemini-nano-banana-2.1';
  grok constant text:='grok-imagine-image-2.0';
  dream constant text:='seedream-5-5';
  files constant jsonb:='["fixture_svg.png"]';
  sig regprocedure;
  item record;
  r jsonb; rid uuid; tok uuid; gen uuid;
  before_balance numeric; before_spent numeric; before_refunded numeric;
begin
  foreach sig in array array[
    'public.begin_image_tier_job_v4(text,uuid,uuid,text,text,integer,text,text,integer,text)'::regprocedure,
    'public.begin_nano3_svg_job_v4(text,uuid,uuid,text,text,integer,text,text,integer,text)'::regprocedure,
    'private.reserve_image_v4(text,uuid,uuid,text,text,integer,text,text,integer,text,boolean)'::regprocedure,
    'private.apply_dynamic_svg_job(text,uuid,uuid,jsonb,numeric)'::regprocedure,
    'public.apply_dynamic_svg_job(text,uuid,uuid,jsonb,numeric)'::regprocedure
  ] loop
    assert not has_function_privilege('anon',sig,'execute') and not has_function_privilege('authenticated',sig,'execute');
    assert has_function_privilege('service_role',sig,'execute');
    assert (select prosecdef=(pronamespace='private'::regnamespace) from pg_proc where oid=sig);
  end loop;

  update public.credit_accounts set balance=200 where user_id=u;
  for item in select * from (values
    (dream,'1K',4,1,1),(dream,'1K',5,1,1.5),(dream,'1.5K',4,1,1),(dream,'1.5K',5,1,1.5),
    (dream,'2K',6,1,1.5),(dream,'2K',7,1,2),(dream,'2K',8,1,2),
    (grok,'1K',0,4,1.5),(grok,'1K',1,1,2),(grok,'2K',0,1,2),(grok,'2K',3,4,2.5),
    (nano,'1K',0,1,1),(nano,'2K',14,1,1.5),(nano,'4K',14,4,2.5),
    (nano21,'1K',0,1,1),(nano21,'2K',8,1,1.5),(nano21,'4K',8,1,2.5)
  ) as t(m,res,refs,n,price) loop
    rid:=gen_random_uuid(); tok:=gen_random_uuid();
    select balance into before_balance from public.credit_accounts where user_id=u;
    r:=public.begin_image_tier_job_v4(owner,u,rid,'platform',item.m,item.n,fp,'fixture',item.refs,item.res);
    assert r->>'existing'='false' and (r#>>'{job,unit_credit_cost}')::numeric=item.price and r#>>'{job,svg_dynamic}'='false',r::text;
    assert (r->>'balance')::numeric=before_balance-item.n*item.price;
    gen:=(r#>>'{job,generation_job_id}')::uuid;
    assert public.begin_image_tier_job_v4(owner,u,rid,'platform',item.m,item.n,fp,'fixture',item.refs,item.res)->>'existing'='true';
    assert public.begin_image_tier_job_v4(owner,u,rid,'platform',item.m,item.n,fp,'fixture',1,item.res)->>'code'='IMAGE_REQUEST_CONFLICT'
      or item.refs=1;
    perform public.apply_image_tier_job(owner,rid,'submitted','v4_fixed_fixture');
    perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',tok);
    assert public.apply_dynamic_svg_job(owner,rid,tok,files,0.12)->>'code'='IMAGE_TASK_NOT_FOUND';
    r:=public.apply_image_tier_job(owner,rid,'completed',null,'["fixed.png"]',tok);
    assert r#>>'{job,status}'='completed' and (r->>'balance')::numeric=before_balance-item.price,r::text;
    assert (select reserved_credits=item.n*item.price and charged_credits=item.price from public.generation_jobs where id=gen);
    assert (select count(*)=1 from public.credit_transactions where job_id=gen and type='reserve');
  end loop;

  for item in select * from (values
    (dream,'2K',9,1),(dream,'2K',1,2),(dream,'4K',1,1),(grok,'1K',4,1),(grok,'1.5K',1,1),
    (nano21,'1K',9,1),(nano21,'1K',1,2),(nano,'4K',15,1),(nano,'4K',1,5),('seedream-5-0-pro','1K',0,1)
  ) as t(m,res,refs,n) loop
    assert public.begin_image_tier_job_v4(owner,u,gen_random_uuid(),'platform',item.m,item.n,fp,'x',item.refs,item.res)->>'ok'='false';
  end loop;
  assert public.begin_nano3_svg_job_v4(owner,u,gen_random_uuid(),'platform',nano,1,fp,'x',1,'4K')->>'ok'='false';
  assert public.begin_nano3_svg_job_v4(owner,u,gen_random_uuid(),'platform',nano,2,fp,'x',0,'2K')->>'ok'='false';
  assert public.begin_nano3_svg_job_v4(owner,u,gen_random_uuid(),'platform',nano,1,fp,'',0,'2K')->>'ok'='false';
  assert public.begin_nano3_svg_job_v4(owner,u,gen_random_uuid(),'platform',nano21,1,fp,'x',0,'2K')->>'ok'='false';
  assert public.begin_nano3_svg_job_v4('wrong_owner',u,gen_random_uuid(),'platform',nano,1,fp,'x',0,'2K')->>'ok'='false';

  -- Dynamic billing: first valid completion wins. A previous worker submits a
  -- completion without supplier evidence. Even a late price cannot rebill it.
  for item in select * from (values
    ('1K',2.5,0.01,2,'actual',false),('1K',2.5,0.36,2.5,'actual',false),
    ('2K',6,0.0945,2,'actual',false),('2K',6,0.0946,2.5,'actual',false),
    ('2K',6,0.12,3,'actual',false),('2K',6,0.19,4.5,'actual',false),('2K',6,0.25,5.5,'actual',false),
    ('2K',6,0.30,6,'actual',false),('2K',6,999,6,'actual',false),
    ('2K',6,null,2,'missing',false),('1K',2.5,0,2,'missing',false),('2K',6,-1,2,'missing',false),
    ('2K',6,'NaN'::numeric,2,'missing',false),('2K',6,'Infinity'::numeric,2,'missing',false),
    ('2K',6,null,2,'missing',true)
  ) as t(res,cap,usd,price,evidence,legacy) loop
    rid:=gen_random_uuid(); tok:=gen_random_uuid();
    select balance,total_spent,total_refunded into before_balance,before_spent,before_refunded
      from public.credit_accounts where user_id=u;
    r:=public.begin_nano3_svg_job_v4(owner,u,rid,'platform',nano,1,fp,'',14,item.res);
    gen:=(r#>>'{job,generation_job_id}')::uuid;
    assert r#>>'{job,svg_dynamic}'='true' and (r#>>'{job,unit_credit_cost}')::numeric=item.cap,r::text;
    assert (r#>>'{job,svg_reserved_credits}')::numeric=item.cap and (r->>'balance')::numeric=before_balance-item.cap;
    assert public.begin_nano3_svg_job_v4(owner,u,rid,'platform',nano,1,fp,'',14,item.res)->>'existing'='true';
    assert public.begin_image_tier_job_v4(owner,u,rid,'platform',nano,1,fp,'x',14,item.res)->>'code'='IMAGE_REQUEST_CONFLICT';
    assert public.settle_image_tier_generation(gen,1,0,files)->>'code'='IMAGE_SAVE_CONFLICT';
    perform public.apply_image_tier_job(owner,rid,'submitted','v4_svg_fixture');
    assert public.apply_image_tier_job(owner,rid,'claim',null,'[]',tok)->>'claimed'='true';
    assert public.apply_image_tier_job(owner,rid,'claim',null,'[]',gen_random_uuid())->>'claimed'='false';
    assert public.apply_dynamic_svg_job(owner,rid,gen_random_uuid(),files,0.3)->>'code'='IMAGE_SAVE_CONFLICT';
    assert public.apply_dynamic_svg_job(owner,rid,tok,null,0.3)->>'code'='INVALID_IMAGE_TASK';
    assert public.apply_dynamic_svg_job(owner,rid,tok,'["a","b"]',0.3)->>'code'='INVALID_IMAGE_TASK';
    assert public.apply_dynamic_svg_job(owner,rid,tok,'[null]',0.3)->>'code'='INVALID_IMAGE_TASK';
    assert public.apply_dynamic_svg_job('wrong_owner',rid,tok,files,0.3)->>'code'='IMAGE_TASK_NOT_FOUND';
    assert public.apply_image_tier_job(owner,rid,'failed')#>>'{job,status}'='saving';
    assert (select count(*)=1 from public.credit_transactions where job_id=gen);
    if item.legacy then
      r:=public.apply_image_tier_job(owner,rid,'completed',null,files,tok);
    else
      r:=public.apply_dynamic_svg_job(owner,rid,tok,files,item.usd);
    end if;
    assert r#>>'{job,status}'='completed' and (r#>>'{job,unit_credit_cost}')::numeric=item.price,r::text;
    assert r#>>'{job,svg_cost_status}'=item.evidence and (r#>>'{job,svg_reserved_credits}')::numeric=item.cap;
    assert public.apply_dynamic_svg_job(owner,rid,tok,files,0.27)=r;
    assert public.apply_image_tier_job(owner,rid,'failed')=r;
    assert (select balance=before_balance-item.price and total_spent=before_spent+item.price
      and total_refunded=before_refunded+item.cap-item.price from public.credit_accounts where user_id=u);
    assert (select charged_credits=item.price and reserved_credits=item.cap and metadata->>'svg_cost_status'=item.evidence
      from public.generation_jobs where id=gen);
    assert (select sum(delta)=-item.price and count(*) filter(where type='spend')=1
      and count(*) filter(where type='refund')=case when item.price=item.cap then 0 else 1 end
      from public.credit_transactions where job_id=gen);
  end loop;

  -- Reference, output format or resolution changes on the same request cannot
  -- substitute a new price. Keep pre-release SVG and PNG snapshots untouched.
  rid:=gen_random_uuid(); tok:=gen_random_uuid();
  perform public.begin_nano3_svg_job(owner,u,rid,'platform',nano,1,fp,'x',0,'1K');
  r:=public.begin_nano3_svg_job_v4(owner,u,rid,'platform',nano,1,fp,'x',0,'1K');
  assert r->>'existing'='true' and (r#>>'{job,unit_credit_cost}')::numeric=1.5 and r#>>'{job,svg_dynamic}'='false';
  perform public.apply_image_tier_job(owner,rid,'submitted','v3_svg_fixture');
  perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',tok);
  assert public.apply_dynamic_svg_job(owner,rid,tok,files,0.11)->>'code'='IMAGE_TASK_NOT_FOUND';
  perform public.apply_image_tier_job(owner,rid,'completed',null,files,tok);
  assert (select charged_credits=1.5 from public.generation_jobs where request_id=rid);

  rid:=gen_random_uuid();
  perform public.begin_image_tier_job(owner,u,rid,'platform',nano,1,fp,'x',0,'4K');
  r:=public.begin_image_tier_job_v4(owner,u,rid,'platform',nano,1,fp,'x',0,'4K');
  assert r->>'existing'='true' and (r#>>'{job,unit_credit_cost}')::numeric=2;
  perform public.apply_image_tier_job(owner,rid,'failed');

  update public.credit_accounts set balance=5.99 where user_id=u;
  rid:=gen_random_uuid();
  r:=public.begin_nano3_svg_job_v4(owner,u,rid,'platform',nano,1,fp,'x',0,'2K');
  assert r->>'code'='CREDITS_INSUFFICIENT' and (r->>'required')::numeric=6;
  assert not exists(select from public.generation_jobs where request_id=rid);
  assert not exists(select from public.apimart_image_jobs where request_id=rid);
  update public.credit_accounts set balance=6 where user_id=u;
  r:=public.begin_nano3_svg_job_v4(owner,u,rid,'platform',nano,1,fp,'x',0,'2K');
  assert (r->>'balance')::numeric=0;
  perform public.apply_image_tier_job(owner,rid,'submitted','v4_retry_fixture');
  perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',tok);
  perform public.apply_image_tier_job(owner,rid,'retry',null,'[]',tok);
  assert public.apply_dynamic_svg_job(owner,rid,tok,files,0.11)->>'code'='IMAGE_SAVE_CONFLICT';
  perform public.apply_image_tier_job(owner,rid,'failed');
  perform public.apply_image_tier_job(owner,rid,'failed');
  assert public.apply_dynamic_svg_job(owner,rid,tok,files,0.25)#>>'{job,status}'='failed';
  assert (select balance=6 from public.credit_accounts where user_id=u);

  rid:=gen_random_uuid();
  r:=public.begin_nano3_svg_job_v4(owner,u,rid,'own_key',nano,1,fp,'x',0,'2K');
  assert (r#>>'{job,unit_credit_cost}')::numeric=0 and r#>>'{job,svg_dynamic}'='false';
  perform public.apply_image_tier_job(owner,rid,'submitted','v4_own_fixture');
  perform public.apply_image_tier_job(owner,rid,'claim',null,'[]',tok);
  perform public.apply_image_tier_job(owner,rid,'completed',null,files,tok);
  assert not exists(select from public.credit_transactions where job_id=(r#>>'{job,generation_job_id}')::uuid);
  assert (select balance=6 from public.credit_accounts where user_id=u);
end;
$$;
rollback;
