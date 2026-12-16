-- One billable image with two private artifacts. Retain format for polling and retries.
alter table public.apimart_image_jobs add column is_svg boolean not null default false,
  add constraint nano3_svg_format check (not is_svg or
    (model='gemini-nano-banana-3' and requested_count=1 and pricing_resolution in ('1K','2K')));

-- Price once, before the funds check. Existing jobs keep their unit price.
create function private.reserve_nano3_image(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text,p_svg boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  model_id constant text := 'gemini-nano-banana-3';
  job public.apimart_image_jobs;
  generation_id uuid;
  profile_status text;
  unit_cost numeric := 0;
  reserved numeric := 0;
  balance_now numeric;
  snapshot jsonb;
begin
  if p_owner is null or char_length(p_owner) not between 8 and 240 or p_request is null
    or coalesce(p_mode,'') not in ('platform','own_key')
    or (p_mode='platform' and (p_user is null or p_owner<>'user-'||p_user::text))
    or p_svg is null or (p_svg and (p_count<>1 or p_resolution='4K'))
    or p_count is null or p_count not between 1 and 4
    or p_prompt is null or char_length(p_prompt) not between 1 and 6000
    or coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
    or p_reference_count is null or p_reference_count not between 0 and 14
    or coalesce(p_resolution,'') not in ('1K','2K','4K') then
    return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('apimart-image:'||p_owner||p_request::text,0));
  select * into job from public.apimart_image_jobs where owner_scope=p_owner and request_id=p_request for update;
  if found then
    if job.is_svg<>p_svg or job.model<>model_id or job.user_id is distinct from p_user or job.billing_mode<>p_mode
      or job.request_fingerprint<>p_fingerprint or job.requested_count<>p_count
      or job.reference_count<>p_reference_count or job.pricing_resolution<>p_resolution then
      return jsonb_build_object('ok',false,'code','IMAGE_REQUEST_CONFLICT');
    end if;
    select balance into balance_now from public.credit_accounts where user_id=p_user;
    return jsonb_build_object('ok',true,'existing',true,'job',to_jsonb(job),'balance',balance_now);
  end if;
  if exists(select from public.generation_jobs where request_id=p_request) then
    return jsonb_build_object('ok',false,'code','IMAGE_REQUEST_CONFLICT');
  end if;

  if p_mode='platform' then
    perform public.ensure_signup_bonus(p_user);
    select status into profile_status from public.profiles where id=p_user for update;
    if not found then return jsonb_build_object('ok',false,'code','AUTH_USER_NOT_FOUND'); end if;
    if profile_status<>'active' then return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN'); end if;
    if not exists(select from auth.users where id=p_user and email_confirmed_at is not null) then
      return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED');
    end if;
    unit_cost := private.image_tier_cost(model_id,p_resolution,p_reference_count) + case when p_svg then 0.5 else 0 end;
    reserved := unit_cost*p_count;
    select balance into balance_now from public.credit_accounts where user_id=p_user for update;
    if coalesce(balance_now,0)<reserved then
      return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','balance',coalesce(balance_now,0),'required',reserved);
    end if;
  end if;
  snapshot := jsonb_build_object('model_cost',unit_cost,'resolution',p_resolution,'reference_count',p_reference_count,'image_pricing_policy',3);
  if p_svg then snapshot := snapshot || '{"output_format":"svg"}'::jsonb; end if;
  if p_user is not null then
    insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,requested_count,reserved_credits,prompt,metadata)
    values(p_user,p_request,p_mode,'api.apimart.ai',model_id,'running',p_count,reserved,p_prompt,snapshot)
    on conflict(request_id) do nothing returning id into generation_id;
    if generation_id is null then return jsonb_build_object('ok',false,'code','IMAGE_REQUEST_CONFLICT'); end if;
  end if;
  if p_mode='platform' then
    update public.credit_accounts set balance=balance-reserved,updated_at=now() where user_id=p_user returning balance into balance_now;
    insert into public.credit_transactions(user_id,job_id,type,delta,idempotency_key,metadata)
    values(p_user,generation_id,'reserve',-reserved,'reserve:'||p_request::text,
           snapshot||jsonb_build_object('count',p_count,'model',model_id));
  end if;
  insert into public.apimart_image_jobs(owner_scope,user_id,request_id,billing_mode,model,requested_count,request_fingerprint,
      generation_job_id,reference_count,unit_credit_cost,pricing_resolution,pricing_policy_version,is_svg)
  values(p_owner,p_user,p_request,p_mode,model_id,p_count,p_fingerprint,generation_id,p_reference_count,unit_cost,p_resolution,3,p_svg)
  returning * into job;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_now);
end;
$$;
revoke all on function private.reserve_nano3_image(text,uuid,uuid,text,integer,text,text,integer,text,boolean)
  from public,anon,authenticated;

create or replace function private.begin_nano3_image_tier_job(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text
) returns jsonb language sql security definer set search_path='' as $$
  select private.reserve_nano3_image(p_owner,p_user,p_request,p_mode,p_count,p_fingerprint,
    p_prompt,p_reference_count,p_resolution,false);
$$;

create function public.begin_nano3_svg_job(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_model text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text
) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_model is distinct from 'gemini-nano-banana-3' or p_count is distinct from 1
     or coalesce(p_resolution,'') not in ('1K','2K')
     or (coalesce(p_prompt,'')='' and p_reference_count=0) then
    return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK');
  end if;
  return private.reserve_nano3_image(p_owner,p_user,p_request,p_mode,p_count,p_fingerprint,
    coalesce(nullif(p_prompt,''),'参考图转分层 SVG'),p_reference_count,p_resolution,true);
end;
$$;
revoke all on function public.begin_nano3_svg_job(text,uuid,uuid,text,text,integer,text,text,integer,text) from public,anon,authenticated;
grant execute on function public.begin_nano3_svg_job(text,uuid,uuid,text,text,integer,text,text,integer,text) to service_role;
