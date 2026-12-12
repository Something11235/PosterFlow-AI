-- New PPT and canvas requests are capped at 250k and 125k input respectively.
-- Their existing holds and rate snapshots are never rewritten. Tavern chat
-- supports the full context and switches within the same reservation.
set local lock_timeout = '5s';

alter table public.tavern_requests
  add column requested_model text,
  drop constraint tavern_requests_model_check,
  add constraint tavern_requests_model_check check (
    model='deepseek-v4.1-flash' or (kind='chat' and model='gpt-6.3-astra')
  ),
  add constraint tavern_requests_fallback_check check (
    requested_model is null or (kind='chat' and requested_model='gpt-6.3-astra' and model='deepseek-v4.1-flash')
  );

create or replace function private.tavern_usage(p_usage jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare k text; v numeric; bad boolean := false; result jsonb;
begin
  if p_usage is null or jsonb_typeof(p_usage) <> 'object' then return null; end if;
  result := jsonb_build_object('status',case when p_usage->>'status' in ('confirmed','partial','missing','invalid')
    then p_usage->>'status' else 'invalid' end);
  foreach k in array array['input_tokens','output_tokens','total_tokens','cache_read_tokens','cache_miss_tokens','reasoning_tokens','cache_write_tokens'] loop
    if k='cache_write_tokens' and not (p_usage ? k) then continue; end if;
    v := null;
    if p_usage ? k and p_usage->k <> 'null'::jsonb then
      if jsonb_typeof(p_usage->k) <> 'number' then bad := true;
      else
        v := (p_usage->>k)::numeric;
        if v < 0 or v > 9007199254740991 or trunc(v) <> v then v := null; bad := true; end if;
      end if;
    end if;
    result := result || jsonb_build_object(k,v);
  end loop;
  if bad then result := jsonb_set(result,'{status}','"invalid"'); end if;
  return result;
end; $$;

create or replace function private.quote_tavern_credits(p_model text,p_usage jsonb) returns numeric
language plpgsql immutable set search_path = '' as $$
declare u jsonb; i numeric; o numeric; t numeric; c numeric; m numeric; r numeric; price numeric; w numeric;
begin
  if p_model is null or p_model not in ('deepseek-v4.1-flash','gpt-6.3-astra') then return null; end if;
  u := private.tavern_usage(p_usage);
  if u is null or u->>'status' is distinct from 'confirmed' then return null; end if;
  i := (u->>'input_tokens')::numeric; o := (u->>'output_tokens')::numeric;
  t := (u->>'total_tokens')::numeric; c := (u->>'cache_read_tokens')::numeric;
  m := (u->>'cache_miss_tokens')::numeric; r := (u->>'reasoning_tokens')::numeric;
  -- Missing cache details mean standard input pricing, not unknown usage.
  -- Preserve null cache fields in stored usage; never claim a measured zero.
  if c is null then
    if m is not null and (m<0 or m>i) then return null; end if;
    c := case when m is null then 0 else i-m end;
  end if;
  if i is null or o is null or t is null or i+o > 9007199254740991 or t <> i+o
     or c > i or (m is not null and m <> i-c) or (r is not null and r > o) then return null; end if;
  w := coalesce((u->>'cache_write_tokens')::numeric,0);
  if w>i-c then return null; end if;
  if p_model='gpt-6.3-astra' then
    price := case when i>272000 then (i-c-w)*48 + o*180 + c*2.4 + w*60
                  else (i-c-w)*24 + o*120 + c*1.2 + w*30 end;
  elsif w=0 then
    price := (i-c)*6 + o*24 + c*0.12;
  else return null;
  end if;
  price := ceil(price/100)/10000;
  if price > 100000 then return null; end if;
  return price;
end; $$;

create or replace function private.begin_tavern_request(p_user_id uuid,p_request_id uuid,p_fingerprint text,
  p_model text,p_kind text,p_reserved_credits numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j public.tavern_requests; b numeric; p public.profiles;
begin
  if p_user_id is null or p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_model is null or (p_model<>'deepseek-v4.1-flash' and (p_model<>'gpt-6.3-astra' or p_kind<>'chat')) or p_kind is null or p_kind not in ('chat','summary','assist')
     or p_reserved_credits is null or p_reserved_credits = 'NaN'::numeric or p_reserved_credits <= 0
     or p_reserved_credits > 100000 or trunc(p_reserved_credits,4) <> p_reserved_credits then
    return jsonb_build_object('ok',false,'code','TAVERN_INPUT_INVALID');
  end if;
  -- Same lock order as legacy image reservations: profile, account, request.
  select * into p from public.profiles where id=p_user_id for update;
  if not found or p.status <> 'active' or p.deleted_at is not null then
    return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS'); end if;
  select * into j from public.tavern_requests where user_id=p_user_id and request_id=p_request_id for update;
  if found then
    if j.request_fingerprint <> p_fingerprint or coalesce(j.requested_model,j.model) <> p_model or j.kind <> p_kind
       or j.reserved_credits <> p_reserved_credits then
      return jsonb_build_object('ok',false,'code','TAVERN_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.tavern_request_view(j),'balance',b::text);
  end if;
  if (select count(*) from public.tavern_requests where user_id=p_user_id and billing_status='held') >= 3 then
    return jsonb_build_object('ok',false,'code','TAVERN_PENDING_LIMIT'); end if;
  if b < p_reserved_credits then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS'); end if;
  insert into public.tavern_requests(user_id,request_id,request_fingerprint,model,kind,reserved_credits)
    values(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,p_reserved_credits) returning * into j;
  update public.credit_accounts set balance=balance-p_reserved_credits,updated_at=now()
    where user_id=p_user_id returning balance into b;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-p_reserved_credits,'tavern-reserve:'||j.id::text,
      jsonb_build_object('media_type','tavern','kind',p_kind,'request_id',p_request_id,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.tavern_request_view(j),'balance',b::text);
end; $$;

create or replace function private.apply_tavern_request(p_user_id uuid,p_request_id uuid,p_outcome text,
  p_usage jsonb default null,p_response_text text default null,p_error_code text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  -- Service role only. Switch once under the original hold. A duplicate
  -- request still matches its original model and never becomes a new leader.
  if p_outcome='fallback' then
    update public.tavern_requests set requested_model=model, model='deepseek-v4.1-flash',updated_at=now()
      where user_id=p_user_id and request_id=p_request_id and kind='chat'
        and model='gpt-6.3-astra' and status='reserved' and billing_status='held';
    return jsonb_build_object('ok',true,'switched',found);
  end if;
  return private.finish_tavern_request(p_user_id,p_request_id,p_outcome,p_usage,p_response_text,p_error_code);
end; $$;

create or replace function private.begin_ppt_request(p_user_id uuid,p_request_id uuid,p_model text,p_kind text,
  p_fingerprint text,p_input_bound integer,p_output_bound integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j private.ppt_requests; b numeric; hold numeric; ir numeric; outr numeric; cr numeric; wr numeric; stale uuid;
begin
  if p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_kind is null or p_kind not in ('generate','outline','page','edit','chat') or p_input_bound is null or p_output_bound is null
     or p_input_bound not between 1 and 250000 or p_output_bound not between 1 and 16000 then
    return jsonb_build_object('code','PPT_INPUT_INVALID'); end if;
  -- Credits per million tokens, 15 credits/RMB. DeepSeek always uses BuyToken's peak rate.
  select r.i,r.o,r.c,r.w into ir,outr,cr,wr from (values
    ('gpt-6.3-astra',24,120,1.2,30),('gpt-6.2-sol',12,60,0.6,15),('deepseek-v4.1-flash',12,48,0.24,null)
  ) as r(model,i,o,c,w) where r.model=p_model;
  if not found then return jsonb_build_object('code','PPT_INPUT_INVALID'); end if;
  perform 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null for update;
  if not found then return jsonb_build_object('code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('code','EMAIL_UNVERIFIED'); end if;
  select balance into b from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  for stale in select request_id from private.ppt_requests where user_id=p_user_id and status='processing'
      and created_at<now()-interval '15 minutes' loop
    perform private.finish_ppt_request(p_user_id,stale,null,null,'PPT_RESULT_EXPIRED');
  end loop;
  select * into j from private.ppt_requests where user_id=p_user_id and request_id=p_request_id;
  if found then
    if j.fingerprint<>p_fingerprint or j.model<>p_model or j.kind<>p_kind then
      return jsonb_build_object('code','PPT_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.ppt_view(j));
  end if;
  if (select count(*) from private.ppt_requests where user_id=p_user_id and status='processing')>=3 then
    return jsonb_build_object('code','PPT_PENDING_LIMIT'); end if;
  hold := ceil((p_input_bound*greatest(ir,wr)+p_output_bound*outr)/100)/10000;
  select balance into b from public.credit_accounts where user_id=p_user_id;
  if b<hold then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.ppt_requests(user_id,request_id,fingerprint,model,kind,reserved,input_rate,output_rate,cache_rate,cache_write_rate)
    values(p_user_id,p_request_id,p_fingerprint,p_model,p_kind,hold,ir,outr,cr,wr) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'ppt-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','ppt','request_id',p_request_id,'kind',p_kind,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.ppt_view(j));
end; $$;

create or replace function private.begin_canvas_text_request(p_user_id uuid,p_request_id uuid,p_model text,p_kind text,
  p_fingerprint text,p_input_bound integer,p_output_bound integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  j private.canvas_text_requests; balance_now numeric; hold numeric; stale uuid;
  -- Same BuyToken group and prices as PPT: credits per million tokens; DeepSeek at its peak tariff.
  -- Snapshot all three choices now so a price change during retries cannot change this request.
  rates constant jsonb:='{
    "gpt-6.3-astra":{"input":24,"output":120,"cache_read":1.2,"cache_write":30},
    "gpt-6.2-sol":{"input":12,"output":60,"cache_read":0.6,"cache_write":15},
    "deepseek-v4.1-flash":{"input":12,"output":48,"cache_read":0.24}
  }';
begin
  if p_request_id is null or p_model is distinct from 'gpt-6.3-astra' or p_kind is null
     or p_kind not in ('prompt','storyboard') or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_input_bound is null or p_input_bound not between 1 and 125000
     or p_output_bound is null or p_output_bound not between 1 and 16000 then
    return jsonb_build_object('code','CANVAS_AI_INPUT_INVALID'); end if;
  perform 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null for update;
  if not found then return jsonb_build_object('code','ACCOUNT_FROZEN'); end if;
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('code','EMAIL_UNVERIFIED'); end if;
  perform 1 from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  for stale in select request_id from private.canvas_text_requests where user_id=p_user_id
    and status='processing' and created_at<now()-interval '15 minutes' loop
    perform private.read_canvas_text_request(p_user_id,stale);
  end loop;
  select * into j from private.canvas_text_requests where user_id=p_user_id and request_id=p_request_id;
  if found then
    if j.kind<>p_kind or j.requested_model<>p_model or j.fingerprint<>p_fingerprint then
      return jsonb_build_object('code','CANVAS_AI_REQUEST_CONFLICT'); end if;
    return jsonb_build_object('ok',true,'leader',false,'request',private.canvas_text_view(j));
  end if;
  if (select count(*) from private.canvas_text_requests where user_id=p_user_id and status='processing')>=3 then
    return jsonb_build_object('code','CANVAS_AI_PENDING_LIMIT'); end if;
  select ceil(max(p_input_bound*greatest((r->>'input')::numeric,(r->>'cache_read')::numeric,(r->>'cache_write')::numeric)
      +p_output_bound*(r->>'output')::numeric)/100)/10000 into hold from jsonb_each(rates) as prices(model,r);
  select balance into balance_now from public.credit_accounts where user_id=p_user_id;
  if balance_now<hold then return jsonb_build_object('code','INSUFFICIENT_CREDITS'); end if;
  insert into private.canvas_text_requests(user_id,request_id,requested_model,kind,fingerprint,reserved,model_rates)
    values(p_user_id,p_request_id,p_model,p_kind,p_fingerprint,hold,rates) returning * into j;
  update public.credit_accounts set balance=balance-hold,updated_at=now() where user_id=p_user_id;
  insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'reserve',-hold,'canvas-text-reserve:'||p_user_id::text||':'||p_request_id::text,
      jsonb_build_object('media_type','canvas','kind',p_kind,'request_id',p_request_id,'model',p_model,'pricing_version',1));
  return jsonb_build_object('ok',true,'leader',true,'request',private.canvas_text_view(j));
end; $$;

create or replace function private.finish_canvas_text_request(p_user_id uuid,p_request_id uuid,p_result jsonb,p_usage jsonb,p_error_code text,
  p_model text,p_attempts jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  j private.canvas_text_requests; u jsonb; i numeric; o numeric; c numeric; m numeric; w numeric:=0;
  rates jsonb; attempt_count integer;
  route text[];
  price numeric; refund numeric; reason text:=p_error_code; ledger_key text; meta jsonb;
begin
  perform 1 from public.credit_accounts where user_id=p_user_id for update;
  select * into j from private.canvas_text_requests where user_id=p_user_id and request_id=p_request_id for update;
  if not found then return jsonb_build_object('code','CANVAS_AI_NOT_FOUND'); end if;
  if j.status<>'processing' then return jsonb_build_object('ok',true,'request',private.canvas_text_view(j)); end if;
  if (p_result is null) = (reason is null) or (reason is not null and reason !~ '^CANVAS_AI_[A-Z_]{1,60}$') then
    raise exception 'invalid canvas outcome';
  end if;
  if jsonb_typeof(p_attempts) is distinct from 'array' then raise exception 'invalid canvas attempts'; end if;
  attempt_count:=jsonb_array_length(p_attempts);
  route := array[j.requested_model,'gpt-6.2-sol','deepseek-v4.1-flash'];
  if attempt_count>cardinality(route)
      or p_model is distinct from (p_attempts->-1->>'model')
      or (p_result is not null and attempt_count=0)
      or exists (
        select 1 from jsonb_array_elements(p_attempts) with ordinality as a(attempt,idx)
        where jsonb_typeof(attempt) is distinct from 'object'
          or attempt - 'model' - 'outcome' <> '{}'::jsonb
          or attempt->>'model' is distinct from route[idx]
          or coalesce(attempt->>'outcome','') not in ('timeout','unavailable','succeeded','failed')
          or (idx<attempt_count and attempt->>'outcome' not in ('unavailable','timeout'))
          or (idx=attempt_count and (attempt->>'outcome'='succeeded') <> (p_result is not null))
      ) then raise exception 'invalid canvas attempts'; end if;
  if p_result is not null then
    if jsonb_typeof(p_result) is distinct from 'object' or octet_length(p_result::text)>524288 then
      raise exception 'invalid canvas result';
    elsif j.kind='prompt' then
      if p_result-'prompt'<>'{}'::jsonb or jsonb_typeof(p_result->'prompt') is distinct from 'string'
          or p_result->>'prompt' !~ '[^[:space:]]' or length(p_result->>'prompt')>6000 then raise exception 'invalid canvas prompt'; end if;
    elsif p_result-'shots'<>'{}'::jsonb or jsonb_typeof(p_result->'shots') is distinct from 'array' then
      raise exception 'invalid canvas storyboard';
    elsif jsonb_array_length(p_result->'shots') not between 1 and 16 then raise exception 'invalid shot count';
    elsif exists(
      select 1 from jsonb_array_elements(p_result->'shots') shot
      where jsonb_typeof(shot) is distinct from 'object'
        or jsonb_typeof(shot->'duration') is distinct from 'number'
        or shot->>'duration' !~ '^([1-9]|[12][0-9]|30)$'
        or exists(select 1 from (values ('title',120),('description',2000),('camera',500),
                ('imagePrompt',6000),('videoPrompt',6000)) fields(k,lim)
          where jsonb_typeof(shot->k) is distinct from 'string'
             or shot->>k !~ '[^[:space:]]' or length(shot->>k)>lim)
    ) then raise exception 'invalid canvas shot';
    end if;
  end if;
  u:=private.tavern_usage(p_usage);
  if p_result is not null then
    rates:=j.model_rates->p_model;
    if p_usage->'cache_write_tokens' is not null and p_usage->'cache_write_tokens'<>'null'::jsonb then
      if jsonb_typeof(p_usage->'cache_write_tokens')='number' then w:=(p_usage->>'cache_write_tokens')::numeric;
      else w:=null; end if;
      if w is null or w<0 or w>9007199254740991 or trunc(w)<>w then
        u:=jsonb_set(u,'{status}','"invalid"');
      else u:=u||jsonb_build_object('cache_write_tokens',w); end if;
    end if;
    i:=(u->>'input_tokens')::numeric; o:=(u->>'output_tokens')::numeric;
    m:=(u->>'cache_miss_tokens')::numeric; c:=coalesce((u->>'cache_read_tokens')::numeric,i-m,0);
    if u->>'status'='confirmed' and i is not null and o is not null and (u->>'total_tokens')::numeric=i+o
       and c between 0 and i and w between 0 and i-c and (w=0 or rates->>'cache_write' is not null)
       and (m is null or m=i-c) and coalesce((u->>'reasoning_tokens')::numeric,0)<=o then
      price:=ceil(((i-c-w)*(rates->>'input')::numeric+o*(rates->>'output')::numeric+
        c*(rates->>'cache_read')::numeric+w*coalesce((rates->>'cache_write')::numeric,0))/100)/10000;
    end if;
    if price is null or price>j.reserved then reason:='CANVAS_AI_USAGE_UNCONFIRMED'; end if;
  end if;
  if reason is not null then price:=0; end if;
  refund:=j.reserved-price;
  ledger_key:=p_user_id::text||':'||p_request_id::text;
  meta:=jsonb_build_object('media_type','canvas','kind',j.kind,'request_id',p_request_id,
    'model',p_model,'requested_model',j.requested_model,'attempts',p_attempts,'pricing_version',1,'reserved_credits',j.reserved::text);
  update public.credit_accounts set balance=balance+refund,total_spent=total_spent+price,
    total_refunded=total_refunded+refund,updated_at=now() where user_id=p_user_id;
  if reason is null then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'spend',0,'canvas-text-spend:'||ledger_key,meta||jsonb_build_object('charged_credits',price::text,'usage',u));
  end if;
  if refund>0 then
    insert into public.credit_transactions(user_id,type,delta,idempotency_key,metadata)
    values(p_user_id,'refund',refund,'canvas-text-refund:'||ledger_key,meta||jsonb_build_object('reason',coalesce(reason,'unused_reservation')));
  end if;
  update private.canvas_text_requests set status=case when p_result is null then 'failed' else 'succeeded' end,
    result=p_result,usage=u,charged=price,error_code=reason,model=p_model,attempts=p_attempts
    where user_id=p_user_id and request_id=p_request_id returning * into j;
  return jsonb_build_object('ok',true,'request',private.canvas_text_view(j));
end; $$;
