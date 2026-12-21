-- Isolated database only. All fixtures are rolled back.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid();
  x uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); z uuid:=gen_random_uuid();
  first_ticket uuid; second_ticket uuid; third_ticket uuid; r jsonb;
begin
  assert not has_function_privilege('authenticated','public.generation_queue_step(text,uuid,text,integer,uuid,uuid)','execute');
  assert not has_table_privilege('anon','private.generation_queue','select');
  r:=public.generation_queue_step('enter',a,'tts',1,x);
  assert r->>'state'='running';
  first_ticket:=(r->>'ticket')::uuid;
  assert public.generation_queue_step('enter',a,'tts',1,x)->>'state'='duplicate';
  assert public.generation_queue_step('enter',b,'text',1,x)->>'state'='running';
  r:=public.generation_queue_step('enter',b,'tts',1,y);
  assert r->>'state'='waiting' and r->>'ahead'='0';
  second_ticket:=(r->>'ticket')::uuid;
  r:=public.generation_queue_step('enter',a,'tts',1,z);
  assert r->>'ahead'='1';
  third_ticket:=(r->>'ticket')::uuid;
  perform public.generation_queue_step('cancel',a,'tts',1,null,second_ticket);
  assert public.generation_queue_step('poll',a,'tts',1,null,second_ticket)->>'state'='expired';
  perform public.generation_queue_step('finish',a,'tts',1,x,first_ticket);
  assert public.generation_queue_step('claim',a,'tts',1,z,third_ticket)->>'state'='waiting';
  assert public.generation_queue_step('poll',b,'tts',1,null,second_ticket)->>'state'='ready';
  assert public.generation_queue_step('claim',b,'tts',1,z,second_ticket)->>'state'='expired';
  assert public.generation_queue_step('claim',b,'tts',1,y,second_ticket)->>'state'='running';
  assert public.generation_queue_step('claim',b,'tts',1,y,second_ticket)->>'state'='expired';
  perform public.generation_queue_step('cancel',a,'tts',1,null,third_ticket);
  assert public.generation_queue_step('poll',a,'tts',1,null,third_ticket)->>'state'='expired';
  update private.generation_queue set expires_at=now()-interval '1 minute' where ticket=second_ticket;
  assert public.generation_queue_step('enter',a,'tts',1,z)->>'state'='running';

  -- A provider job holds capacity after the submit response, until terminal.
  insert into auth.users(id,email,email_confirmed_at) values(a,a||'@example.invalid',now());
  insert into public.profiles(id,username,status) values(a,'queue-'||a,'active') on conflict(id) do nothing;
  insert into public.seed_audio_jobs(owner_scope,user_id,request_id,request_fingerprint,billing_mode,billing_status,
                                     task_type,price_kind,pricing_profile)
    values('user-'||a,a,x,repeat('a',64),'platform','reserved','generate','text','{}');
  r:=public.generation_queue_step('enter',a,'audio',1,x);
  perform public.generation_queue_step('finish',a,'audio',1,x,(r->>'ticket')::uuid);
  r:=public.generation_queue_step('enter',b,'audio',1,y);
  assert r->>'state'='waiting';
  update public.seed_audio_jobs set status='failed',billing_status='refunded' where request_id=x and user_id=a;
  assert public.generation_queue_step('poll',b,'audio',1,null,(r->>'ticket')::uuid)->>'state'='ready';
end;
$$;
rollback;
