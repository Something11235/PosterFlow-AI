-- Nano Banana 3 uses the existing tiered APIMart settlement ledger.
set local lock_timeout = '5s';

-- Retain the installed model whitelist, including any legacy task-only models.
do $$
declare
  old_models text;
begin
  select pg_get_expr(conbin,conrelid) into strict old_models from pg_constraint
  where conrelid='public.apimart_image_jobs'::regclass and conname='apimart_image_jobs_model_check';
  alter table public.apimart_image_jobs drop constraint apimart_image_jobs_model_check;
  execute format('alter table public.apimart_image_jobs add constraint apimart_image_jobs_model_check check ((%s) or model=%L)',
                 old_models,'gemini-nano-banana-3');
end;
$$;
alter table public.apimart_image_jobs
  drop constraint apimart_image_jobs_reference_count_check,
  add constraint apimart_image_jobs_reference_count_check check (
    reference_count between 0 and (case model when 'gemini-nano-banana-3' then 14 else 8 end)
  ),
  add constraint apimart_image_jobs_nano3_tiers check (
    model<>'gemini-nano-banana-3' or (
      submission_provider='apimart' and pricing_policy_version=3 and pricing_resolution is not null
      and pricing_resolution in ('1K','2K','4K')
    )
  );

-- Make the reservation with its final resolution price in one transaction. The
-- old per-image RPCs keep their original model whitelist and pre-tier semantics.
create function private.begin_nano3_image_tier_job(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text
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
    if job.model<>model_id or job.user_id is distinct from p_user or job.billing_mode<>p_mode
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
    unit_cost := private.image_tier_cost(model_id,p_resolution,p_reference_count);
    reserved := unit_cost*p_count;
    select balance into balance_now from public.credit_accounts where user_id=p_user for update;
    if coalesce(balance_now,0)<reserved then
      return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','balance',coalesce(balance_now,0),'required',reserved);
    end if;
  end if;
  snapshot := jsonb_build_object('model_cost',unit_cost,'resolution',p_resolution,'reference_count',p_reference_count,'image_pricing_policy',3);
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
      generation_job_id,reference_count,unit_credit_cost,pricing_resolution,pricing_policy_version)
  values(p_owner,p_user,p_request,p_mode,model_id,p_count,p_fingerprint,generation_id,p_reference_count,unit_cost,p_resolution,3)
  returning * into job;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_now);
end;
$$;
revoke all on function private.begin_nano3_image_tier_job(text,uuid,uuid,text,integer,text,text,integer,text) from public,anon,authenticated;
grant execute on function private.begin_nano3_image_tier_job(text,uuid,uuid,text,integer,text,text,integer,text) to service_role;

-- Extend the installed v3 implementations in place. Abort on unexpected bodies;
-- keep previous signatures, privileges, and all pricing/settlement snapshots.
do $$
declare
  signature regprocedure;
  old_fragment text;
  new_fragment text;
  definition text;
begin
  for signature,old_fragment,new_fragment in values
    ('private.image_tier_cost(text,text,integer)'::regprocedure,
     'p_references>8', $new$p_references>(case p_model when 'gemini-nano-banana-3' then 14 else 8 end)$new$),
    ('private.image_tier_cost(text,text,integer)'::regprocedure,
     $old$'gemini-nano-banana-2.1'$old$, $new$'gemini-nano-banana-2.1','gemini-nano-banana-3'$new$),
    ('private.begin_image_tier_job(text,uuid,uuid,text,text,integer,text,text,integer,text)'::regprocedure,
     'perform private.image_tier_cost(p_model,p_resolution,p_reference_count);',
     $new$if p_model='gemini-nano-banana-3' then
   return private.begin_nano3_image_tier_job(p_owner,p_user,p_request,p_mode,p_count,p_fingerprint,p_prompt,p_reference_count,p_resolution);
 end if;
 perform private.image_tier_cost(p_model,p_resolution,p_reference_count);$new$),
    ('private.settle_image_tier_generation(uuid,integer,integer,jsonb)'::regprocedure,
     $old$'gemini-nano-banana-2.1'$old$, $new$'gemini-nano-banana-2.1','gemini-nano-banana-3'$new$),
    ('private.refund_image_tier_generation(uuid,text)'::regprocedure,
     $old$'gemini-nano-banana-2.1'$old$, $new$'gemini-nano-banana-2.1','gemini-nano-banana-3'$new$)
  loop
    definition := pg_get_functiondef(signature);
    if cardinality(string_to_array(definition,old_fragment))<>2 then
      raise exception 'Unexpected installed definition: %',signature;
    end if;
    execute replace(definition,old_fragment,new_fragment);
  end loop;
end;
$$;
notify pgrst,'reload schema';
