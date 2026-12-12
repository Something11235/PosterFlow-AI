-- Synthetic accounts, no provider calls.
begin;
set local plpgsql.check_asserts=on;
do $$
declare
  uid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); fp text:=repeat('a',64);
  astra text:='gpt-6.3-astra'; flash text:='deepseek-v4.1-flash';
  counts jsonb:='{"status":"confirmed","input_tokens":1000,"cache_read_tokens":400,"output_tokens":100,"total_tokens":1100}';
  job jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','astra_'||left(uid::text,10)));
  update public.credit_accounts set balance=10,total_spent=0 where user_id=uid;
  assert not has_function_privilege('authenticated','public.apply_tavern_request(uuid,uuid,text,jsonb,text,text)','execute');
  assert private.quote_tavern_credits(astra,counts||'{"cache_write_tokens":650}') is null;
  assert private.quote_tavern_credits(astra,counts||'{"input_tokens":272000,"total_tokens":272100,"cache_write_tokens":200}')=6.5321;
  assert private.quote_tavern_credits(astra,counts||'{"input_tokens":272001,"total_tokens":272101,"cache_write_tokens":200}')=13.0583;
  -- Past quotes stay reproducible, but no new Astra hold or switch is allowed.
  job:=public.begin_tavern_request_with_input(uid,rid,fp,astra,'chat',1,'test');
  assert job->>'code'='TAVERN_INPUT_INVALID';
  assert (select balance=10 from public.credit_accounts where user_id=uid);
  job:=public.begin_tavern_request_with_input(uid,rid,fp,flash,'chat',1,'test');
  assert job->>'leader'='true';
  assert public.apply_tavern_request(uid,rid,'fallback')->>'code'='TAVERN_EVENT_INVALID';
  job:=public.apply_tavern_request(uid,rid,'completed',counts,'reply');
  assert job#>>'{request,model}'=flash and (job#>>'{request,charged_credits}')::numeric=0.0061;
  assert public.begin_tavern_request_with_input(uid,rid,fp,flash,'chat',1,'test')->>'leader'='false';
  assert (select total_spent=0.0061 and balance=9.9939 from public.credit_accounts where user_id=uid);
end; $$;
rollback;
