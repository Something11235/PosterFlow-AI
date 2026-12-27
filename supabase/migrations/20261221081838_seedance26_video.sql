-- Seedance 2.6 uses the last free slot in the 15-minute APIMart refresh cycle.
-- The existing video health / pause triggers are model-agnostic.
set local lock_timeout='5s';

insert into private.supplier_price_cards(model,slot,tiers)
values ('seedance-2-6',14,'{720P,1080P,4K,720P-input,1080P-input,4K-input}');

alter table public.video_jobs
  drop constraint video_jobs_model_check,
  drop constraint video_jobs_generation_shape,
  add constraint video_jobs_model_check check(model in (
    'seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash','seedance-2-6',
    'gemini-omni-1.1-flash','MiniMax-H3','MiniMax-H3-Max','wan3.0-video','flux-3-video','happywan','happywan-prime','kling-v4.5-preview','muse-video-2-ext')),
  add constraint video_jobs_generation_shape check(
    (operation='generate' and resolution is not null and (
      (model in ('seedance-2.0-mini','seedance-2.0-fast') and requested_duration between 4 and 15 and resolution in ('480p','720p'))
      or (model='seedance-2.0' and requested_duration between 4 and 15 and resolution in ('480p','720p','1080p','4k'))
      or (model='seedance-2.5' and resolution in ('480p','720p','1080p') and (requested_duration=-1 or requested_duration between 4 and 30))
      or (model='seedance-2-5-flash' and resolution in ('480p','720p') and (requested_duration=-1 or requested_duration between 4 and 30) and not is_draft and draft_source_id is null)
      or (model='seedance-2-6' and resolution in ('720p','1080p','4k') and (requested_duration=-1 or requested_duration between 4 and 30)
          and not is_draft and draft_source_id is null)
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
    )) or (operation='asset_review' and model in ('seedance-2.0-mini','seedance-2.0','seedance-2.0-fast','seedance-2.5','seedance-2-5-flash','seedance-2-6')
       and requested_duration=0 and resolution is null and unit_credit_cost=0 and estimated_credits=0)
  );

create function private.begin_seedance26_job(p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,
  p_operation text,p_fingerprint text,p_parameters jsonb,p_references jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  model_id constant text := 'seedance-2-6';
  profile jsonb := '{"version":"seedance26-gold-half-v1","usd_cny":"7","credit_cny":"0.38","markup":"1.2","reserve_multiplier":"1.6"}';
  job public.video_jobs;
  account_balance numeric;
  res text;
  task_type text := coalesce(p_parameters->>'omni_reference_task_type','auto');
  frame_size text := coalesce(p_parameters->>'size','adaptive');
  output_seconds integer := 0;
  first_frames integer;
  last_frames integer;
  video_ms integer := 0;
  audio_ms integer := 0;
  usd_per_second numeric;
  estimated_usd numeric;
  estimated numeric := 0;
  reserved numeric := 0;
begin
  if p_request_id is null or p_user_id is null or p_owner is null or p_mode is null
    or p_mode not in ('platform','own_key')
    or (p_mode='platform' and p_owner <> 'user-'||p_user_id::text)
    or (p_mode='own_key' and p_owner !~ ('^user-'||p_user_id::text||'-[a-f0-9]{64}$'))
    or p_operation is null or p_operation not in ('generate','asset_review')
    or p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_parameters) is distinct from 'object' or p_parameters->>'model' is distinct from model_id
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
  if not exists(select 1 from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED');
  end if;
  if not exists(select 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null) then
    return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN');
  end if;

  if jsonb_array_length(p_references)>50 or exists(
    select 1 from jsonb_array_elements(p_references) r
    where jsonb_typeof(r) <> 'object' or r-array['id','kind','sha256','asset_url','role','duration_ms','width','height','fps','codec','size'] <> '{}'::jsonb
      or jsonb_typeof(r->'id') is distinct from 'string' or coalesce(r->>'kind','') not in ('image','video','audio')
      or (coalesce(r->>'role','')<>'' and (r->>'kind'<>'image' or r->>'role' not in ('first_frame','last_frame','reference_image')))
  ) then return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT'); end if;

  if exists(select from jsonb_array_elements(p_references) r where r ? 'size' and
      case when jsonb_typeof(r->'size')='number' and r->>'size' ~ '^[1-9][0-9]{0,8}$'
        then (r->>'size')::integer > case r->>'kind'
          when 'image' then 30*1024*1024-1 when 'video' then 200*1024*1024 else 15*1024*1024 end
        else true end) then
    return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_SIZE');
  end if;

  if p_operation='generate' then
    res := p_parameters->>'resolution';
    if res is null or res not in ('720p','1080p','4k')
      or task_type not in ('auto','reference','edit','extend')
      or frame_size not in ('16:9','9:16','1:1','4:3','3:4','21:9','adaptive')
      or p_parameters-array['model','prompt','duration','size','resolution','seed','generate_audio','return_last_frame','tools','nsfw_check','output_format','watermark','omni_reference_task_type'] <> '{}'::jsonb
      or jsonb_typeof(p_parameters->'duration') is distinct from 'number' or p_parameters->>'duration' !~ '^(-1|[4-9]|[12][0-9]|30)$'
      or jsonb_typeof(p_parameters->'prompt') is distinct from 'string' or char_length(btrim(p_parameters->>'prompt')) not between 1 and 32000 then
      return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
    end if;
    if (select count(distinct r->>'id') from jsonb_array_elements(p_references) r)<>jsonb_array_length(p_references) then
      return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_INVALID');
    end if;
    if exists(select 1 from jsonb_array_elements(p_references) r group by r->>'kind'
      having count(*) > case when r->>'kind'='image' then 30 else 10 end) then
      return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_COUNT');
    end if;
    if exists(select 1 from jsonb_array_elements(p_references) r where r->>'kind' in ('video','audio') and
      (jsonb_typeof(r->'duration_ms') is distinct from 'number' or coalesce(r->>'duration_ms','') !~ '^[0-9]{4,5}$')) then
      return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION');
    end if;
    if exists(select 1 from jsonb_array_elements(p_references) r where r->>'kind' in ('video','audio')
      and (r->>'duration_ms')::integer not between 2000 and 30000) then
      return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION');
    end if;
    select coalesce(sum((r->>'duration_ms')::integer) filter(where r->>'kind'='video'),0),
           coalesce(sum((r->>'duration_ms')::integer) filter(where r->>'kind'='audio'),0),
           count(*) filter(where r->>'role'='first_frame'),count(*) filter(where r->>'role'='last_frame')
      into video_ms,audio_ms,first_frames,last_frames from jsonb_array_elements(p_references) r;
    if video_ms>30000 or audio_ms>30000 then return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_DURATION'); end if;

    output_seconds := (p_parameters->>'duration')::integer;
    if first_frames>1 or last_frames>first_frames then
      return jsonb_build_object('ok',false,'code','VIDEO_REFERENCE_ROLE');
    end if;
    if (task_type='reference' and jsonb_array_length(p_references)=0)
      or (task_type in ('edit','extend') and (video_ms=0 or frame_size<>'adaptive'))
      or (video_ms>0 and task_type in ('auto','edit') and (
        output_seconds<>-1 or frame_size<>'adaptive' or exists(select from jsonb_array_elements(p_references) r
          where r->>'kind'='video' and (r->>'duration_ms')::integer<4000)))
      or (first_frames>0 and (video_ms>0 or audio_ms>0 or frame_size<>'adaptive')) then
      return jsonb_build_object('ok',false,'code','VIDEO_TASK_CONSTRAINT');
    end if;

    -- At quote time, auto length uses 30 seconds. The input tier applies to
    -- both output and reference video seconds. Audio adds no billable duration.
    usd_per_second := case res
      when '720p' then case when video_ms>0 then 0.1512 else 0.25272 end
      when '1080p' then case when video_ms>0 then 0.37424 else 0.62208 end
      when '4k' then case when video_ms>0 then 0.62208 else 1.01088 end
    end;
    usd_per_second := private.video_price_usd(model_id,upper(res)||case when video_ms>0 then '-input' else '' end,usd_per_second);
    estimated_usd := ((case when output_seconds=-1 then 30 else output_seconds end) + video_ms/1000.0) * usd_per_second;
    estimated := private.happywan_charge(estimated_usd,profile);
    if p_mode='platform' then
      reserved := private.happywan_charge(estimated_usd*(profile->>'reserve_multiplier')::numeric,profile);
    end if;
    profile := profile||jsonb_build_object('model',model_id,'resolution',res,'output_usd_per_second',usd_per_second,
      'estimated_output_seconds',case when output_seconds=-1 then 30 else output_seconds end,
      'reference_duration_ms',video_ms,'estimated_usd',estimated_usd);
  elsif p_parameters <> jsonb_build_object('model',model_id) or jsonb_array_length(p_references)<>1 then
    return jsonb_build_object('ok',false,'code','INVALID_VIDEO_INPUT');
  end if;

  select balance into account_balance from public.credit_accounts where user_id=p_user_id for update;
  if not found then return jsonb_build_object('ok',false,'code','AUTH_REQUIRED'); end if;
  if p_mode='platform' and exists(select 1 from public.video_jobs where user_id=p_user_id and billing_status='awaiting_balance') then
    return jsonb_build_object('ok',false,'code','VIDEO_UNSETTLED_BALANCE');
  end if;
  if (select count(*) from public.video_jobs where user_id=p_user_id and operation=p_operation and status not in ('completed','failed'))>=3 then
    return jsonb_build_object('ok',false,'code','VIDEO_QUEUE_FULL');
  end if;
  if account_balance<reserved then
    return jsonb_build_object('ok',false,'code','CREDITS_INSUFFICIENT','required',reserved,'balance',account_balance);
  end if;
  if reserved>0 then
    update public.credit_accounts set balance=balance-reserved,updated_at=now() where user_id=p_user_id returning balance into account_balance;
  end if;
  insert into public.video_jobs(user_id,owner_scope,request_id,billing_mode,operation,model,request_fingerprint,billing_status,resolution,
    requested_duration,reference_duration_ms,unit_credit_cost,estimated_credits,reserved_credits,reference_metadata,history_prompt,history_parameters,history_created_at,pricing_profile)
  values(p_user_id,p_owner,p_request_id,p_mode,p_operation,model_id,p_fingerprint,case when reserved>0 then 'reserved' else 'not_applicable' end,res,
    output_seconds,video_ms,0,estimated,reserved,p_references,coalesce(p_parameters->>'prompt',''),
    case when p_operation='generate' then p_parameters end,case when p_operation='generate' then now() end,profile)
  returning * into job;
  if reserved>0 then
    insert into public.credit_transactions(user_id,video_job_id,type,delta,idempotency_key,metadata)
    values(p_user_id,job.id,'reserve',-reserved,'video-reserve:'||job.id::text,jsonb_build_object('media_type','video','model',model_id,'pricing_profile',profile));
  end if;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',account_balance);
end;
$$;

create function public.begin_seedance26_job(p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,
  p_operation text,p_fingerprint text,p_parameters jsonb,p_references jsonb)
returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_seedance26_job(p_owner,p_user_id,p_request_id,p_mode,p_operation,p_fingerprint,p_parameters,p_references);
$$;

create function private.apply_seedance26_job(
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
  if not found or job.model<>'seedance-2-6' then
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
  if job.operation='asset_review' and p_event='completed' then
    if jsonb_typeof(p_assets) is distinct from 'array' or jsonb_array_length(p_assets)<>1
      or p_assets#>>'{0,status}' is distinct from 'Active'
      or coalesce(p_assets#>>'{0,asset_url}','') !~ '^asset://[A-Za-z0-9_-]{4,160}$' then
      return jsonb_build_object('ok',false,'code','VIDEO_BAD_ASSET');
    end if;
    -- Preserve validated media metadata (fps, codec, dimensions) for future generations.
    update public.video_jobs set status='completed',billing_status='not_applicable',last_checked_at=now(),settled_at=now(),
      error_code=null,asset_results=jsonb_build_array(job.reference_metadata->0||jsonb_build_object(
        'asset_id',p_assets#>>'{0,asset_id}','asset_url',p_assets#>>'{0,asset_url}','status','Active'))
      where id=job.id returning * into job;
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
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
    values(job.user_id,job.id,case when difference<0 then 'refund' else 'reserve' end,-difference,'video-seedance26-adjust:'||job.id::text,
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

create function public.apply_seedance26_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,
  p_error_code text default null,p_assets jsonb default '[]',p_cost_usd numeric default null,p_tokens bigint default null)
returns jsonb language sql security invoker set search_path='' as $$
  select private.apply_seedance26_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets,p_cost_usd,p_tokens);
$$;

revoke all on function private.begin_seedance26_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_seedance26_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint) from public,anon,authenticated;
grant execute on function private.begin_seedance26_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  public.begin_seedance26_job(text,uuid,uuid,text,text,text,jsonb,jsonb),
  private.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint),
  public.apply_seedance26_job(text,uuid,text,text,text,jsonb,numeric,bigint) to service_role;

-- Keep the installed reports and their grants, and prevent legacy pollers from
-- settling Seedance 2.6 at the reserved amount when the actual cost is missing.
do $migration$
declare
  signature regprocedure;
  original text;
  expected text;
  replacement text;
begin
  for signature,expected,replacement in values
    ('private.get_admin_music_overview(date,date,text,integer)'::regprocedure,
      $old$or v.model in ('muse-video-2-ext',$old$,
      $new$or v.model in ('seedance-2-6','muse-video-2-ext',$new$),
    ('public.apply_video_job(text,uuid,text,text,text,jsonb)'::regprocedure,
      $old$if model_id='muse-video-2-ext' then$old$,
      $new$if model_id='seedance-2-6' then
    return private.apply_seedance26_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_assets);
  elsif model_id='muse-video-2-ext' then$new$)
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
