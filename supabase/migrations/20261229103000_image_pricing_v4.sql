-- Price new orders only. The v3 event protocol remains in use for save leases,
-- failures and fixed-price settlement. The trusted server chooses the v4 RPC.
set local lock_timeout='5s';

alter table public.apimart_image_jobs
  add column svg_dynamic boolean not null default false,
  add column svg_reserved_credits numeric(18,4),
  add column svg_cost_status text;

-- Preserve every existing non-dynamic price constraint, including legacy jobs.
do $$
declare prior text;
begin
  select pg_get_expr(conbin,conrelid) into strict prior from pg_constraint
    where conrelid='public.apimart_image_jobs'::regclass and conname='apimart_image_jobs_unit_credit_cost_check';
  alter table public.apimart_image_jobs drop constraint apimart_image_jobs_unit_credit_cost_check;
  execute format($check$
    alter table public.apimart_image_jobs add constraint apimart_image_jobs_unit_credit_cost_check check (
      case when svg_dynamic then
        is_svg and billing_mode='platform' and pricing_policy_version=3 and generation_job_id is not null
        and pricing_resolution is not null and svg_reserved_credits is not null
        and svg_reserved_credits=case pricing_resolution when '1K' then 2.5 else 6 end
        and case when status='completed' then
          svg_cost_status is not null and svg_cost_status in ('actual','missing')
          and (svg_cost_status<>'missing' or unit_credit_cost=2)
          and unit_credit_cost between 2 and svg_reserved_credits and mod(unit_credit_cost,0.5)=0
        else svg_cost_status is null and unit_credit_cost=svg_reserved_credits end
      else svg_reserved_credits is null and svg_cost_status is null and (%s) end
    )
  $check$, prior);
end;
$$;

-- Quote before locking the account. Never accept a client price or a reference
-- count in excess of the provider's input capacity.
create function private.reserve_image_v4(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_model text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text,p_svg boolean
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.apimart_image_jobs;
  generation_id uuid;
  profile_status text;
  unit_cost numeric;
  reserved numeric := 0;
  balance_now numeric;
  snapshot jsonb;
  dynamic_price boolean := p_svg and p_mode='platform';
begin
  if p_svg and p_reference_count>0 and coalesce(p_prompt,'')='' then p_prompt:='参考图转分层 SVG'; end if;
  if p_owner is null or char_length(p_owner) not between 8 and 240 or p_request is null
    or coalesce(p_mode,'') not in ('platform','own_key')
    or (p_mode='platform' and (p_user is null or p_owner<>'user-'||p_user::text))
    or p_svg is null or p_count is null or p_count not between 1 and 4
    or p_prompt is null or char_length(p_prompt) not between 1 and 6000
    or coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
    or p_reference_count is null or p_reference_count<0 then
    return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK');
  end if;

  if p_svg then
    if p_model='gemini-nano-banana-3' and p_count=1 and p_reference_count<=14 then
      unit_cost:=case p_resolution when '1K' then 2.5 when '2K' then 6 end;
    end if;
  elsif p_model='seedream-5-5' and p_count=1 and p_reference_count<=8 then
    unit_cost:=case
      when p_resolution in ('1K','1.5K') then case when p_reference_count>=5 then 1.5 else 1 end
      when p_resolution='2K' then case when p_reference_count>=7 then 2 else 1.5 end
    end;
  elsif p_model='grok-imagine-image-2.0' and p_reference_count<=3 then
    unit_cost:=(case p_resolution when '1K' then 1.5 when '2K' then 2 end)
               + case when p_reference_count>0 then 0.5 else 0 end;
  elsif (p_model='gemini-nano-banana-2.1' and p_count=1 and p_reference_count<=8)
      or (p_model='gemini-nano-banana-3' and p_reference_count<=14) then
    unit_cost:=case p_resolution when '1K' then 1 when '2K' then 1.5 when '4K' then 2.5 end;
  end if;
  if unit_cost is null then return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK'); end if;
  if p_mode='own_key' then unit_cost:=0; end if;

  perform pg_advisory_xact_lock(hashtextextended('apimart-image:'||p_owner||p_request::text,0));
  select * into job from public.apimart_image_jobs where owner_scope=p_owner and request_id=p_request for update;
  if found then
    if job.is_svg<>p_svg or job.model<>p_model or job.user_id is distinct from p_user or job.billing_mode<>p_mode
      or job.request_fingerprint<>p_fingerprint or job.requested_count<>p_count
      or job.reference_count<>p_reference_count or job.pricing_resolution is distinct from p_resolution then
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
    reserved := unit_cost*p_count;
    select balance into balance_now from public.credit_accounts where user_id=p_user for update;
    if coalesce(balance_now,0)<reserved then
      return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','balance',coalesce(balance_now,0),'required',reserved);
    end if;
  end if;
  snapshot := jsonb_build_object('model_cost',unit_cost,'resolution',p_resolution,'reference_count',p_reference_count,'image_pricing_policy',4);
  if p_svg then snapshot := snapshot || '{"output_format":"svg"}'::jsonb; end if;
  if dynamic_price then
    snapshot:=snapshot||jsonb_build_object('svg_dynamic',true,'svg_reserved_credits',reserved);
  end if;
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
      generation_job_id,reference_count,unit_credit_cost,pricing_resolution,pricing_policy_version,is_svg,svg_dynamic,svg_reserved_credits)
  values(p_owner,p_user,p_request,p_mode,p_model,p_count,p_fingerprint,generation_id,p_reference_count,unit_cost,p_resolution,3,p_svg,dynamic_price,
      case when dynamic_price then reserved end)
  returning * into job;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_now);
end;
$$;
revoke all on function private.reserve_image_v4(text,uuid,uuid,text,text,integer,text,text,integer,text,boolean)
  from public,anon,authenticated;
grant execute on function private.reserve_image_v4(text,uuid,uuid,text,text,integer,text,text,integer,text,boolean)
  to service_role;

create function public.begin_image_tier_job_v4(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_model text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.reserve_image_v4(p_owner,p_user,p_request,p_mode,p_model,p_count,p_fingerprint,
                                 p_prompt,p_reference_count,p_resolution,false);
$$;

create function public.begin_nano3_svg_job_v4(
  p_owner text,p_user uuid,p_request uuid,p_mode text,p_model text,p_count integer,
  p_fingerprint text,p_prompt text,p_reference_count integer,p_resolution text
) returns jsonb language sql security invoker set search_path='' as $$
  select private.reserve_image_v4(p_owner,p_user,p_request,p_mode,p_model,p_count,p_fingerprint,
                                 p_prompt,p_reference_count,p_resolution,true);
$$;

-- The backend verifies the provider task and USD evidence. Do not expose raw
-- supplier amounts in the result, generation history or the user ledger.
create function private.apply_dynamic_svg_job(
  p_owner text,p_request uuid,p_token uuid,p_images jsonb,p_cost_usd numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  j public.apimart_image_jobs;
  g public.generation_jobs;
  balance_now numeric;
  charge numeric := 2;
  refund numeric;
  evidence text := 'missing';
  receipt jsonb;
begin
  -- Same lock order as the v3 claim, completion and failure handlers.
  select * into j from public.apimart_image_jobs
    where owner_scope=p_owner and request_id=p_request and svg_dynamic for update;
  if not found then return jsonb_build_object('ok',false,'code','IMAGE_TASK_NOT_FOUND'); end if;
  if j.status in ('completed','failed') then
    select balance into balance_now from public.credit_accounts where user_id=j.user_id;
    return jsonb_build_object('ok',true,'job',to_jsonb(j),'balance',balance_now,'claimed',false);
  end if;
  if p_token is null or j.save_token is distinct from p_token or j.status<>'saving' or j.provider_task_id is null then
    return jsonb_build_object('ok',false,'code','IMAGE_SAVE_CONFLICT');
  end if;
  if jsonb_typeof(p_images) is distinct from 'array' then
    return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK');
  end if;
  if jsonb_array_length(p_images)<>1 or jsonb_typeof(p_images->0)<>'string' or btrim(p_images->>0)='' then
    return jsonb_build_object('ok',false,'code','INVALID_IMAGE_TASK');
  end if;
  select * into g from public.generation_jobs
    where id=j.generation_job_id and request_id=j.request_id and user_id=j.user_id and model=j.model
      and billing_mode='platform' and status='running' and requested_count=1 and reserved_credits=j.svg_reserved_credits
      and metadata @> '{"svg_dynamic":true,"image_pricing_policy":4}'::jsonb for update;
  if not found then return jsonb_build_object('ok',false,'code','IMAGE_SAVE_CONFLICT'); end if;

  -- Round up in half-credit steps using decimal arithmetic. Even one USD
  -- exceeds both caps, so clamp the operand before arithmetic on large inputs.
  if p_cost_usd>0 and p_cost_usd<'Infinity'::numeric then
    evidence:='actual';
    charge:=greatest(2,least(g.reserved_credits,ceil(least(p_cost_usd,1)*6.71*2/0.3171)/2));
  end if;
  refund:=g.reserved_credits-charge;
  receipt:=jsonb_build_object('model_cost',charge,'svg_cost_status',evidence);
  update public.generation_jobs set status='succeeded',generated_count=1,charged_credits=charge,
    metadata=metadata||receipt,image_keys=p_images,settled_at=now(),
    duration_ms=greatest(0,extract(epoch from (now()-j.created_at))*1000)::integer
    where id=g.id;
  update public.credit_accounts set total_spent=total_spent+charge,total_refunded=total_refunded+refund,
    balance=balance+refund,updated_at=now() where user_id=g.user_id returning balance into strict balance_now;
  insert into public.credit_transactions(user_id,job_id,type,delta,idempotency_key,metadata)
    values(g.user_id,g.id,'spend',0,'spend:'||g.id::text,receipt||jsonb_build_object('model',g.model,'count',1));
  if refund>0 then
    insert into public.credit_transactions(user_id,job_id,type,delta,idempotency_key,metadata)
      values(g.user_id,g.id,'refund',refund,'refund:'||g.id::text,
             jsonb_build_object('reason','svg_reservation_difference','svg_cost_status',evidence));
  end if;
  update public.apimart_image_jobs set status='completed',image_keys=p_images,unit_credit_cost=charge,
    svg_cost_status=evidence,save_token=null,save_until=null,error_code=null,updated_at=now()
    where id=j.id returning * into j;
  return jsonb_build_object('ok',true,'job',to_jsonb(j),'balance',balance_now,'claimed',false);
end;
$$;

create function public.apply_dynamic_svg_job(
  p_owner text,p_request uuid,p_token uuid,p_images jsonb,p_cost_usd numeric
) returns jsonb language sql security invoker set search_path='' as $$
  select private.apply_dynamic_svg_job(p_owner,p_request,p_token,p_images,p_cost_usd);
$$;

revoke all on function public.begin_image_tier_job_v4(text,uuid,uuid,text,text,integer,text,text,integer,text),
  public.begin_nano3_svg_job_v4(text,uuid,uuid,text,text,integer,text,text,integer,text),
  private.apply_dynamic_svg_job(text,uuid,uuid,jsonb,numeric),
  public.apply_dynamic_svg_job(text,uuid,uuid,jsonb,numeric) from public,anon,authenticated;
grant execute on function public.begin_image_tier_job_v4(text,uuid,uuid,text,text,integer,text,text,integer,text),
  public.begin_nano3_svg_job_v4(text,uuid,uuid,text,text,integer,text,text,integer,text),
  private.apply_dynamic_svg_job(text,uuid,uuid,jsonb,numeric),
  public.apply_dynamic_svg_job(text,uuid,uuid,jsonb,numeric) to service_role;

-- A worker from the previous deployment has no trusted USD evidence. Route
-- its completion through the minimum-price fallback. Direct generic settlement
-- must never turn a dynamic reservation into a charge at the maximum price.
do $$
declare
  signature regprocedure;
  definition text;
  marker text;
  guard text;
begin
  for signature,marker,guard in values
    ('private.apply_image_tier_job(text,uuid,text,text,jsonb,uuid,text)'::regprocedure,
     $old$if j.status in ('completed','failed') then$old$,
     $new$if j.svg_dynamic and p_event='completed' then
    return private.apply_dynamic_svg_job(p_owner,p_request,p_token,p_images,null);
  end if;
  $new$),
    ('private.settle_image_tier_generation(uuid,integer,integer,jsonb)'::regprocedure,
     $old$v_model_cost := v_job.reserved_credits / v_job.requested_count;$old$,
     $new$if v_job.metadata @> '{"svg_dynamic":true}'::jsonb then
    return jsonb_build_object('ok',false,'code','IMAGE_SAVE_CONFLICT');
  end if;
  $new$)
  loop
    definition:=pg_get_functiondef(signature);
    if cardinality(string_to_array(definition,marker))<>2 then
      raise exception 'Unexpected installed definition: %',signature;
    end if;
    execute replace(definition,marker,guard||marker);
  end loop;
end;
$$;
notify pgrst,'reload schema';
