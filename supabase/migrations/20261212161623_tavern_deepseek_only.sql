-- Only new Tavern reservations change. Preserve old rows and the historical
-- quote function so retained replies, reviews and in-flight settlements still work.
set local lock_timeout = '5s';

create or replace function private.begin_tavern_request(p_user_id uuid,p_request_id uuid,p_fingerprint text,
  p_model text,p_kind text,p_reserved_credits numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare j public.tavern_requests; b numeric; p public.profiles;
begin
  if p_user_id is null or p_request_id is null or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
     or p_model is distinct from 'deepseek-v4.1-flash' or p_kind is null or p_kind not in ('chat','summary','assist')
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
language sql security definer set search_path = '' as $$
  select private.finish_tavern_request(p_user_id,p_request_id,p_outcome,p_usage,p_response_text,p_error_code);
$$;
