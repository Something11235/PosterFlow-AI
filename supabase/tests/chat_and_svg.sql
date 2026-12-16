begin;
insert into auth.users(id,email,email_confirmed_at)
values ('4ead3000-0000-4000-8000-000000000001','chat-test@example.invalid',now());
select public.ensure_signup_bonus('4ead3000-0000-4000-8000-000000000001');
do $$
declare
  u constant uuid := '4ead3000-0000-4000-8000-000000000001';
  owner constant text := 'user-'||u::text;
  model constant text := 'gemini-nano-banana-3';
  fp constant text := repeat('c',64);
  rid uuid; token uuid; r jsonb; tier text;
begin
  update public.credit_accounts set balance=100 where user_id=u;
  foreach tier in array array['1K','2K'] loop
    rid := gen_random_uuid(); token := gen_random_uuid();
    r := public.begin_nano3_svg_job(owner,u,rid,'platform',model,1,fp,'',1,tier);
    assert (r#>>'{job,unit_credit_cost}')::numeric=case when tier='1K' then 1.5 else 2 end;
    assert r#>>'{job,is_svg}'='true' and r->>'existing'='false',r::text;
    assert public.begin_nano3_svg_job(owner,u,rid,'platform',model,1,fp,'',1,tier)->>'existing'='true';
    perform public.apply_image_tier_job(owner,rid,'submitted','task_nano3_fixture');
    r := public.apply_image_tier_job(owner,rid,'claim',null,'[]',token);
    assert r#>>'{job,is_svg}'='true';
    r := public.apply_image_tier_job(owner,rid,'completed',null,'["fixture_svg.png"]',token);
    assert r#>>'{job,status}'='completed',r::text;
  end loop;
  assert public.begin_nano3_svg_job(owner,u,gen_random_uuid(),'platform',model,1,fp,'x',0,'4K')->>'ok'='false';
  assert (select balance=96.5 from public.credit_accounts where user_id=u);
  rid := gen_random_uuid();
  r := public.begin_nano3_svg_job(owner,u,rid,'platform',model,1,fp,'sample',0,'2K');
  perform public.apply_image_tier_job(owner,rid,'failed');
  perform public.apply_image_tier_job(owner,rid,'failed');
  assert (select balance=96.5 from public.credit_accounts where user_id=u);
  r := public.begin_nano3_svg_job(owner||'-own',u,gen_random_uuid(),'own_key',model,1,fp,'sample',0,'2K');
  assert (r#>>'{job,unit_credit_cost}')::numeric=0;
  update public.credit_accounts set balance=1.5 where user_id=u;
  r := public.begin_nano3_svg_job(owner,u,gen_random_uuid(),'platform',model,1,fp,'sample',0,'2K');
  assert r->>'code'='CREDITS_INSUFFICIENT' and (r->>'required')::numeric=2;
  update public.credit_accounts set balance=96.5 where user_id=u;
  rid := gen_random_uuid();
  assert public.begin_ai_chat_request(u,rid,'gpt-6.3-astra','chat',fp,1500,1000)->>'leader'='true';
  assert public.begin_ai_chat_request(u,rid,'gpt-6.3-astra','chat',fp,1500,1000)->>'leader'='false';
  r := public.finish_ai_chat_request(u,rid,'{"reply":"ok"}',
    '{"status":"confirmed","input_tokens":1000,"cache_read_tokens":100,"cache_write_tokens":50,"output_tokens":250,"total_tokens":1250}',null);
  assert (r#>>'{request,billing,charged_credits}')::numeric=0.0521,r::text;
  assert public.read_ai_chat_request(u,rid)#>>'{request,reply}'='ok';
  assert public.finish_ai_chat_request(u,rid,null,null,'AI_CHAT_FAILED')=r;
  rid := gen_random_uuid();
  perform public.begin_ai_chat_request(u,rid,'deepseek-v4.1-flash','chat',fp,1500,1000);
  perform public.finish_ai_chat_request(u,rid,null,null,'AI_CHAT_FAILED');
  assert (select balance=96.4479 from public.credit_accounts where user_id=u);
end; $$;
rollback;
