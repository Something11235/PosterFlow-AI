-- Local isolated database only. All fixtures roll back.
begin;
insert into auth.users(id,email,email_confirmed_at)
values('a4310000-0000-4000-8000-000000000045','kling-test@example.invalid',now());
select public.ensure_signup_bonus('a4310000-0000-4000-8000-000000000045');
do $$
declare
 u constant uuid := 'a4310000-0000-4000-8000-000000000045';
 owner constant text := 'user-'||u::text;
 ownkey constant text := owner||'-'||repeat('c',64);
 fp constant text := repeat('b',64);
 base constant jsonb := '{"model":"kling-v4.5-preview","prompt":"test","duration":5,"resolution":"1080p","aspect_ratio":"16:9","nsfw_check":false}';
 frames constant jsonb := '[{"id":"a","kind":"image","role":"first_frame"},{"id":"b","kind":"image","role":"last_frame"}]';
 rid uuid:=gen_random_uuid();
 result jsonb;
begin
 update public.credit_accounts set balance=500 where user_id=u;
 assert not has_function_privilege('authenticated','public.begin_kling45_job(text,uuid,uuid,text,text,text,jsonb,jsonb)','execute');
 assert not has_function_privilege('anon','public.apply_kling45_job(text,uuid,text,text,text,jsonb,numeric,bigint)','execute');
 assert public.begin_kling45_job(owner,u,rid,'platform','generate',fp,base,frames-0)->>'code'='VIDEO_REFERENCE_INVALID';
 assert public.begin_kling45_job(owner,u,rid,'platform','generate',fp,base||'{"resolution":"720p"}','[]')->>'code'='INVALID_VIDEO_INPUT';
 result:=public.begin_kling45_job(owner,u,rid,'platform','generate',fp,base,frames);
 assert (result#>>'{job,estimated_credits}')::numeric=22 and (result#>>'{job,reserved_credits}')::numeric=35.5,result::text;
 assert public.begin_kling45_job(owner,u,rid,'platform','generate',fp,base,frames)->>'existing'='true';
 perform public.apply_kling45_job(owner,rid,'submitted','task_kling45_one');
 result:=public.apply_kling45_job(owner,rid,'completed');
 assert result->>'billing_pending'='true',result::text;
 result:=public.apply_kling45_job(owner,rid,'completed',p_cost_usd=>0.99265);
 assert (result#>>'{job,charged_credits}')::numeric=22,result::text;
 perform public.apply_kling45_job(owner,rid,'completed',p_cost_usd=>0.99265);
 rid:=gen_random_uuid();
 result:=public.begin_kling45_job(owner,u,rid,'platform','generate',fp,base||'{"resolution":"480p"}','[]');
 assert (result#>>'{job,estimated_credits}')::numeric=6 and (result#>>'{job,reserved_credits}')::numeric=9.5,result::text;
 perform public.apply_kling45_job(owner,rid,'failed');
 perform public.apply_kling45_job(owner,rid,'failed');
 rid:=gen_random_uuid();
 result:=public.begin_kling45_job(ownkey,u,rid,'own_key','generate',fp,base||'{"duration":45}','[]');
 assert (result#>>'{job,reserved_credits}')::numeric=0,result::text;
 perform public.apply_kling45_job(ownkey,rid,'submitted','task_kling45_two');
 result:=public.apply_kling45_job(ownkey,rid,'completed');
 assert result#>>'{job,billing_status}'='not_applicable',result::text;
 assert (select balance from public.credit_accounts where user_id=u)=478;
end;
$$;
rollback;
