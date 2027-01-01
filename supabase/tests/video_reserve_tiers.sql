-- Local rollback-only regression. No provider call or real account.
begin;
set local plpgsql.check_asserts=on;
insert into auth.users(id,email,email_confirmed_at)
values('2888b6ca-4ff9-4646-bad0-b5a12a4f219c','video-hold@example.invalid',now());
select public.ensure_signup_bonus('2888b6ca-4ff9-4646-bad0-b5a12a4f219c');
do $test$
declare
  u constant uuid:='2888b6ca-4ff9-4646-bad0-b5a12a4f219c';
  owner_id constant text:='user-'||u::text;
  rid uuid:=gen_random_uuid();
  fp constant text:=repeat('7',64);
  params constant jsonb:='{"model":"seedance-2-6","resolution":"1080p","duration":5,"prompt":"fixture",
    "size":"adaptive","omni_reference_task_type":"auto","tools":[],"generate_audio":true,
    "watermark":false,"nsfw_check":false,"output_format":"mp4","return_last_frame":false}';
  original constant jsonb:='{"version":"seedance20-usd7-cny038-markup20-half-v2","markup":"1.2"}';
  helper constant regprocedure:='private.video_reserve_quote(text,jsonb,text,integer,bigint,numeric,numeric)'::regprocedure;
  item record;
  q record;
  result jsonb;
  before_tx bigint;
  created_video_id uuid;
  stored jsonb;
begin
  assert not has_function_privilege('anon',helper,'execute');
  assert not has_function_privilege('authenticated',helper,'execute');
  assert not has_function_privilege('service_role',helper,'execute');
  for item in select * from (values
    ('720p',5,0,110.5,76),('720p',-1,0,110.5,83),('720p',5,1000,110.5,83),
    ('4K',5,0,110.5,110.5),('4k',-1,1000,110.5,110.5),('720p',-1,0,70.5,70.5)
  ) as cases(res,seconds,ms,ceiling,expected) loop
    select * into strict q from private.video_reserve_quote('seedance-2.0',original,item.res,item.seconds,item.ms,69,item.ceiling);
    assert q.credits=item.expected and q.snapshot @> original;
    if lower(item.res)='4k' then assert q.snapshot=original; end if;
  end loop;
  select * into strict q from private.video_reserve_quote('seedance-2.0','{"version":"future"}','720p',5,0,69,110.5);
  assert q.credits=110.5 and q.snapshot='{"version":"future"}'::jsonb;
  select * into strict q from private.video_reserve_quote('future-model',original,'720p',5,0,69,110.5);
  assert q.credits=110.5 and q.snapshot=original;
  select * into strict q from private.video_reserve_quote('seedance-2-6-flash','{"version":"seedance26-flash-gold-half-v1"}','720p',5,0,9,14.5);
  assert q.credits=14.5 and not (q.snapshot ? 'reserve_policy');

  -- A 69-credit estimate needs 83 total, not 83 on top of the estimate.
  update private.supplier_price_cards set prices=null where model='seedance-2-6';
  update public.credit_accounts set balance=82.5,total_spent=0,total_refunded=0 where user_id=u;
  select count(*) into before_tx from public.credit_transactions where user_id=u;
  result:=public.begin_seedance26_job(owner_id,u,rid,'platform','generate',fp,params,'[]');
  assert result->>'code'='CREDITS_INSUFFICIENT' and (result->>'required')::numeric=83,result::text;
  assert not exists(select from public.video_jobs where user_id=u);
  assert (select count(*) from public.credit_transactions where user_id=u)=before_tx;
  assert (select balance from public.credit_accounts where user_id=u)=82.5;
  update public.credit_accounts set balance=83 where user_id=u;
  result:=public.begin_seedance26_job(owner_id,u,rid,'platform','generate',fp,params,'[]');
  assert (result#>>'{job,estimated_credits}')::numeric=69 and (result#>>'{job,reserved_credits}')::numeric=83,result::text;
  assert (result->>'balance')::numeric=0;
  stored:=result#>'{job,pricing_profile}';
  created_video_id:=(result#>>'{job,id}')::uuid;
  assert stored @> '{"reserve_policy":"video-tiers-v1","reserve_basis":"estimated_credits","reserve_multiplier":1.2}'::jsonb;
  result:=public.begin_seedance26_job(owner_id,u,rid,'platform','generate',fp,params,'[]');
  assert result->>'existing'='true' and result#>'{job,pricing_profile}'=stored;
  result:=public.apply_seedance26_job(owner_id,rid,'completed',p_cost_usd=>3.1104);
  assert (result#>>'{job,charged_credits}')::numeric=69 and (result->>'balance')::numeric=14,result::text;
  perform public.apply_seedance26_job(owner_id,rid,'completed',p_cost_usd=>900);
  assert (select balance from public.credit_accounts where user_id=u)=14;
  assert (select count(*) from public.credit_transactions where video_job_id=created_video_id and type='spend')=1;
  assert (select -sum(delta) from public.credit_transactions where video_job_id=created_video_id)=69;

  -- Reusing a request from before the migration must not recalculate or re-freeze it.
  rid:=gen_random_uuid();
  update public.credit_accounts set balance=160 where user_id=u;
  result:=public.begin_seedance26_job(owner_id,u,rid,'platform','generate',fp,params,'[]');
  assert result->>'ok'='true';
  update public.video_jobs set reserved_credits=110.5,pricing_profile=pricing_profile-'reserve_policy'-'reserve_multiplier'-'reserve_basis'
    where user_id=u and request_id=rid;
  update public.credit_accounts set balance=49.5 where user_id=u;
  select count(*) into before_tx from public.credit_transactions where user_id=u;
  result:=public.begin_seedance26_job(owner_id,u,rid,'platform','generate',fp,params,'[]');
  assert result->>'existing'='true' and (result#>>'{job,reserved_credits}')::numeric=110.5;
  assert not ((result#>'{job,pricing_profile}') ? 'reserve_policy');
  assert (select count(*) from public.credit_transactions where user_id=u)=before_tx;
  assert (select balance from public.credit_accounts where user_id=u)=49.5;
  perform public.apply_seedance26_job(owner_id,rid,'failed');
  perform public.apply_seedance26_job(owner_id,rid,'failed');
  assert (select balance from public.credit_accounts where user_id=u)=160;
end
$test$;
rollback;
