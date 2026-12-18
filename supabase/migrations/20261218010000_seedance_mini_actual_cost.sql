-- Versioned entry points let existing servers finish fixed-price Mini jobs during rollout.
-- Only a newly reserved generation gets a cost profile. Asset reviews stay free.
set local lock_timeout='5s';

create function private.begin_seedance_mini_job(
  p_owner text, p_user_id uuid, p_request_id uuid, p_mode text, p_operation text,
  p_fingerprint text, p_parameters jsonb, p_references jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  model_id constant text := 'seedance-2.0-mini';
  res text := p_parameters->>'resolution';
  job public.video_jobs;
  requested_seconds integer;
  video_ms integer;
  audio_ms integer;
  rate numeric;
  estimated_usd numeric;
  estimated numeric;
  reserved numeric;
  balance_now numeric;
  profile jsonb := '{"version":"seedance-mini-gold-usd-half-v1","usd_cny":"7","credit_cny":"0.38","markup":"1.2","reserve_multiplier":1.6}';
begin
  if p_operation='asset_review' then
    return private.begin_video_job(p_owner,p_user_id,p_request_id,p_mode,p_operation,p_fingerprint,p_parameters,p_references);
  end if;
  if p_request_id is null or p_user_id is null or p_owner is null or coalesce(p_mode,'') not in ('platform','own_key')
    or (p_mode='platform' and p_owner <> 'user-'||p_user_id::text)
    or (p_mode='own_key' and p_owner !~ ('^user-'||p_user_id::text||'-[a-f0-9]{64}$'))
    or p_operation is distinct from 'generate' or coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_parameters) is distinct from 'object' or p_parameters->>'model' is distinct from model_id
    or jsonb_typeof(p_references) is distinct from 'array' then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_owner||':'||p_request_id::text,0));
  select * into job from public.video_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if found then
    if job.model<>model_id or job.operation<>p_operation or job.billing_mode<>p_mode or job.request_fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','VIDEO_REQUEST_CONFLICT');
    end if;
    return jsonb_build_object('ok',true,'existing',true,'job',to_jsonb(job));
  end if;

  if p_parameters-array['model','prompt','duration','size','resolution','seed','generate_audio','return_last_frame','tools','nsfw_check']<>'{}'::jsonb
    or coalesce(res,'') not in ('480p','720p')
    or jsonb_typeof(p_parameters->'duration') is distinct from 'number' or p_parameters->>'duration' !~ '^([4-9]|1[0-5])$'
    or jsonb_typeof(p_parameters->'prompt') is distinct from 'string' or char_length(p_parameters->>'prompt')>32000 then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;
  if jsonb_array_length(p_references)>15 or exists(
    select from jsonb_array_elements(p_references) r where jsonb_typeof(r)<>'object'
      or r-array['id','kind','sha256','asset_url','role','duration_ms','width','height']<>'{}'::jsonb
      or jsonb_typeof(r->'id') is distinct from 'string' or coalesce(r->>'id','')=''
      or coalesce(r->>'kind','') not in ('image','video','audio'))
    or (select count(distinct r->>'id') from jsonb_array_elements(p_references) r)<>jsonb_array_length(p_references)
    or exists(select from jsonb_array_elements(p_references) r group by r->>'kind'
      having count(*) > case when r->>'kind'='image' then 9 else 3 end) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_INVALID');
  end if;
  if exists(select from jsonb_array_elements(p_references) r where r->>'kind' in ('video','audio')
    and (jsonb_typeof(r->'duration_ms') is distinct from 'number' or coalesce(r->>'duration_ms','') !~ '^([2-9][0-9]{3}|1[0-4][0-9]{3}|15000)$')) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION');
  end if;
  select coalesce(sum((r->>'duration_ms')::integer) filter(where r->>'kind'='video'),0),
         coalesce(sum((r->>'duration_ms')::integer) filter(where r->>'kind'='audio'),0)
    into video_ms,audio_ms from jsonb_array_elements(p_references) r;
  if video_ms>=15200 or audio_ms>15000 then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION');
  end if;

  -- Gold USD/s. Only reference video changes the rate and adds billable time.
  requested_seconds := (p_parameters->>'duration')::integer;
  rate := case when res='480p' then case when video_ms>0 then 0.011048 else 0.0181512 end
                               else case when video_ms>0 then 0.02376 else 0.0390344 end end;
  estimated_usd := (requested_seconds+video_ms/1000.0)*rate;
  estimated := private.happywan_charge(estimated_usd,profile);
  reserved := case when p_mode='platform' then private.happywan_charge(estimated_usd*(profile->>'reserve_multiplier')::numeric,profile) else 0 end;
  profile := profile||jsonb_build_object('model',model_id,'resolution',res,'output_usd_per_second',rate,
    'estimated_output_seconds',requested_seconds,'reference_duration_ms',video_ms,'estimated_usd',estimated_usd);

  if not exists(select from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED');
  end if;
  if not exists(select from public.profiles where id=p_user_id and status='active' and deleted_at is null) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN');
  end if;
  select balance into balance_now from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('ok',false,'code','AUTH_REQUIRED'); end if;
  if p_mode='platform' and exists(select from public.video_jobs where user_id=p_user_id and billing_status='awaiting_balance') then
    return jsonb_build_object('ok',false,'code','VIDEO_UNSETTLED_BALANCE');
  end if;
  if (select count(*) from public.video_jobs where user_id=p_user_id and operation='generate' and status not in ('completed','failed'))>=3 then
    return jsonb_build_object('ok',false,'code','VIDEO_QUEUE_FULL');
  end if;
  if balance_now<reserved then
    return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','required',reserved,'balance',balance_now);
  end if;
  if reserved>0 then
    update public.credit_accounts set balance=balance-reserved,updated_at=now() where user_id=p_user_id returning balance into balance_now;
  end if;
  insert into public.video_jobs(user_id,owner_scope,request_id,billing_mode,operation,model,request_fingerprint,billing_status,resolution,
    requested_duration,reference_duration_ms,unit_credit_cost,estimated_credits,reserved_credits,reference_metadata,history_prompt,history_parameters,
    history_created_at,pricing_profile)
  values(p_user_id,p_owner,p_request_id,p_mode,p_operation,model_id,p_fingerprint,case when reserved>0 then 'reserved' else 'not_applicable' end,res,
    requested_seconds,video_ms,0,estimated,reserved,p_references,p_parameters->>'prompt',p_parameters,now(),profile) returning * into job;
  if reserved>0 then
    insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
    values(p_user_id,job.id,'reserve',-reserved,'video-reserve:'||job.id::text,jsonb_build_object('media_type','video','model',model_id,'pricing_profile',profile));
  end if;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_now);
end;
$$;

create function public.begin_seedance_mini_job(
  p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,p_operation text,p_fingerprint text,p_parameters jsonb,p_references jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_seedance_mini_job(p_owner,p_user_id,p_request_id,p_mode,p_operation,p_fingerprint,p_parameters,p_references);
$$;

create function private.apply_seedance_mini_job(
  p_owner text,p_request_id uuid,p_event text,p_task_id text default null,p_error_code text default null,
  p_assets jsonb default '[]',p_cost_usd numeric default null,p_tokens bigint default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.video_jobs;
  balance_now numeric;
  final_credits numeric;
  difference numeric;
  usd numeric;
begin
  select * into job from public.video_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if not found or job.model<>'seedance-2.0-mini' then
    return jsonb_build_object('ok',false,'code','VIDEO_NOT_FOUND');
  end if;
  if p_event is null or p_event not in ('submitted','submission_unknown','rejected','processing','unknown','completed','failed') then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_EVENT');
  end if;
  if job.status='failed' or (job.status='completed' and job.billing_status<>'awaiting_balance') then
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
  end if;
  -- Once the provider has returned a completed clip, stale polls cannot refund or reopen it.
  if job.billing_status in ('awaiting_provider','awaiting_balance') and p_event<>'completed' then
    return jsonb_build_object('ok',true,'job',to_jsonb(job),'billing_pending',job.billing_status='awaiting_provider');
  end if;
  -- A null profile identifies old fixed-price Mini jobs. Preserve the original charge,
  -- plus the standard no-cost own-key, review, submission and failure paths.
  if job.pricing_profile is null or job.billing_mode='own_key' or job.operation='asset_review' or p_event<>'completed' then
    return private.apply_video_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets);
  end if;

  usd := coalesce(job.provider_cost_usd,p_cost_usd);
  if usd is null or usd=0 then
    update public.video_jobs set status='processing',billing_status='awaiting_provider',last_checked_at=now()
      where id=job.id returning * into job;
    return jsonb_build_object('ok',true,'job',to_jsonb(job),'billing_pending',true);
  end if;
  if usd='NaN'::numeric or usd<0 or usd>1000 or p_tokens<0 then
    return jsonb_build_object('ok',false,'code','VIDEO_BILLING_INVALID');
  end if;
  usd := ceil(usd*100000000)/100000000;
  final_credits := private.happywan_charge(usd,job.pricing_profile);
  difference := final_credits-job.reserved_credits;
  select balance into strict balance_now from public.credit_accounts where user_id=job.user_id for update;
  if balance_now<difference then
    update public.video_jobs set status='completed',billing_status='awaiting_balance',provider_cost_usd=usd,
      completion_tokens=coalesce(job.completion_tokens,p_tokens),generated_count=1,last_checked_at=now() where id=job.id returning * into job;
    return jsonb_build_object('ok',true,'job',to_jsonb(job),'required_credits',difference-balance_now,'final_credits',final_credits);
  end if;
  update public.credit_accounts set balance=balance-difference,total_spent=total_spent+final_credits,
    total_refunded=total_refunded+greatest(-difference,0),updated_at=now() where user_id=job.user_id returning balance into balance_now;
  if difference<>0 then
    insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
    values(job.user_id,job.id,case when difference<0 then 'refund' else 'reserve' end,-difference,'video-mini-adjust:'||job.id::text,
      jsonb_build_object('media_type','video','settlement_difference',true));
  end if;
  insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
  values(job.user_id,job.id,'spend',0,'video-spend:'||job.id::text,
    jsonb_build_object('media_type','video','charged_credits',final_credits,'provider_cost_usd',usd,'pricing_profile',job.pricing_profile));
  update public.video_jobs set status='completed',billing_status='settled',charged_credits=final_credits,provider_cost_usd=usd,
    completion_tokens=coalesce(job.completion_tokens,p_tokens),generated_count=1,last_checked_at=now(),settled_at=now(),error_code=null
    where id=job.id returning * into job;
  return jsonb_build_object('ok',true,'job',to_jsonb(job),'balance',balance_now);
end;
$$;

create function public.apply_seedance_mini_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,
  p_error_code text default null,p_assets jsonb default '[]',p_cost_usd numeric default null,p_tokens bigint default null)
returns jsonb language sql security invoker set search_path='' as $$
  select private.apply_seedance_mini_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets,p_cost_usd,p_tokens);
$$;

revoke all on function private.begin_seedance_mini_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_seedance_mini_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint) from public,anon,authenticated;
grant execute on function private.begin_seedance_mini_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_seedance_mini_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_seedance_mini_job(text,uuid,text,text,text,jsonb,numeric,bigint) to service_role;

-- An older deployment polling a new job cannot report cost. Wait for a new poll,
-- never spend the entire reserve as though this was a fixed-price job.
create or replace function public.apply_video_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,
  p_error_code text default null,p_assets jsonb default '[]'::jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  model_id text;
begin
  select model into model_id from public.video_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if not found then return jsonb_build_object('ok',false,'code','VIDEO_NOT_FOUND'); end if;
  if model_id='seedance-2.0-mini' then
    return private.apply_seedance_mini_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets);
  end if;
  return private.apply_video_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets);
end;
$$;

-- Classify old and new Mini rows separately without replacing the installed admin report.
do $$
declare
  definition text := pg_get_functiondef('private.get_admin_music_overview(date,date,text,integer)'::regprocedure);
  old_guard constant text := $old$case when v.model in ('kling-v4.5-preview',$old$;
  new_guard constant text := $new$case when (v.model='seedance-2.0-mini' and v.pricing_profile is not null) or v.model in ('kling-v4.5-preview',$new$;
begin
  if cardinality(string_to_array(definition,old_guard))<>2 then raise exception 'Unexpected video billing report definition'; end if;
  execute replace(definition,old_guard,new_guard);
end;
$$;

notify pgrst,'reload schema';
