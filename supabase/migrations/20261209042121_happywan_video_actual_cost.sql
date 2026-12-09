-- APIMart Gold rates are shown in supplier credits (10 credits = USD 1).
-- Only newly created HappyWan jobs receive this version of the media price snapshot.
set local lock_timeout = '5s';

alter table public.video_jobs
  drop constraint video_jobs_model_check,
  drop constraint video_jobs_generation_shape,
  drop constraint video_jobs_reference_duration_ms_check,
  drop constraint video_jobs_reference_metadata_check,
  drop constraint video_jobs_history_fields,
  add constraint video_jobs_model_check check(model in (
    'seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash',
    'gemini-omni-1.1-flash','MiniMax-H3','MiniMax-H3-Max','wan3.0-video','flux-3-video','happywan','happywan-prime')),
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
      or (model in ('happywan','happywan-prime') and (requested_duration=-1 or requested_duration between 2 and 45)
          and resolution in ('480p','720p','1080p') and not is_draft and draft_source_id is null)
    )) or (operation='asset_review' and model in ('seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash')
       and requested_duration=0 and resolution is null and unit_credit_cost=0 and estimated_credits=0)
  ),
  add constraint video_jobs_reference_duration_ms_check check(reference_duration_ms between 0 and
    case when model in ('happywan','happywan-prime') then 45000 else 30000 end),
  add constraint video_jobs_reference_metadata_check check(jsonb_typeof(reference_metadata)='array' and jsonb_array_length(reference_metadata)<=
    case when model in ('happywan','happywan-prime') then 70 else 50 end),
  add constraint video_jobs_history_fields check(history_parameters is null or (jsonb_typeof(history_parameters)='object' and
    history_parameters - (case when model in ('happywan','happywan-prime') then
      array['model','prompt','duration','resolution','aspect_ratio','omni_reference_task_type','generation_type','audio','watermark','return_last_frame','nsfw_check']
    else array['model','prompt','duration','size','resolution','seed','generate_audio','return_last_frame','tools','nsfw_check',
      'draft','draft_request_id','output_format','watermark','omni_reference_task_type','aspect_ratio','task','continue_request_id','audio','safety_tolerance']
    end)='{}'::jsonb));

-- Used by both reservation and settlement so each job keeps its own conversion and markup.
create function private.happywan_charge(p_usd numeric, p_profile jsonb)
returns numeric language sql immutable strict security invoker set search_path='' as $$
  select ceil(p_usd*(p_profile->>'usd_cny')::numeric*(p_profile->>'markup')::numeric*2/(p_profile->>'credit_cny')::numeric)/2;
$$;
revoke all on function private.happywan_charge(numeric,jsonb) from public,anon,authenticated;
grant execute on function private.happywan_charge(numeric,jsonb) to service_role;

create function private.begin_happywan_job(
  p_owner text, p_user_id uuid, p_request_id uuid, p_mode text, p_operation text,
  p_fingerprint text, p_parameters jsonb, p_references jsonb
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  model_id text := p_parameters->>'model';
  res text := p_parameters->>'resolution';
  task_type text := p_parameters->>'omni_reference_task_type';
  ratio text := p_parameters->>'aspect_ratio';
  job public.video_jobs;
  requested_seconds integer;
  output_seconds integer;
  video_ms integer;
  audio_ms integer;
  output_rate numeric;
  input_rate numeric;
  estimated_usd numeric;
  reserve_seconds numeric;
  estimated numeric;
  reserved numeric;
  balance_before numeric;
  profile jsonb := '{"version":"happywan-gold-usd-half-v1","usd_cny":"7","credit_cny":"0.38","markup":"1.2","reserve_multiplier":1.6}';
begin
  if p_request_id is null or p_user_id is null or p_owner is null or coalesce(p_mode,'') not in ('platform','own_key')
    or (p_mode='platform' and p_owner <> 'user-'||p_user_id::text)
    or (p_mode='own_key' and p_owner !~ ('^user-'||p_user_id::text||'-[a-f0-9]{64}$'))
    or p_operation is distinct from 'generate' or coalesce(p_fingerprint,'') !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_parameters) is distinct from 'object' or coalesce(model_id,'') not in ('happywan','happywan-prime')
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

  if p_parameters-array['model','prompt','duration','resolution','aspect_ratio','omni_reference_task_type','generation_type','audio','watermark','return_last_frame','nsfw_check']<>'{}'::jsonb
    or coalesce(res,'') not in ('480p','720p','1080p') or coalesce(ratio,'') not in ('adaptive','21:9','16:9','4:3','1:1','3:4','9:16')
    or coalesce(task_type,'') not in ('auto','reference','edit','extend')
    or (p_parameters?'generation_type' and coalesce(p_parameters->>'generation_type','') not in ('frame','reference'))
    or jsonb_typeof(p_parameters->'duration') is distinct from 'number' or p_parameters->>'duration' !~ '^(-1|[2-9]|[1-3][0-9]|4[0-5])$'
    or jsonb_typeof(p_parameters->'prompt') is distinct from 'string' or char_length(p_parameters->>'prompt')>20000
    or (jsonb_array_length(p_references)=0 and (btrim(p_parameters->>'prompt')='' or task_type='reference'))
    or exists(select from unnest(array['audio','watermark','return_last_frame','nsfw_check']) flag
              where jsonb_typeof(p_parameters->flag) is distinct from 'boolean') then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;
  requested_seconds := (p_parameters->>'duration')::integer;
  if jsonb_array_length(p_references)>70 or exists(
    select from jsonb_array_elements(p_references) r group by r->>'kind'
    having count(*) > case when r->>'kind'='image' then 50 else 10 end
  ) then return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_COUNT'); end if;
  if exists(select from jsonb_array_elements(p_references) r where jsonb_typeof(r)<>'object'
    or r-array['id','kind','sha256','role','duration_ms','width','height','fps','codec','audio_codecs','container','size']<>'{}'::jsonb
    or jsonb_typeof(r->'id') is distinct from 'string' or coalesce(r->>'id','')=''
    or coalesce(r->>'kind','') not in ('image','video','audio'))
    or (select count(distinct r->>'id') from jsonb_array_elements(p_references) r)<>jsonb_array_length(p_references) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_INVALID');
  end if;
  if exists(select from jsonb_array_elements(p_references) r where r->>'kind' in ('video','audio') and
    (jsonb_typeof(r->'duration_ms') is distinct from 'number' or coalesce(r->>'duration_ms','') !~ '^[0-9]{4,5}$')) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION');
  end if;
  select coalesce(sum((r->>'duration_ms')::integer) filter(where r->>'kind'='video'),0),
         coalesce(sum((r->>'duration_ms')::integer) filter(where r->>'kind'='audio'),0)
    into video_ms,audio_ms from jsonb_array_elements(p_references) r;
  if video_ms>45000 or audio_ms>45000 or exists(select from jsonb_array_elements(p_references) r
    where r->>'kind' in ('video','audio') and (r->>'duration_ms')::integer not between 2000 and 45000) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION');
  end if;
  if (task_type in ('edit','extend') and (ratio<>'adaptive' or video_ms=0))
    or (task_type='edit' and requested_seconds<>-1) or (task_type='extend' and audio_ms>0) then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;

  if not exists(select from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED');
  end if;
  if not exists(select from public.profiles where id=p_user_id and status='active' and deleted_at is null) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN');
  end if;

  select r.output_usd,r.input_usd into strict output_rate,input_rate from (values
    ('happywan','480p',.04286,.04286), ('happywan','720p',.08571,.08571), ('happywan','1080p',.17143,.17143),
    ('happywan-prime','480p',.06429,.03857), ('happywan-prime','720p',.12857,.07714), ('happywan-prime','1080p',.25714,.15429)
  ) as r(model,resolution,output_usd,input_usd) where r.model=model_id and r.resolution=res;
  output_seconds := case requested_seconds when -1 then 45 else requested_seconds end;
  estimated_usd := output_seconds*output_rate + video_ms*input_rate/1000;
  -- Ceil the combined cost expressed in output seconds before applying the site's reserve buffer.
  reserve_seconds := ceil(estimated_usd/output_rate);
  estimated := private.happywan_charge(estimated_usd,profile);
  reserved := case when p_mode='platform' then private.happywan_charge(reserve_seconds*output_rate*(profile->>'reserve_multiplier')::numeric,profile) else 0 end;
  profile := profile||jsonb_build_object(
    'model',model_id,'resolution',res,'output_usd_per_second',output_rate,'input_usd_per_second',input_rate,
    'estimated_output_seconds',output_seconds,'input_video_ms',video_ms,'reserve_equivalent_seconds',reserve_seconds);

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
    requested_seconds,video_ms,0,estimated,reserved,p_references,p_parameters->>'prompt',p_parameters,now(),profile) returning * into job;
  if reserved>0 then
    insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
    values(p_user_id,job.id,'reserve',-reserved,'video-reserve:'||job.id::text,jsonb_build_object('media_type','video','model',model_id,'pricing_profile',profile));
  end if;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',balance_before);
end;
$$;

create function public.begin_happywan_job(
  p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,p_operation text,p_fingerprint text,p_parameters jsonb,p_references jsonb
) returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_happywan_job(p_owner,p_user_id,p_request_id,p_mode,p_operation,p_fingerprint,p_parameters,p_references);
$$;

create function private.apply_happywan_job(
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
  if not found or job.model not in ('happywan','happywan-prime') then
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
    values(job.user_id,job.id,case when difference<0 then 'refund' else 'reserve' end,-difference,'video-happywan-adjust:'||job.id::text,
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

create function public.apply_happywan_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,p_error_code text default null,
 p_assets jsonb default '[]',p_cost_usd numeric default null,p_tokens bigint default null)
returns jsonb language sql security invoker set search_path='' as $$select private.apply_happywan_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets,p_cost_usd,p_tokens);$$;

revoke all on function private.begin_happywan_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_happywan_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_happywan_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_happywan_job(text,uuid,text,text,text,jsonb,numeric,bigint) from public,anon,authenticated;
grant execute on function private.begin_happywan_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_happywan_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_happywan_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_happywan_job(text,uuid,text,text,text,jsonb,numeric,bigint) to service_role;

-- Keep the installed admin report (including later extensions) and its existing ACL.
do $$
declare
  definition text := pg_get_functiondef('private.get_admin_music_overview(date,date,text,integer)'::regprocedure);
  old_guard constant text := $old$case when v.model in ('seedance-2.5',$old$;
  new_guard constant text := $new$case when v.model in ('happywan','happywan-prime','seedance-2.5',$new$;
begin
  if cardinality(string_to_array(definition,old_guard))<>2 then raise exception 'Unexpected video billing report definition'; end if;
  execute replace(definition,old_guard,new_guard);
end;
$$;

notify pgrst,'reload schema';
