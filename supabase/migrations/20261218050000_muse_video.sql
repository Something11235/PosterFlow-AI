-- APIMart Muse Video 2 Ext. The existing model-pause trigger and health view cover
-- every platform generation in video_jobs. Display labels remain admin-managed.
set local lock_timeout='5s';

insert into private.supplier_price_cards(model,slot,tiers) values ('muse-video-2-ext',13,'{720P}');

alter table public.video_jobs
  drop constraint video_jobs_model_check,
  drop constraint video_jobs_generation_shape,
  drop constraint video_jobs_history_fields,
  add constraint video_jobs_model_check check(model in (
    'seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash',
    'gemini-omni-1.1-flash','MiniMax-H3','MiniMax-H3-Max','wan3.0-video','flux-3-video','happywan','happywan-prime','kling-v4.5-preview','muse-video-2-ext')),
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
      or (model='muse-video-2-ext' and requested_duration between 4 and 30 and resolution='720p'
          and reference_duration_ms=0 and jsonb_array_length(reference_metadata)<=10 and not is_draft and draft_source_id is null)
      or (model='kling-v4.5-preview' and requested_duration between 3 and 45 and resolution in ('480p','1080p')
          and reference_duration_ms=0 and jsonb_array_length(reference_metadata)<=2 and not is_draft and draft_source_id is null)
      or (model in ('happywan','happywan-prime') and (requested_duration=-1 or requested_duration between 2 and 45)
          and resolution in ('480p','720p','1080p') and not is_draft and draft_source_id is null)
    )) or (operation='asset_review' and model in ('seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash')
       and requested_duration=0 and resolution is null and unit_credit_cost=0 and estimated_credits=0)
  ),
  add constraint video_jobs_history_fields check(history_parameters is null or (jsonb_typeof(history_parameters)='object' and
    history_parameters - (case
    when model='muse-video-2-ext' then array['model','prompt','duration','resolution','aspect_ratio','generation_type']
    when model in ('happywan','happywan-prime') then
      array['model','prompt','duration','resolution','aspect_ratio','omni_reference_task_type','generation_type','audio','watermark','return_last_frame','nsfw_check']
    else array['model','prompt','duration','size','resolution','seed','generate_audio','return_last_frame','tools','nsfw_check',
      'draft','draft_request_id','output_format','watermark','omni_reference_task_type','aspect_ratio','task','continue_request_id','audio','safety_tolerance']
    end)='{}'::jsonb));

create function private.begin_muse_video_job(
  p_owner text, p_user_id uuid, p_request_id uuid, p_mode text, p_operation text,
  p_fingerprint text, p_parameters jsonb, p_references jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  model_id constant text := 'muse-video-2-ext';
  res text := p_parameters->>'resolution';
  job public.video_jobs;
  requested_seconds integer;
  mode_name text := p_parameters->>'generation_type';
  image_count integer;
  rate numeric;
  estimated_usd numeric;
  estimated numeric;
  reserved numeric;
  balance_now numeric;
  profile jsonb := '{"version":"muse-video-gold-usd-half-v1","usd_cny":"7","credit_cny":"0.38","markup":"1.2","reserve_multiplier":1.6}';
begin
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


  if p_parameters-array['model','prompt','duration','resolution','aspect_ratio','generation_type']<>'{}'::jsonb
    or res is distinct from '720p'
    or coalesce(p_parameters->>'aspect_ratio','') not in ('auto','1:1','16:9','9:16','4:3','3:4','3:2','2:3','21:9')
    or (p_parameters?'generation_type' and coalesce(mode_name,'') not in ('frame','reference'))
    or jsonb_typeof(p_parameters->'duration') is distinct from 'number' or p_parameters->>'duration' !~ '^([4-9]|[12][0-9]|30)$'
    or jsonb_typeof(p_parameters->'prompt') is distinct from 'string' or p_parameters->>'prompt' !~ '[^[:space:]]'
    or char_length(p_parameters->>'prompt')>32000 then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;

  -- Auto omits generation_type. Frame uses exactly one image, reference uses 1–10.
  image_count := jsonb_array_length(p_references);
  if image_count>10 or (mode_name='frame' and image_count<>1) or (mode_name='reference' and image_count=0) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_COUNT');
  end if;
  if exists(
    select from jsonb_array_elements(p_references) r where jsonb_typeof(r)<>'object'
      or r-array['id','kind','sha256','width','height','size']<>'{}'::jsonb
      or jsonb_typeof(r->'id') is distinct from 'string' or coalesce(r->>'id','')=''
      or r->>'kind' is distinct from 'image'
      or jsonb_typeof(r->'size') is distinct from 'number' or r->>'size' !~ '^[1-9][0-9]{0,7}$')
    or (select count(distinct r->>'id') from jsonb_array_elements(p_references) r)<>image_count then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_INVALID');
  end if;
  if (select sum((r->>'size')::integer) from jsonb_array_elements(p_references) r)>11*1024*1024 then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_SIZE');
  end if;

  requested_seconds := (p_parameters->>'duration')::integer;
  rate := private.video_price_usd(model_id,'720P',0.012);
  estimated_usd := requested_seconds*rate;
  estimated := private.happywan_charge(estimated_usd,profile);
  reserved := case when p_mode='platform' then private.happywan_charge(estimated_usd*(profile->>'reserve_multiplier')::numeric,profile) else 0 end;
  profile := profile||jsonb_build_object('model',model_id,'resolution',res,'output_usd_per_second',rate,
    'estimated_output_seconds',requested_seconds,'estimated_usd',estimated_usd);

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
    requested_seconds,0,0,estimated,reserved,p_references,p_parameters->>'prompt',p_parameters,now(),profile) returning * into job;
  if reserved>0 then
    insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
    values(p_user_id,job.id,'reserve',-reserved,'video-reserve:'||job.id::text,jsonb_build_object('media_type','video','model',model_id,'pricing_profile',profile));
  end if;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_now);
end;
$$;

create function public.begin_muse_video_job(
  p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,p_operation text,p_fingerprint text,p_parameters jsonb,p_references jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_muse_video_job(p_owner,p_user_id,p_request_id,p_mode,p_operation,p_fingerprint,p_parameters,p_references);
$$;

create function private.apply_muse_video_job(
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
  if not found or job.model<>'muse-video-2-ext' then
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
  if job.billing_mode='own_key' or p_event<>'completed' then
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
    values(job.user_id,job.id,case when difference<0 then 'refund' else 'reserve' end,-difference,'video-muse-adjust:'||job.id::text,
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

create function public.apply_muse_video_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,
  p_error_code text default null,p_assets jsonb default '[]',p_cost_usd numeric default null,p_tokens bigint default null)
returns jsonb language sql security invoker set search_path='' as $$
  select private.apply_muse_video_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets,p_cost_usd,p_tokens);
$$;

revoke all on function private.begin_muse_video_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_muse_video_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint) from public,anon,authenticated;
grant execute on function private.begin_muse_video_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_muse_video_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_muse_video_job(text,uuid,text,text,text,jsonb,numeric,bigint) to service_role;

-- Keep the installed reports and their grants, and prevent legacy pollers from
-- settling Muse at the reserved amount when the actual cost is missing.
do $migration$
declare
  signature regprocedure;
  original text;
  expected text;
  replacement text;
begin
  for signature,expected,replacement in values
    ('private.get_admin_music_overview(date,date,text,integer)'::regprocedure,
      $old$or v.model in ('kling-v4.5-preview',$old$,
      $new$or v.model in ('muse-video-2-ext','kling-v4.5-preview',$new$),
    ('public.apply_video_job(text,uuid,text,text,text,jsonb)'::regprocedure,
      $old$if model_id='seedance-2.0-mini' then$old$,
      $new$if model_id='muse-video-2-ext' then
    return private.apply_muse_video_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets);
  elsif model_id='seedance-2.0-mini' then$new$)
  loop
    original := pg_get_functiondef(signature);
    if cardinality(string_to_array(original,expected))<>2 then
      raise exception 'Unexpected video function definition for %',signature;
    end if;
    execute replace(original,expected,replacement);
  end loop;
end;
$migration$;

notify pgrst,'reload schema';
