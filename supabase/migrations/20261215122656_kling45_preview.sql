-- Kling 4.5 Preview, Gold USD per output second. Reuse the shared video half-credit conversion.
set local lock_timeout = '5s';

alter table public.video_jobs
  drop constraint video_jobs_model_check,
  drop constraint video_jobs_generation_shape,
  add constraint video_jobs_model_check check(model in (
    'seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash',
    'gemini-omni-1.1-flash','MiniMax-H3','MiniMax-H3-Max','wan3.0-video','flux-3-video','happywan','happywan-prime','kling-v4.5-preview')),
  add constraint video_jobs_generation_shape check(
    (operation='generate' and resolution is not null and (
      (model in ('seedance-2.0-mini','seedance-2.0-fast') and requested_duration between 4 and 15 and resolution in ('480p','720p'))
      or (model='seedance-2.0' and requested_duration between 4 and 15 and resolution in ('480p','720p','1080p','4k'))
      or (model='seedance-2.5' and resolution in ('480p','720p','1080p') and (requested_duration=-1 or requested_duration between 4 and 30))
      or (model='seedance-2-5-flash' and resolution in ('480p','720p') and (requested_duration=-1 or requested_duration between 4 and 30) and not is_draft and draft_source_id is null)
      or (model='MiniMax-H3' and requested_duration between 4 and 15 and resolution in ('768p','2k','hd','fhd'))
      or (model='flux-3-video' and requested_duration between 5 and 20 and resolution in ('hd','fhd'))
      or (model='wan3.0-video' and (requested_duration=-1 or requested_duration between 2 and 30) and resolution in ('480p','720p','1080p'))
      or (model='MiniMax-H3-Max' and requested_duration between 5 and 15 and resolution in ('480p','768p','1080p'))
      or (model='gemini-omni-1.1-flash' and requested_duration=-1 and resolution in ('360p','720p','1080p','4k'))
      or (model='kling-v4.5-preview' and requested_duration between 3 and 45 and resolution in ('480p','1080p')
          and reference_duration_ms=0 and jsonb_array_length(reference_metadata)<=2 and not is_draft and draft_source_id is null)
      or (model in ('happywan','happywan-prime') and (requested_duration=-1 or requested_duration between 2 and 45)
          and resolution in ('480p','720p','1080p') and not is_draft and draft_source_id is null)
    )) or (operation='asset_review' and model in ('seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash')
       and requested_duration=0 and resolution is null and unit_credit_cost=0 and estimated_credits=0)
  );

create function private.begin_kling45_job(
  p_owner text, p_user_id uuid, p_request_id uuid, p_mode text, p_operation text,
  p_fingerprint text, p_parameters jsonb, p_references jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  model_id text := p_parameters->>'model';
  res text := p_parameters->>'resolution';
  ratio text := p_parameters->>'aspect_ratio';
  job public.video_jobs;
  requested_seconds integer;
  output_rate numeric;
  estimated_usd numeric;
  estimated numeric;
  reserved numeric;
  balance_before numeric;
  profile jsonb := '{"version":"kling45-gold-usd-half-v1","usd_cny":"7","credit_cny":"0.38","markup":"1.2","reserve_multiplier":1.6}';
begin
  if p_request_id is null or p_user_id is null or p_owner is null or coalesce(p_mode,'') not in ('platform','own_key')
    or (p_mode='platform' and p_owner <> 'user-'||p_user_id::text)
    or (p_mode='own_key' and p_owner !~ ('^user-'||p_user_id::text||'-[a-f0-9]{64}$'))
    or p_operation is distinct from 'generate' or coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_parameters) is distinct from 'object' or coalesce(model_id,'') <> 'kling-v4.5-preview'
    or jsonb_typeof(p_references) is distinct from 'array' then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_owner||':'||p_request_id::text,0));
  select * into job from public.video_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if found then
    if job.model<>model_id or job.operation<>p_operation or job.request_fingerprint<>p_fingerprint then
      return jsonb_build_object('ok',false,'code','VIDEO_REQUEST_CONFLICT');
    end if;
    return jsonb_build_object('ok',true,'existing',true,'job',to_jsonb(job));
  end if;

  if p_parameters-array['model','prompt','duration','resolution','aspect_ratio','nsfw_check']<>'{}'::jsonb
    or coalesce(res,'') not in ('480p','1080p') or coalesce(ratio,'') not in ('21:9','16:9','4:3','1:1','3:4','9:16')
    or jsonb_typeof(p_parameters->'duration') is distinct from 'number' or p_parameters->>'duration' !~ '^([3-9]|[1-3][0-9]|4[0-5])$'
    or jsonb_typeof(p_parameters->'prompt') is distinct from 'string' or char_length(btrim(p_parameters->>'prompt')) not between 1 and 32000
    or jsonb_typeof(p_parameters->'nsfw_check') is distinct from 'boolean' then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;
  if jsonb_array_length(p_references)>2 or exists(
    select from jsonb_array_elements(p_references) r where jsonb_typeof(r)<>'object'
      or r-array['id','kind','sha256','role','duration_ms','width','height','size']<>'{}'::jsonb
      or jsonb_typeof(r->'id') is distinct from 'string' or coalesce(r->>'id','')=''
      or r->>'kind' is distinct from 'image' or coalesce(r->>'role','') not in ('first_frame','last_frame'))
    or (select count(distinct r->>'id') from jsonb_array_elements(p_references) r)<>jsonb_array_length(p_references)
    or (select count(distinct r->>'role') from jsonb_array_elements(p_references) r)<>jsonb_array_length(p_references)
    or (jsonb_array_length(p_references)>0 and not (p_references @> '[{"role":"first_frame"}]'::jsonb)) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_INVALID');
  end if;
  requested_seconds := (p_parameters->>'duration')::integer;
  output_rate := case res when '480p' then 0.05294 else 0.19853 end;
  estimated_usd := requested_seconds*output_rate;
  estimated := private.happywan_charge(estimated_usd,profile);
  reserved := case when p_mode='platform' then private.happywan_charge(estimated_usd*(profile->>'reserve_multiplier')::numeric,profile) else 0 end;
  profile := profile||jsonb_build_object('model',model_id,'resolution',res,
    'output_usd_per_second',output_rate,'estimated_output_seconds',requested_seconds);

  select balance into balance_before from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('ok',false,'code','AUTH_REQUIRED'); end if;
  if p_mode='platform' and exists(select from public.video_jobs where user_id=p_user_id and billing_status='awaiting_balance') then
    return jsonb_build_object('ok',false,'code','VIDEO_UNSETTLED_BALANCE');
  end if;
  if (select count(*) from public.video_jobs where user_id=p_user_id and operation='generate' and status not in ('completed','failed'))>=3 then
    return jsonb_build_object('ok',false,'code','VIDEO_QUEUE_FULL');
  end if;
  if balance_before<reserved then
    return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','required',reserved,'balance',balance_before);
  end if;
  if reserved>0 then
    update public.credit_accounts set balance=balance-reserved,updated_at=now() where user_id=p_user_id returning balance into balance_before;
  end if;
  insert into public.video_jobs(user_id,owner_scope,request_id,billing_mode,operation,model,request_fingerprint,billing_status,resolution,
    requested_duration,reference_duration_ms,unit_credit_cost,estimated_credits,reserved_credits,reference_metadata,history_prompt,history_parameters,
    history_created_at,pricing_profile)
  values(p_user_id,p_owner,p_request_id,p_mode,p_operation,model_id,p_fingerprint,case when reserved>0 then 'reserved' else 'not_applicable' end,res,
    requested_seconds,0,0,estimated,reserved,p_references,p_parameters->>'prompt',p_parameters,now(),profile) returning * into job;
  if reserved>0 then
    insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
    values(p_user_id,job.id,'reserve',-reserved,'video-reserve:'||job.id::text,jsonb_build_object('media_type','video','model',model_id,'pricing_profile',profile));
  end if;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_before);
end;
$$;

create function public.begin_kling45_job(
  p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,p_operation text,p_fingerprint text,p_parameters jsonb,p_references jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_kling45_job(p_owner,p_user_id,p_request_id,p_mode,p_operation,p_fingerprint,p_parameters,p_references);
$$;

create function private.apply_kling45_job(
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
  if not found or job.model <> 'kling-v4.5-preview' then
    return jsonb_build_object('ok',false,'code','VIDEO_NOT_FOUND');
  end if;
  if p_event is null then return jsonb_build_object('ok',false,'code','INVALID_VIDEO_EVENT'); end if;
  if job.status='failed' or (job.status='completed' and job.billing_status<>'awaiting_balance') then
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
  end if;
  if p_event<>'completed' then
    if job.provider_cost_usd>0 and p_event in ('failed','rejected') then
      return jsonb_build_object('ok',false,'code','VIDEO_ALREADY_GENERATED');
    end if;
    return private.apply_video_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets);
  end if;
  if job.billing_mode='own_key' then
    update public.video_jobs set status='completed',billing_status='not_applicable',generated_count=1,
      charged_credits=0,settled_at=now(),last_checked_at=now(),error_code=null where id=job.id returning * into job;
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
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
    values(job.user_id,job.id,case when difference<0 then 'refund' else 'reserve' end,-difference,'video-kling45-adjust:'||job.id::text,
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

create function public.apply_kling45_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,p_error_code text default null,
 p_assets jsonb default '[]',p_cost_usd numeric default null,p_tokens bigint default null)
returns jsonb language sql security invoker set search_path='' as $$select private.apply_kling45_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets,p_cost_usd,p_tokens);$$;

revoke all on function private.begin_kling45_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_kling45_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_kling45_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_kling45_job(text,uuid,text,text,text,jsonb,numeric,bigint) from public,anon,authenticated;
grant execute on function private.begin_kling45_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_kling45_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_kling45_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_kling45_job(text,uuid,text,text,text,jsonb,numeric,bigint) to service_role;

-- Keep the installed admin report (including later extensions) and its existing ACL.
do $$
declare
  definition text := pg_get_functiondef('private.get_admin_music_overview(date,date,text,integer)'::regprocedure);
  old_guard constant text := $old$case when v.model in ('happywan','happywan-prime','seedance-2.5',$old$;
  new_guard constant text := $new$case when v.model in ('kling-v4.5-preview','happywan','happywan-prime','seedance-2.5',$new$;
begin
  if cardinality(string_to_array(definition,old_guard))<>2 then raise exception 'Unexpected video billing report definition'; end if;
  execute replace(definition,old_guard,new_guard);
end;
$$;

notify pgrst,'reload schema';
