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
  job:=public.begin_tavern_request_with_input(uid,rid,fp,astra,'chat',1,'test');
  assert job->>'leader'='true';
  job:=public.apply_tavern_request(uid,rid,'completed',counts||'{"cache_write_tokens":200}','reply');
  assert (job#>>'{request,charged_credits}')::numeric=0.0281;
  assert (job#>>'{request,usage,cache_write_tokens}')::int=200;
  assert public.apply_tavern_request(uid,rid,'fallback')->>'switched'='false';
  rid:=gen_random_uuid();
  job:=public.begin_tavern_request_with_input(uid,rid,fp,astra,'chat',1,'another');
  assert job->>'leader'='true';
  assert public.apply_tavern_request(uid,rid,'fallback')->>'switched'='true';
  assert public.apply_tavern_request(uid,rid,'fallback')->>'switched'='false';
  job:=public.apply_tavern_request(uid,rid,'completed',counts,'backup');
  assert job#>>'{request,model}'=flash and (job#>>'{request,charged_credits}')::numeric=0.0061;
  assert public.begin_tavern_request_with_input(uid,rid,fp,astra,'chat',1,'another')->>'leader'='false';
  assert public.begin_tavern_request_with_input(uid,rid,fp,flash,'chat',1,'another')->>'code'='TAVERN_REQUEST_CONFLICT';
  assert (select total_spent=0.0342 and balance=9.9658 from public.credit_accounts where user_id=uid);
  assert (select count(*)=1 from public.credit_transactions where user_id=uid and type='spend' and metadata->>'model'=flash);
end; $$;
rollback;
