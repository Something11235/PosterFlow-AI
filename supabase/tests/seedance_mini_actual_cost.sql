-- Isolated fixtures only. Preserve old seconds-based jobs during a rolling deployment.
begin;
insert into auth.users(id,email,email_confirmed_at)
values('a4180000-0000-4000-8000-000000000018','mini-cost-test@example.invalid',now());
select public.ensure_signup_bonus('a4180000-0000-4000-8000-000000000018');
do $$
declare
  u constant uuid := 'a4180000-0000-4000-8000-000000000018';
  owner constant text := 'user-'||u::text;
  ownkey constant text := owner||'-'||repeat('c',64);
  fp constant text := repeat('b',64);
  base constant jsonb := '{"model":"seedance-2.0-mini","prompt":"fixture","duration":5,"resolution":"480p","size":"16:9"}';
  mixed constant jsonb := '[{"id":"a","kind":"audio","duration_ms":3000},{"id":"i","kind":"image"},
                            {"id":"v","kind":"video","duration_ms":3000},{"id":"w","kind":"video","duration_ms":2001}]';
  old_rid constant uuid := gen_random_uuid();
  rid uuid := gen_random_uuid();
  today date := (now() at time zone 'Asia/Shanghai')::date;
  result jsonb;
  jid uuid;
begin
  update public.credit_accounts set balance=1000,total_spent=0,total_refunded=0 where user_id=u;
  assert not has_function_privilege('authenticated','public.begin_seedance_mini_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','execute');
  assert not has_function_privilege('anon','public.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert not has_function_privilege('authenticated','private.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
  assert not has_function_privilege('authenticated','public.apply_video_job(text,uuid,text,text,text,jsonb)','execute');
  assert has_function_privilege('service_role','public.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');

  -- The new endpoint respects existing reservations, even if the provider reports a very different cost.
  result:=public.begin_video_job(owner,u,old_rid,'platform','generate',fp,base,'[]');
  assert (result#>>'{job,reserved_credits}')::numeric=2.5;
  result:=public.begin_seedance_mini_job(owner,u,old_rid,'platform','generate',fp,base,'[]');
  assert (result->>'existing')::boolean and result#>>'{job,pricing_profile}' is null;
  result:=public.apply_seedance_mini_job(owner,old_rid,'completed',p_cost_usd=>1);
  assert (result#>>'{job,charged_credits}')::numeric=2.5 and (result->>'balance')::numeric=997.5;

  -- Inputs cannot choose prices or impersonate another owner.
  assert public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base||'{"unit_credit_cost":0}','[]')->>'code'='INVALID_VIDEO_INPUT';
  assert public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base||'{"resolution":"1080p"}','[]')->>'code'='INVALID_VIDEO_INPUT';
  assert public.begin_seedance_mini_job(ownkey,u,rid,'platform','generate',fp,base,'[]')->>'code'='INVALID_VIDEO_INPUT';
  assert public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base,'[{"id":"v","kind":"video"}]')->>'code'='VIDEO_REFERENCE_DURATION';
  assert public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base,
    '[{"id":"v","kind":"video","duration_ms":15000},{"id":"w","kind":"video","duration_ms":2000}]')->>'code'='VIDEO_REFERENCE_DURATION';

  result:=public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base,'[]');
  jid:=(result#>>'{job,id}')::uuid;
  assert (result->>'balance')::numeric=994 and (result#>>'{job,reserved_credits}')::numeric=3.5,result::text;
  assert (result#>>'{job,pricing_profile,estimated_usd}')::numeric=0.090756 and (result#>>'{job,estimated_credits}')::numeric=2.5;
  assert (public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base,'[]')->>'existing')::boolean;
  assert public.begin_seedance_mini_job(owner,u,rid,'platform','generate',repeat('f',64),base,'[]')->>'code'='VIDEO_REQUEST_CONFLICT';
  assert public.apply_seedance_mini_job(ownkey,rid,'failed')->>'code'='VIDEO_NOT_FOUND';
  result:=public.apply_seedance_mini_job(owner,rid,'submission_unknown');
  assert result#>>'{job,billing_status}'='reserved';
  perform public.apply_seedance_mini_job(owner,rid,'submitted','task_mini_cost_one');
  assert public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>-1)->>'code'='VIDEO_BILLING_INVALID';
  -- Old pollers and missing/zero provider costs must not spend the whole reserve.
  result:=public.apply_video_job(owner,rid,'completed');
  assert (result->>'billing_pending')::boolean and result#>>'{job,billing_status}'='awaiting_provider';
  result:=public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>0);
  assert result#>>'{job,billing_status}'='awaiting_provider';
  result:=public.apply_seedance_mini_job(owner,rid,'failed');
  assert result#>>'{job,billing_status}'='awaiting_provider';
  assert (select balance from public.credit_accounts where user_id=u)=994;
  result:=public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>0.08,p_tokens=>200);
  assert result#>>'{job,billing_status}'='settled' and (result#>>'{job,charged_credits}')::numeric=2;
  assert (result#>>'{job,provider_cost_usd}')::numeric=0.08 and (result#>>'{job,completion_tokens}')::bigint=200;
  perform public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>0.8);
  perform public.apply_video_job(owner,rid,'failed');
  assert (select balance=995.5 and total_spent=4.5 and total_refunded=1.5 from public.credit_accounts where user_id=u);
  assert (select count(*)=3 and sum(delta)=-2 from public.credit_transactions where video_job_id=jid);
  result:=public.get_admin_music_overview(today,today,'mini-cost-test',100);
  assert exists(select from jsonb_array_elements(result->'video_jobs') item where item->>'request_id'=old_rid::text and item->>'billing_unit'='second');
  assert exists(select from jsonb_array_elements(result->'video_jobs') item where item->>'request_id'=rid::text and item->>'billing_unit'='actual_cost');

  -- Only video contributes reference seconds. Keep fractional seconds through the estimate and reserve.
  rid:=gen_random_uuid();
  result:=public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base,mixed);
  assert (result#>>'{job,reference_duration_ms}')::integer=5001 and (result#>>'{job,pricing_profile,estimated_usd}')::numeric=0.110491048;
  assert (result#>>'{job,estimated_credits}')::numeric=2.5 and (result#>>'{job,reserved_credits}')::numeric=4;
  perform public.apply_seedance_mini_job(owner,rid,'failed');
  perform public.apply_seedance_mini_job(owner,rid,'failed');
  rid:=gen_random_uuid();
  result:=public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base||'{"resolution":"720p"}',mixed);
  assert (result#>>'{job,estimated_credits}')::numeric=5.5 and (result#>>'{job,reserved_credits}')::numeric=8.5;
  assert (result#>>'{job,pricing_profile,estimated_usd}')::numeric=0.23762376;
  perform public.apply_seedance_mini_job(owner,rid,'rejected');
  assert (select balance=995.5 and total_refunded=14 from public.credit_accounts where user_id=u);

  -- Own keys and asset reviews are never charged.
  rid:=gen_random_uuid();
  result:=public.begin_seedance_mini_job(ownkey,u,rid,'own_key','generate',fp,base,'[]');
  assert (result#>>'{job,reserved_credits}')::numeric=0;
  result:=public.apply_seedance_mini_job(ownkey,rid,'completed',p_cost_usd=>10);
  assert result#>>'{job,billing_status}'='not_applicable' and (result#>>'{job,charged_credits}')::numeric=0;
  rid:=gen_random_uuid();
  result:=public.begin_seedance_mini_job(owner,u,rid,'platform','asset_review',fp,'{}','[{"id":"i","kind":"image"}]');
  assert (result#>>'{job,reserved_credits}')::numeric=0;
  result:=public.apply_seedance_mini_job(owner,rid,'completed',p_assets=>'[{"id":"i","kind":"image","status":"Active","asset_url":"asset://test_mini"}]');
  assert result#>>'{job,billing_status}'='not_applicable' and (result#>>'{job,charged_credits}')::numeric=0;
  assert (select balance from public.credit_accounts where user_id=u)=995.5;

  -- Insufficient balance at settlement pins the original provider cost, including on retries.
  rid:=gen_random_uuid();
  update public.credit_accounts set balance=6.5 where user_id=u;
  result:=public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base||'{"resolution":"720p"}','[]');
  assert result->>'code'='CREDITS_INSUFFICIENT' and (result->>'required')::numeric=7;
  update public.credit_accounts set balance=7 where user_id=u;
  result:=public.begin_seedance_mini_job(owner,u,rid,'platform','generate',fp,base||'{"resolution":"720p"}','[]');
  assert (result#>>'{job,estimated_credits}')::numeric=4.5 and (result#>>'{job,pricing_profile,estimated_usd}')::numeric=0.195172;
  jid:=(result#>>'{job,id}')::uuid;
  result:=public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>0.4,p_tokens=>300);
  assert result#>>'{job,billing_status}'='awaiting_balance' and (result->>'required_credits')::numeric=2;
  assert public.begin_seedance_mini_job(owner,u,gen_random_uuid(),'platform','generate',fp,base,'[]')->>'code'='VIDEO_UNSETTLED_BALANCE';
  perform public.apply_seedance_mini_job(owner,rid,'failed');
  update public.credit_accounts set balance=3 where user_id=u;
  result:=public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>0.2,p_tokens=>100);
  assert (result#>>'{job,charged_credits}')::numeric=9 and (result#>>'{job,completion_tokens}')::bigint=300;
  assert (result->>'balance')::numeric=1;
  perform public.apply_seedance_mini_job(owner,rid,'completed',p_cost_usd=>0.4);
  assert (select count(*)=3 and sum(delta)=-9 from public.credit_transactions where video_job_id=jid);
  assert (select balance=1 and total_spent=13.5 from public.credit_accounts where user_id=u);
end;
$$;
rollback;
