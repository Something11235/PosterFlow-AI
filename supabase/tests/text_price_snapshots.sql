-- Synthetic price cards and accounts only. Fix the time band for repeatable
-- assertions and roll back the function and every fixture at the end.
begin;
set local plpgsql.check_asserts=on;
create or replace function private.buytoken_peak(at_time timestamptz) returns boolean
language sql stable set search_path='' as $$
  select current_setting('test.price_band',true)='peak';
$$;
set local test.price_band = 'normal';
update private.supplier_price_cards set prices='{
  "gpt-6.3-astra":{"input":20,"output":100,"cache_read":2,"cache_write":40},
  "gpt-6.2-sol":{"input":30,"output":60,"cache_read":3,"cache_write":36},
  "deepseek-v4.1-flash":{"input":8.03,"output":33.5,"cache_read":0.16},
  "deepseek_peak":{"input":99,"output":110,"cache_read":0.5}
}' where model='buytoken';

do $$
declare
  uid uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid();
  chat uuid:=gen_random_uuid(); ppt uuid:=gen_random_uuid(); canvas uuid:=gen_random_uuid();
  tavern uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); next_id uuid:=gen_random_uuid();
  astra text:='gpt-6.3-astra'; sol text:='gpt-6.2-sol'; flash text:='deepseek-v4.1-flash';
  fp text:=repeat('a',64); r jsonb; before_change numeric;
  counts jsonb:='{"status":"confirmed","input_tokens":1000,"cache_read_tokens":400,"cache_miss_tokens":600,"output_tokens":100,"total_tokens":1100}';
  writes jsonb:=counts||'{"cache_write_tokens":200}';
  attempts jsonb:='[{"model":"gpt-6.3-astra","outcome":"timeout"},{"model":"gpt-6.2-sol","outcome":"unavailable"},{"model":"deepseek-v4.1-flash","outcome":"succeeded"}]';
  rpc text:='public.begin_tavern_request_with_bounds(uuid,uuid,text,text,text,integer,integer,text)';
begin
  assert not has_function_privilege('authenticated',rpc,'execute') and not has_function_privilege('anon',rpc,'execute');
  assert has_function_privilege('service_role',rpc,'execute');
  assert not has_function_privilege('authenticated','private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric)','execute');
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
    values(uid,uid::text||'@example.invalid',now(),jsonb_build_object('username','user_'||left(uid::text,10))),
          (admin_id,admin_id::text||'@example.invalid',now(),jsonb_build_object('username','admin_'||left(admin_id::text,10)));
  update public.profiles set role='admin' where id=admin_id;
  update public.credit_accounts set balance=10,total_spent=0,total_refunded=0 where user_id=uid;

  set local role service_role;
  r:=public.begin_ai_chat_request(uid,chat,astra,'chat',fp,2000,1000);
  assert r->>'leader'='true' and (r#>>'{request,billing,reserved_credits}')::numeric=.05;
  r:=public.begin_ppt_request(uid,ppt,sol,'chat',fp,2000,1000);
  assert r->>'leader'='true' and (r#>>'{request,billing,reserved_credits}')::numeric=.05;
  assert (r#>>'{meter,rates,gpt-6.2-sol,output}')::numeric=60;
  -- In this test the last fallback is the most expensive option.
  r:=public.begin_canvas_text_request(uid,canvas,astra,'prompt',fp,2000,1000);
  assert r->>'leader'='true' and (r#>>'{request,billing,reserved_credits}')::numeric=.05;
  assert (r#>>'{meter,rates,deepseek-v4.1-flash,output}')::numeric=110;
  assert public.begin_tavern_request_with_bounds(uid,tavern,fp,'unknown','chat',2000,1000,'test')->>'code'='TAVERN_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,tavern,fp,flash,'chat',0,1000,'test')->>'code'='TAVERN_INPUT_INVALID';
  r:=public.begin_tavern_request_with_bounds(uid,tavern,fp,flash,'chat',2000,1000,'test');
  assert r->>'leader'='true' and (r#>>'{request,reserved_credits}')::numeric=.0496;
  assert not (r->'request' ?| array['rate_snapshot','input_text']);
  reset role;
  assert (select input_text='test' and input_expires_at=created_at+interval '72 hours'
    from public.tavern_requests where user_id=uid and request_id=tavern);
  r:=public.begin_tavern_request_with_input(uid,legacy,fp,flash,'chat',1,'old');
  assert r->>'leader'='true';
  -- Simulate a hold created before rate_snapshot existed.
  update public.tavern_requests set rate_snapshot=null where user_id=uid and request_id=legacy;
  select balance into before_change from public.credit_accounts where user_id=uid;
  assert before_change=10-3*.05-.0496-1;

  -- The same DeepSeek rate card has a normal and peak price. PPT and canvas
  -- always use peak even if the current time band is normal.
  r:=public.begin_ppt_request(uid,next_id,flash,'chat',fp,2000,1000);
  assert (r#>>'{request,billing,reserved_credits}')::numeric=.05;
  assert (r#>>'{meter,rates,deepseek-v4.1-flash,output}')::numeric=110;
  perform public.finish_ppt_request(uid,next_id,null,null,'PPT_CANCELLED');
  r:=public.begin_ai_chat_request(uid,legacy,flash,'chat',fp,2000,1000);
  assert (r#>>'{request,billing,reserved_credits}')::numeric=.0496;
  perform public.finish_ai_chat_request(uid,legacy,null,null,'AI_CHAT_FAILED');

  -- Repeat an existing request while prices are invalid and models paused.
  update private.supplier_price_cards set prices='{
    "gpt-6.3-astra":{"input":-1,"output":100,"cache_read":2,"cache_write":40}
  }' where model='buytoken';
  insert into private.model_pauses(model,paused) values(astra,true),(flash,true)
    on conflict(model) do update set paused=true;
  assert public.begin_ai_chat_request(uid,chat,astra,'chat',fp,2000,1000)->>'leader'='false';
  assert public.begin_ppt_request(uid,ppt,sol,'chat',fp,2000,1000)->>'leader'='false';
  assert public.begin_canvas_text_request(uid,canvas,astra,'prompt',fp,2000,1000)->>'leader'='false';
  assert public.begin_tavern_request_with_bounds(uid,tavern,fp,flash,'chat',2000,1000,'ignored')->>'leader'='false';
  assert public.begin_tavern_request_with_bounds(uid,tavern,repeat('b',64),flash,'chat',2000,1000,'test')->>'code'='TAVERN_REQUEST_CONFLICT';
  assert public.begin_ai_chat_request(uid,next_id,astra,'chat',fp,2000,1000)->>'code'='AI_CHAT_INPUT_INVALID';
  assert public.begin_canvas_text_request(uid,next_id,astra,'prompt',fp,2000,1000)->>'code'='CANVAS_AI_INPUT_INVALID';
  assert public.begin_tavern_request_with_bounds(uid,next_id,fp,flash,'chat',2000,1000,'test')->>'code'='TAVERN_INPUT_INVALID';

  update private.supplier_price_cards set prices='{
    "gpt-6.3-astra":{"input":10,"output":50,"cache_read":1,"cache_write":15},
    "gpt-6.2-sol":{"input":20,"output":30,"cache_read":2,"cache_write":25},
    "deepseek-v4.1-flash":{"input":15,"output":45,"cache_read":0.4},
    "deepseek_peak":{"input":30,"output":90,"cache_read":0.8}
  }' where model='buytoken';
  perform set_config('test.price_band','peak',true);
  begin
    perform public.begin_tavern_request_with_bounds(uid,next_id,fp,flash,'summary',2000,1000,'test');
    raise exception 'pause bypassed';
  exception when sqlstate 'PT423' then assert sqlerrm='MODEL_PAUSED'; end;
  assert (select balance=before_change from public.credit_accounts where user_id=uid);

  -- 400 input, 400 cached, 200 written separately, 100 output.
  r:=public.finish_ai_chat_request(uid,chat,'{"reply":"ok"}',writes,null);
  assert (r#>>'{request,billing,charged_credits}')::numeric=.0268;
  assert public.finish_ai_chat_request(uid,chat,null,null,'AI_CHAT_FAILED')=r;
  r:=public.finish_ppt_request(uid,ppt,'{"reply":"ok"}',writes,null);
  assert (r#>>'{request,billing,charged_credits}')::numeric=.0264;
  r:=public.finish_canvas_text_request(uid,canvas,'{"prompt":"ok"}',counts,null,flash,attempts);
  assert (r#>>'{request,billing,charged_credits}')::numeric=.0706;
  assert (select count(*)=1 from public.credit_transactions where user_id=uid and type='spend' and metadata->>'request_id'=canvas::text);
  r:=public.apply_tavern_request(uid,legacy,'completed',counts,'old');
  assert (r#>>'{request,charged_credits}')::numeric=.0061;
  -- DeepSeek has no separately billed cache write. Keep invalid usage for review.
  r:=public.apply_tavern_request(uid,tavern,'completed',writes,'ok');
  assert r#>>'{request,billing_status}'='awaiting_review';
  assert public.resolve_tavern_request(uid,uid,tavern,'settle',counts,'review test')->>'code'='ADMIN_REQUIRED';
  r:=public.resolve_tavern_request(admin_id,uid,tavern,'settle',counts,'review test');
  assert (r#>>'{request,charged_credits}')::numeric=.0083 and r#>>'{request,response_text}'='ok';
  assert (public.apply_tavern_request(uid,tavern,'rejected')#>>'{request,charged_credits}')::numeric=.0083;
  assert (select input_text='test' from public.tavern_requests where user_id=uid and request_id=tavern);
  assert (select balance=10-.1382 and total_spent=.1382 from public.credit_accounts where user_id=uid);

  -- A new request picks up the changed rates. Failures restore the full hold.
  update private.model_pauses set paused=false where model in (astra,flash);
  r:=public.begin_ai_chat_request(uid,next_id,astra,'chat',fp,2000,1000);
  assert (r#>>'{request,billing,reserved_credits}')::numeric=.05;
  perform public.finish_ai_chat_request(uid,next_id,null,null,'AI_CHAT_FAILED');
  r:=public.begin_tavern_request_with_bounds(uid,next_id,fp,flash,'assist',2000,1000,'test');
  assert (r#>>'{request,reserved_credits}')::numeric=.05;
  assert (r#>>'{meter,rates,deepseek-v4.1-flash,output}')::numeric=90;
  perform public.apply_tavern_request(uid,next_id,'not_submitted');
  assert (select balance=10-.1382 and total_spent=.1382 from public.credit_accounts where user_id=uid);
end; $$;
rollback;
