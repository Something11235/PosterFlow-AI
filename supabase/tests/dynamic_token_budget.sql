-- Run in a scratch database with migrations applied. No model calls.
begin;
set local plpgsql.check_asserts=on;
update private.supplier_price_cards set prices='{
  "gpt-6.3-astra":{"input":24,"output":120,"cache_read":1.2,"cache_write":30},
  "gpt-6.2-sol":{"input":12,"output":60,"cache_read":0.6,"cache_write":15},
  "deepseek-v4.1-flash":{"input":12,"output":48,"cache_read":0.24},
  "deepseek_peak":{"input":12,"output":48,"cache_read":0.24}
}' where model='buytoken';
do $$
declare
  uid uuid:=gen_random_uuid(); rid uuid:=gen_random_uuid(); other uuid:=gen_random_uuid();
  ppt uuid:=gen_random_uuid(); fp text:=repeat('a',64); model_id text:='gpt-6.3-astra';
  counts jsonb:='{"status":"confirmed","input_tokens":1000,"output_tokens":1000,"total_tokens":2000,
                  "cache_read_tokens":400,"cache_miss_tokens":600,"cache_write_tokens":200}';
  r jsonb; initial jsonb; rpc text:='public.extend_text_budget(text,uuid,uuid,numeric,text)';
begin
  assert not has_function_privilege('anon',rpc,'execute');
  assert not has_function_privilege('authenticated',rpc,'execute');
  assert has_function_privilege('service_role',rpc,'execute');
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','test_'||left(uid::text,10)));
  update public.credit_accounts set balance=.2,total_spent=0,total_refunded=0 where user_id=uid;

  set local role service_role;
  initial:=public.begin_ai_chat_request(uid,rid,model_id,'game_free',fp,20000,16000);
  assert (initial#>>'{meter,held}')::numeric=.05 and (initial#>>'{meter,available}')::numeric=.2;
  assert not (public.begin_ai_chat_request(uid,rid,model_id,'game_free',fp,20000,16000) ? 'meter');
  r:=public.begin_ppt_request(uid,ppt,model_id,'chat',fp,15000,2000);
  assert (r#>>'{meter,available}')::numeric=.15;
  r:=public.extend_text_budget('ai_chat',uid,rid,.10001,'<html>');
  assert (r->>'held')::numeric=.1001;
  assert public.extend_text_budget('ai_chat',uid,rid,.10001,'<html>')=r;
  begin
    perform public.extend_text_budget('ai_chat',other,rid,.15,null);
    raise exception 'wrong account succeeded';
  exception when raise_exception then
    assert sqlerrm='missing credit account';
  end;
  r:=public.finish_ai_chat_request(uid,rid,null,counts||'{"checkpoint_source":"<html><body>"}','AI_CHAT_TIMEOUT');
  assert r#>>'{request,status}'='failed' and r#>>'{request,checkpoint_source}'='<html><body>';
  assert r#>>'{request,billing,status}'='settled' and (r#>>'{request,billing,charged_credits}')::numeric=.1361;
  assert not (r#>'{request,billing,usage}' ? 'checkpoint_source');
  assert public.finish_ai_chat_request(uid,rid,null,null,'AI_CHAT_TIMEOUT')=r;
  begin
    perform public.extend_text_budget('ai_chat',uid,rid,.15,null);
    raise exception 'late extension accepted';
  exception when raise_exception then
    assert sqlerrm='inactive request';
  end;
  r:=public.finish_ppt_request(uid,ppt,'{"reply":"ok"}',counts,null);
  assert (r#>>'{request,billing,charged_credits}')::numeric=.0639;
  assert public.begin_ai_chat_request(uid,other,model_id,'chat',fp,1000,1000)->>'code'='INSUFFICIENT_CREDITS';
  reset role;
  assert (select balance=0 and total_spent=.2 from public.credit_accounts where user_id=uid);
  assert (select count(*)=2 from public.credit_transactions where user_id=uid and type='spend');
  assert not exists(select 1 from public.credit_transactions where user_id=uid and metadata::text like '%<html>%');

  update public.credit_accounts set balance=.01 where user_id=uid;
  r:=public.begin_ai_chat_request(uid,other,model_id,'3d_free',fp,20000,16000);
  assert (r#>>'{meter,held}')::numeric=.01;
  perform public.extend_text_budget('ai_chat',uid,other,.01,'// unfinished');
  r:=public.finish_ai_chat_request(uid,other,null,null,'AI_CHAT_RESPONSE_INTERRUPTED');
  assert r#>>'{request,checkpoint_source}'='// unfinished' and (r#>>'{request,billing,charged_credits}')::numeric=0;
  assert (select balance=.01 from public.credit_accounts where user_id=uid);
end; $$;
rollback;
