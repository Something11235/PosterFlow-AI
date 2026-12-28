begin;
set local plpgsql.check_asserts=on;
do $$
declare
  u uuid:=gen_random_uuid(); other_user uuid:=gen_random_uuid(); task uuid:=gen_random_uuid();
  rid uuid:=gen_random_uuid(); billing uuid:=gen_random_uuid();
  fn text:='public.agent_checkpoint_v1(uuid,text,uuid,bigint,jsonb,jsonb)';
  state jsonb:=jsonb_build_object('id',task,'version',1,'status','running','steps','[{"state":"done"},{"state":"running"}]'::jsonb,'spent',0);
  ticket jsonb:=jsonb_build_object('rid',rid,'source','platform','runner','image','model','fixture-image','limit',10000);
  value jsonb;
begin
  assert not has_function_privilege('anon',fn,'execute');
  assert not has_function_privilege('authenticated',fn,'execute');
  assert has_function_privilege('service_role',fn,'execute');
  assert not has_table_privilege('authenticated','private.agent_tasks','select');
  assert not has_table_privilege('service_role','private.agent_tickets','insert');
  insert into auth.users(id,email,email_confirmed_at) values
    (u,'agent-one@example.invalid',now()),(other_user,'agent-two@example.invalid',now());
  perform public.ensure_signup_bonus(u);
  perform public.ensure_signup_bonus(other_user);
  update public.credit_accounts set balance=5 where user_id=u;
  value:=public.agent_checkpoint_v1(u,'save',task,0,state,null);
  assert value#>>'{task,revision}'='1';
  assert public.agent_checkpoint_v1(other_user,'get',task,null,null,null)->>'task' is null;
  assert jsonb_array_length(public.agent_checkpoint_v1(other_user,'list',null,null,null,null)->'tasks')=0;
  assert public.agent_checkpoint_v1(u,'list',null,null,null,null)#>>'{tasks,0,done}'='1';
  assert public.agent_checkpoint_v1(u,'save',task,0,state,ticket)->>'code'='AGENT_CONFLICT';
  assert public.agent_checkpoint_v1(u,'save',task,1,state,ticket||'{"limit":50001}'::jsonb)->>'code'='AGENT_BALANCE';
  value:=public.agent_checkpoint_v1(u,'save',task,1,state,ticket);
  assert value#>>'{task,revision}'='2';
  assert public.agent_checkpoint_v1(u,'save',task,2,state,ticket)->>'code'='AGENT_DUPLICATE';
  assert public.agent_checkpoint_v1(u,'bill',task,null,null,ticket)->>'receipt' is null;
  begin
    insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,requested_count,reserved_credits)
      values(u,rid,'platform','fixture','fixture-image',1,2);
    raise exception 'Allowed an over-budget submission';
  exception when sqlstate 'PT409' then assert sqlerrm='AGENT_BUDGET'; end;
  begin
    insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,requested_count,reserved_credits)
      values(u,rid,'platform','fixture','other-model',1,1);
    raise exception 'Allowed an unrequested model';
  exception when sqlstate 'PT403' then assert sqlerrm='AGENT_SCOPE'; end;
  insert into public.generation_jobs(id,user_id,request_id,billing_mode,provider,model,requested_count,reserved_credits)
    values(billing,u,rid,'platform','fixture','fixture-image',1,1);
  assert public.agent_checkpoint_v1(u,'bill',task,null,null,ticket)->>'receipt' is null;
  update public.generation_jobs set status='succeeded',charged_credits=0.6257 where id=billing;
  value:=public.agent_checkpoint_v1(u,'bill',task,null,null,ticket);
  assert value#>>'{receipt,units}'='6257' and value#>>'{receipt,status}'='completed';
  assert public.agent_checkpoint_v1(u,'bill',task,null,null,ticket||'{"units":100}'::jsonb)=value;
  assert public.agent_checkpoint_v1(other_user,'bill',task,null,null,ticket)->>'receipt' is null;
  assert public.agent_checkpoint_v1(u,'bill',gen_random_uuid(),null,null,ticket)->>'receipt' is null;
  assert (select balance=5 from public.credit_accounts where user_id=u);
  ticket:=ticket||jsonb_build_object('rid',gen_random_uuid(),'source','own_key','runner','chat','limit',0);
  assert public.agent_checkpoint_v1(u,'save',task,2,state,ticket)#>>'{task,revision}'='3';
  assert public.agent_checkpoint_v1(u,'external',task,null,null,ticket||'{"status":"completed"}'::jsonb)#>>'{receipt,units}'='0';
  assert public.agent_checkpoint_v1(u,'external',task,null,null,ticket||'{"status":"failed"}'::jsonb)#>>'{receipt,status}'='completed';
  -- Supplier reports 60 s for a 5 s estimate. No authorisation means no overdraft,
  -- even on background callbacks or when the wallet has plenty of credit.
  rid:=gen_random_uuid();
  ticket:=jsonb_build_object('rid',rid,'source','platform','runner','audio','model','seed-audio-1.5','limit',3000);
  assert public.agent_checkpoint_v1(u,'save',task,3,state,ticket)#>>'{task,revision}'='4';
  perform public.begin_seed_audio_job('user-'||u,u,rid,'platform','generate',repeat('a',64),'text',5000,'text',0.30);
  perform public.apply_seed_audio_job('user-'||u,rid,'submitted','ref_'||rid);
  value:=public.apply_seed_audio_job('user-'||u,rid,'completed',null,null,null,60000);
  assert value#>>'{job,billing_status}'='awaiting_balance';
  perform public.apply_seed_audio_job('user-'||u,rid,'completed',null,null,null,60000);
  assert (select balance=4.70 from public.credit_accounts where user_id=u);
  value:=public.agent_checkpoint_v1(u,'bill',task,null,null,ticket);
  assert value#>>'{receipt,status}'='approval' and value#>>'{receipt,units}'='33500';
  ticket:=ticket||'{"action":"approve"}'::jsonb;
  assert public.agent_checkpoint_v1(u,'save',task,4,state,ticket)->>'code'='AGENT_CONFLICT';
  assert public.agent_checkpoint_v1(u,'save',task,4,state,ticket||'{"limit":33500}'::jsonb)#>>'{task,revision}'='5';
  perform public.apply_seed_audio_job('user-'||u,rid,'completed',null,null,null,60000);
  perform public.apply_seed_audio_job('user-'||u,rid,'completed',null,null,null,60000);
  value:=public.agent_checkpoint_v1(u,'bill',task,null,null,ticket);
  assert value#>>'{receipt,status}'='completed' and value#>>'{receipt,units}'='33500';
  assert (select balance=1.65 from public.credit_accounts where user_id=u);
  assert not has_table_privilege('authenticated','private.agent_task_versions','select');
  assert public.agent_checkpoint_v1(u,'save',task,5,state||'{"version":2}'::jsonb,null)#>>'{task,revision}'='6';
  assert public.agent_checkpoint_v1(u,'history',task,null,null,null)#>>'{versions,0,version}'='1';
  assert public.agent_checkpoint_v1(u,'version',task,1,null,null)#>>'{task,revision}'='5';
  assert public.agent_checkpoint_v1(u,'save',task,6,state,null)->>'code'='AGENT_CONFLICT';
  assert public.agent_checkpoint_v1(u,'get',task,null,null,null)#>>'{task,version}'='2';
  assert public.agent_checkpoint_v1(other_user,'version',task,1,null,null)->>'task' is null;
  assert public.agent_checkpoint_v1(other_user,'history',task,null,null,null)->'versions'='[]'::jsonb;
  update public.profiles set status='frozen' where id=u;
  assert public.agent_checkpoint_v1(u,'get',task,null,null,null)->>'code'='AGENT_SCOPE';
end; $$;
rollback;
