-- Midjourney bills by delivered image and speed. Keep v3 save leases, refunds
-- and price snapshots, without routing MJ through the resolution-based RPC.
set local lock_timeout = '5s';

do $$
declare
  allowed text;
begin
  select pg_get_expr(conbin, conrelid) into strict allowed from pg_constraint
    where conrelid='public.apimart_image_jobs'::regclass and conname='apimart_image_jobs_model_check';
  alter table public.apimart_image_jobs drop constraint apimart_image_jobs_model_check;
  execute format('alter table public.apimart_image_jobs add constraint apimart_image_jobs_model_check
                  check ((%s) or model in (%L,%L))', allowed, 'midjourney-v8.2', 'midjourney-niji-8');
end;
$$;

alter table public.apimart_image_jobs
  add column mj_speed text,
  add column mj_action text,
  add column mj_hd boolean,
  add constraint apimart_image_jobs_midjourney_check check (
    case when model in ('midjourney-v8.2','midjourney-niji-8') then
      submission_provider='apimart' and pricing_policy_version=3 and pricing_resolution is null
      and mj_speed is not null and mj_speed in ('relax','fast') and mj_hd is not null
      and mj_action is not null and mj_action in ('imagine','edits','variation','reroll','upscale','upscale_creative')
      and requested_count=case when mj_action in ('upscale','upscale_creative') then 1 else 4 end
      and reference_count between 0 and 4
    else mj_speed is null and mj_action is null and mj_hd is null end
  );

-- Only extend the model checks on the two v3 settlement functions. The
-- installed implementations derive unit price from reserved / requested.
do $$
declare
  signature regprocedure;
  definition text;
  marker constant text := $old$'gemini-nano-banana-3'$old$;
begin
  foreach signature in array array[
    'private.settle_image_tier_generation(uuid,integer,integer,jsonb)'::regprocedure,
    'private.refund_image_tier_generation(uuid,text)'::regprocedure
  ] loop
    definition := pg_get_functiondef(signature);
    if cardinality(string_to_array(definition, marker))<>2 or position('midjourney-' in definition)>0 then
      raise exception 'Unexpected installed definition: %', signature;
    end if;
    execute replace(definition, marker, marker || $new$,'midjourney-v8.2','midjourney-niji-8'$new$);
  end loop;
end;
$$;

create function private.begin_midjourney_image_job(
  p_owner text, p_user uuid, p_request uuid, p_mode text, p_model text, p_count integer,
  p_fingerprint text, p_prompt text, p_reference_count integer, p_speed text, p_action text, p_hd boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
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
    or coalesce(p_model,'') not in ('midjourney-v8.2','midjourney-niji-8')
    or coalesce(p_speed,'') not in ('relax','fast') or p_hd is null
    or coalesce(p_action,'') not in ('imagine','edits','variation','reroll','upscale','upscale_creative')
    or p_count is distinct from (case when p_action in ('upscale','upscale_creative') then 1 else 4 end)
    or p_prompt is null or char_length(p_prompt) not between 1 and 6000
    or coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
    or p_reference_count is null or p_reference_count not between 0 and 4
    or (p_action='edits' and p_reference_count=0)
    or (p_action not in ('imagine','edits') and p_reference_count<>0)
  then
    return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('apimart-image:'||p_owner||p_request::text,0));
  select * into job from public.apimart_image_jobs where owner_scope=p_owner and request_id=p_request for update;
  if found then
    if job.model<>p_model or job.user_id is distinct from p_user or job.billing_mode<>p_mode
      or job.request_fingerprint<>p_fingerprint or job.requested_count<>p_count
      or job.reference_count<>p_reference_count or job.mj_speed<>p_speed
      or job.mj_action<>p_action or job.mj_hd<>p_hd then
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
    unit_cost := case when p_speed='relax' then 1.5 else 2 end;
    reserved := unit_cost*p_count;
    select balance into balance_now from public.credit_accounts where user_id=p_user for update;
    if coalesce(balance_now,0)<reserved then
      return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','balance',coalesce(balance_now,0),'required',reserved);
    end if;
  end if;

  snapshot := jsonb_build_object('model_cost',unit_cost,'image_pricing_policy',3,'reference_count',p_reference_count,
                                 'mj_speed',p_speed,'mj_action',p_action,'mj_hd',p_hd);
  if p_user is not null then
    insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,requested_count,reserved_credits,prompt,metadata)
      values(p_user,p_request,p_mode,'api.apimart.ai',p_model,'running',p_count,reserved,p_prompt,snapshot)
      on conflict(request_id) do nothing returning id into generation_id;
    if generation_id is null then return jsonb_build_object('ok',false,'code','IMAGE_REQUEST_CONFLICT'); end if;
  end if;
  if p_mode='platform' then
    update public.credit_accounts set balance=balance-reserved,updated_at=now() where user_id=p_user returning balance into balance_now;
    insert into public.credit_transactions(user_id,job_id,type,delta,idempotency_key,metadata)
      values(p_user,generation_id,'reserve',-reserved,'reserve:'||p_request::text,
             snapshot||jsonb_build_object('count',p_count,'model',p_model));
  end if;
  insert into public.apimart_image_jobs(owner_scope,user_id,request_id,billing_mode,model,requested_count,request_fingerprint,
      generation_job_id,reference_count,unit_credit_cost,pricing_policy_version,mj_speed,mj_action,mj_hd)
    values(p_owner,p_user,p_request,p_mode,p_model,p_count,p_fingerprint,generation_id,p_reference_count,
           unit_cost,3,p_speed,p_action,p_hd)
    returning * into job;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_now);
end;
$$;

create function public.begin_midjourney_image_job(
  p_owner text, p_user uuid, p_request uuid, p_mode text, p_model text, p_count integer,
  p_fingerprint text, p_prompt text, p_reference_count integer, p_speed text, p_action text, p_hd boolean
) returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_midjourney_image_job(p_owner,p_user,p_request,p_mode,p_model,p_count,p_fingerprint,
                                           p_prompt,p_reference_count,p_speed,p_action,p_hd);
$$;

revoke all on function
  private.begin_midjourney_image_job(text,uuid,uuid,text,text,integer,text,text,integer,text,text,boolean),
  public.begin_midjourney_image_job(text,uuid,uuid,text,text,integer,text,text,integer,text,text,boolean)
  from public,anon,authenticated;
grant execute on function
  private.begin_midjourney_image_job(text,uuid,uuid,text,text,integer,text,text,integer,text,text,boolean),
  public.begin_midjourney_image_job(text,uuid,uuid,text,text,integer,text,text,integer,text,text,boolean)
  to service_role;

-- Reuse only safe scalar settings. A history replay is a fresh generation,
-- never another billable variation/upscale against the original task.
do $$
declare
  definition text := pg_get_functiondef('public.get_prompt_history(uuid,timestamptz,timestamptz,uuid,integer)'::regprocedure);
  marker constant text := $old$'count', g.requested_count,$old$;
begin
  if cardinality(string_to_array(definition, marker))<>2 then
    raise exception 'Unexpected installed get_prompt_history definition';
  end if;
  execute replace(definition, marker, marker || $new$
      'mj_speed', case when g.model in ('midjourney-v8.2','midjourney-niji-8')
                          and g.metadata->>'mj_speed' in ('relax','fast') then g.metadata->'mj_speed' end,
      'mj_hd', case when g.model in ('midjourney-v8.2','midjourney-niji-8')
                       and jsonb_typeof(g.metadata->'mj_hd')='boolean' then g.metadata->'mj_hd' end,$new$);
end;
$$;
notify pgrst,'reload schema';
