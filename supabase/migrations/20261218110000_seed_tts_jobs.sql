-- Seed TTS 3.0 is a synchronous platform-only operation priced in CNY per
-- 10,000 input characters. The original Seed Audio 1.5 flow stays in USD/minute.
set local lock_timeout = '5s';

alter table public.seed_audio_jobs
  drop constraint seed_audio_jobs_model_check,
  drop constraint seed_audio_jobs_task_type_check,
  drop constraint seed_audio_jobs_price_kind_check,
  add constraint seed_audio_jobs_model_check check (
    (model='seed-audio-1.5' and task_type in ('generate','dubbing','separate')
     and price_kind in ('text','reference','reference-video','dubbing','separate'))
    or (model='doubao-seed-tts-3.0' and task_type='tts' and price_kind='tts'
        and billing_mode='platform' and provider_task_id is null and provider_cost_usd is null
        and reserved_credits>0 and (
          (status='submitting' and billing_status='reserved' and charged_credits=0)
          or (status='completed' and billing_status='settled' and charged_credits=reserved_credits)
          or (status='failed' and billing_status='refunded' and charged_credits=0)
        ))
  );

-- Do not let a legacy audio callback change, refund or reprice a TTS hold.
do $$
declare
  definition text := pg_get_functiondef('private.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint)'::regprocedure);
  marker constant text := 'where owner_scope=p_owner and request_id=p_request_id for update;';
begin
  if cardinality(string_to_array(definition,marker))<>2 then
    raise exception 'Unexpected installed apply_seed_audio_job definition';
  end if;
  execute replace(definition,marker,
    $new$where owner_scope=p_owner and request_id=p_request_id and model='seed-audio-1.5' for update;$new$);
end;
$$;

create function private.begin_seed_tts_job(
  p_owner text,p_user_id uuid,p_request_id uuid,p_fingerprint text,p_characters integer,
  p_expected_reserved_credits numeric
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.seed_audio_jobs;
  rate constant numeric := 1.5;
  markup constant numeric := 1.2;
  credit_cny constant numeric := 0.38;
  cost_cny numeric;
  held numeric;
  available numeric;
  profile jsonb;
begin
  if p_user_id is null or p_owner is distinct from ('user-'||p_user_id::text) then
    return jsonb_build_object('ok',false,'code','AUTH_REQUIRED');
  end if;
  if p_request_id is null or coalesce(p_fingerprint,'') !~ '^[0-9a-f]{64}$'
    or p_characters is null or p_characters not between 1 and 20000 then
    return jsonb_build_object('ok',false,'code','INVALID_AUDIO_INPUT');
  end if;

  -- Share the owner lock and request namespace with all Seed Audio operations.
  perform pg_advisory_xact_lock(hashtextextended('seed-audio:'||p_owner,0));
  select * into job from public.seed_audio_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if found then
    if job.model<>'doubao-seed-tts-3.0' or job.request_fingerprint<>p_fingerprint
       or job.user_id is distinct from p_user_id or job.pricing_profile->'characters' is distinct from to_jsonb(p_characters) then
      return jsonb_build_object('ok',false,'code','AUDIO_REQUEST_CONFLICT');
    end if;
    return jsonb_build_object('ok',true,'existing',true,'job',to_jsonb(job));
  end if;

  if not exists(select from auth.users where id=p_user_id and email_confirmed_at is not null) then
    return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED');
  end if;
  perform 1 from public.profiles where id=p_user_id and status='active' and deleted_at is null for update;
  if not found then return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN'); end if;

  cost_cny := rate*p_characters/10000;
  held := ceil(cost_cny*markup*2/credit_cny)/2;
  if p_expected_reserved_credits is distinct from held then
    return jsonb_build_object('ok',false,'code','AUDIO_QUOTE_CHANGED','reserved_credits',held);
  end if;
  update public.credit_accounts set balance=balance-held,updated_at=now()
    where user_id=p_user_id and balance>=held returning balance into available;
  if not found then
    return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS','reserved_credits',held);
  end if;

  profile := jsonb_build_object('version',1,'cny_per_10000',rate,'credit_cny',credit_cny,'markup',markup,
                                'characters',p_characters,'provider_cost_cny',cost_cny);
  insert into public.seed_audio_jobs(owner_scope,user_id,request_id,request_fingerprint,model,
                                     billing_mode,billing_status,task_type,price_kind,pricing_profile,reserved_credits)
    values(p_owner,p_user_id,p_request_id,p_fingerprint,'doubao-seed-tts-3.0','platform','reserved','tts','tts',profile,held)
    returning * into job;
  insert into public.credit_transactions(user_id,seed_audio_job_id,type,delta,idempotency_key,metadata)
    values(p_user_id,job.id,'reserve',-held,'seed-audio-reserve:'||job.id,
      jsonb_build_object('media_type','audio','model',job.model,'pricing_profile',profile));
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',available);
end;
$$;

create function private.finish_seed_tts_job(
  p_owner text,p_request_id uuid,p_success boolean,p_error_code text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.seed_audio_jobs;
  available numeric;
  charge numeric;
  refund numeric;
  event_kind text;
begin
  if p_success is null then return jsonb_build_object('ok',false,'code','INVALID_AUDIO_EVENT'); end if;
  select * into job from public.seed_audio_jobs where owner_scope=p_owner and request_id=p_request_id
    and model='doubao-seed-tts-3.0' for update;
  if not found then return jsonb_build_object('ok',false,'code','AUDIO_JOB_NOT_FOUND'); end if;
  -- A status check must not refund an active synchronous request. An explicit
  -- upstream/storage failure still releases the hold immediately.
  if job.billing_status<>'reserved' or
     (not p_success and p_error_code='SEED_TTS_TIMEOUT' and job.created_at>now()-interval '15 minutes') then
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
  end if;

  charge := case when p_success then job.reserved_credits else 0 end;
  refund := job.reserved_credits-charge;
  event_kind := case when p_success then 'spend' else 'refund' end;
  update public.credit_accounts set balance=balance+refund,total_refunded=total_refunded+refund,
    total_spent=total_spent+charge,updated_at=now() where user_id=job.user_id returning balance into strict available;
  insert into public.credit_transactions(user_id,seed_audio_job_id,type,delta,idempotency_key,metadata)
    values(job.user_id,job.id,event_kind,refund,'seed-audio-'||event_kind||':'||job.id,
      jsonb_build_object('media_type','audio','model',job.model,'charged_credits',charge,'reserved_credits',job.reserved_credits));
  update public.seed_audio_jobs set
    status=case when p_success then 'completed' else 'failed' end,
    billing_status=case when p_success then 'settled' else 'refunded' end,
    error_code=case when p_success then null when p_error_code ~ '^[A-Z0-9_]{1,100}$' then p_error_code else 'SEED_TTS_FAILED' end,
    charged_credits=charge,saw_completion=p_success,last_checked_at=now(),settled_at=now()
    where id=job.id returning * into job;
  return jsonb_build_object('ok',true,'job',to_jsonb(job),'balance',available);
end;
$$;

create function public.begin_seed_tts_job(
  p_owner text,p_user_id uuid,p_request_id uuid,p_fingerprint text,p_characters integer,
  p_expected_reserved_credits numeric
) returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_seed_tts_job(p_owner,p_user_id,p_request_id,p_fingerprint,p_characters,p_expected_reserved_credits);
$$;

create function public.finish_seed_tts_job(
  p_owner text,p_request_id uuid,p_success boolean,p_error_code text default null
) returns jsonb language sql security invoker set search_path='' as $$
  select private.finish_seed_tts_job(p_owner,p_request_id,p_success,p_error_code);
$$;

revoke all on function
  private.begin_seed_tts_job(text,uuid,uuid,text,integer,numeric),
  public.begin_seed_tts_job(text,uuid,uuid,text,integer,numeric),
  private.finish_seed_tts_job(text,uuid,boolean,text),
  public.finish_seed_tts_job(text,uuid,boolean,text)
  from public,anon,authenticated;
grant execute on function
  private.begin_seed_tts_job(text,uuid,uuid,text,integer,numeric),
  public.begin_seed_tts_job(text,uuid,uuid,text,integer,numeric),
  private.finish_seed_tts_job(text,uuid,boolean,text),
  public.finish_seed_tts_job(text,uuid,boolean,text)
  to service_role;

-- A failed attempt retains the input character count in the support table.
-- Only successful, settled speech contributes to billable usage.
create or replace function private.get_admin_seed_audio_overview(p_from date,p_to date,p_search text,p_limit integer)
returns jsonb language sql stable security definer set search_path = '' as $$
with filters as (
  select p_from::timestamp at time zone 'Asia/Shanghai' as start_at,
         (p_to+1)::timestamp at time zone 'Asia/Shanghai' as end_at,
         lower(left(trim(coalesce(p_search,'')),160)) as search
), jobs as (
  select j.id,j.request_id,j.provider_task_id,j.user_id,j.created_at,j.model,j.price_kind,j.status,
         j.billing_mode,j.billing_status,j.duration_ms,j.reserved_credits,j.charged_credits,j.error_code,
         case when j.task_type='tts' then (j.pricing_profile->>'characters')::integer end as characters
  from public.seed_audio_jobs j cross join filters f
  where j.created_at>=f.start_at and j.created_at<f.end_at
), metrics as (
  select count(*) as requests,
         count(*) filter (where status='completed' and billing_status in ('settled','not_applicable')) as completed,
         count(*) filter (where status='failed') as failed,
         count(*) filter (where status not in ('completed','failed') or billing_status='awaiting_balance') as pending,
         count(*) filter (where billing_status='awaiting_balance') as awaiting_balance,
         count(*) filter (where billing_mode='platform') as platform_jobs,
         count(*) filter (where billing_mode='own_key') as own_key_jobs,
         coalesce(sum(charged_credits) filter (where billing_status='settled'),0) as credits,
         coalesce(sum(reserved_credits) filter (where billing_status in ('reserved','awaiting_balance')),0) as reserved,
         coalesce(sum(duration_ms) filter (where status='completed' and billing_status in ('settled','not_applicable')),0) as duration_ms,
         coalesce(sum(characters) filter (where status='completed' and billing_status='settled'),0) as characters
  from jobs
), modes as (
  select price_kind, count(*) as requests,
         count(*) filter (where status='completed' and billing_status in ('settled','not_applicable')) as completed,
         coalesce(sum(charged_credits) filter (where billing_status='settled'),0) as credits
  from jobs group by price_kind
), failures as (
  select error_code,count(*) as requests from jobs where status='failed' group by error_code
), recent as (
  select j.*,p.username,u.email
  from jobs j
  left join public.profiles p on p.id=j.user_id
  left join auth.users u on u.id=j.user_id
  cross join filters f
  where f.search='' or j.user_id::text=f.search or j.request_id::text=f.search
    or lower(j.provider_task_id)=f.search
    or strpos(lower(p.username),f.search)>0 or strpos(lower(u.email),f.search)>0
  order by j.created_at desc,j.id desc
  limit greatest(1,least(coalesce(p_limit,100),100))
)
select jsonb_build_object(
  'metrics',(select to_jsonb(m) from metrics m),
  'modes',coalesce((select jsonb_agg(to_jsonb(m) order by m.requests desc,m.price_kind) from modes m),'[]'::jsonb),
  'failures',coalesce((select jsonb_agg(to_jsonb(f) order by f.requests desc,f.error_code) from failures f),'[]'::jsonb),
  'jobs',coalesce((select jsonb_agg(to_jsonb(r) order by r.created_at desc,r.id desc) from recent r),'[]'::jsonb)
);
$$;

-- Only definite upstream timeouts affect availability. A client rejection,
-- interrupted local task or storage failure is not proof of supplier downtime.
create or replace function private.model_health_failure(code text) returns text
language sql immutable security invoker set search_path='' as $$
  select case
    when code in ('IMAGE_PROVIDER_TIMEOUT','PROVIDER_TIMEOUT','VIDEO_PROVIDER_TIMEOUT',
      'VIDEO_PROVIDER_BUSY','MUSIC_PROVIDER_TIMEOUT','MUSIC_PROVIDER_BUSY','MUSIC_PROVIDER_JOB_FAILED',
      'SEED_AUDIO_PROVIDER_TIMEOUT','SEED_TTS_PROVIDER_TIMEOUT','PPT_PROVIDER_TIMEOUT','PPT_PROVIDER_UNAVAILABLE',
      'TAVERN_MODEL_TIMEOUT','PROVIDER_BAD_RESPONSE','PROVIDER_EMPTY_RESULT',
      'UPSTREAM_ERROR','UPSTREAM_TIMEOUT','PROVIDER_BUSY') then 'upstream'
    when code in ('AI_CHAT_RESPONSE_INTERRUPTED','AI_CHAT_TIMEOUT','TAVERN_CONNECTION_FAILED',
      'TAVERN_DNS_UNAVAILABLE','MUSIC_DNS_UNAVAILABLE','APIMART_CONNECTION_FAILED',
      'PROVIDER_DNS_FAILED','PPT_PROVIDER_UNREACHABLE','CANVAS_AI_PROVIDER_UNREACHABLE',
      'NETWORK_ERROR','CLIENT_DISCONNECTED') then 'network'
    when code in ('MUSIC_AUDIO_MATCH','MUSIC_AUDIO_COPYRIGHT','MUSIC_AUDIO_POLICY_REJECTED',
      'MUSIC_ARTIST_REFERENCE','MUSIC_LYRICS_COPYRIGHT','MUSIC_CONTENT_REJECTED','VIDEO_CONTENT_REJECTED',
      'SEED_AUDIO_CONTENT_REJECTED','IMAGE_CONTENT_REJECTED','CONTENT_REJECTED','CONTENT_FILTERED') then 'content'
    when code in ('VIDEO_TASK_CONSTRAINT','VIDEO_PARAMETER_INVALID','VIDEO_DRAFT_INVALID',
      'VIDEO_REFERENCE_DURATION','VIDEO_REFERENCE_INVALID','VIDEO_REFERENCE_RESOLUTION','VIDEO_OMNI_FRAME_INVALID',
      'VIDEO_CONTINUATION_INVALID','MUSIC_PARAMETER_TYPE_MISMATCH','MUSIC_AUDIO_INVALID','MUSIC_AUDIO_DURATION',
      'MUSIC_LYRICS_INVALID','MUSIC_REFERENCE_INVALID','SEED_AUDIO_INPUT_REJECTED','SEED_AUDIO_DURATION_LIMIT',
      'SEED_AUDIO_VOICE_SAMPLE_REJECTED','IMAGE_RESOLUTION_INVALID','IMAGE_SIZE_INVALID','REFERENCE_IMAGE_INVALID',
      'AI_CHAT_CONTEXT_EXCEEDED','TAVERN_PROVIDER_REQUEST_TOO_LARGE','PARAMETER_INVALID') then 'invalid'
    when code in ('MUSIC_PROVIDER_PERMISSION','MUSIC_PROVIDER_BALANCE','VIDEO_PROVIDER_PERMISSION',
      'VIDEO_PROVIDER_BALANCE','PROVIDER_AUTH_INVALID','PROVIDER_KEY_MISSING','PLATFORM_PROVIDER_NOT_CONFIGURED',
      'PROVIDER_BALANCE','PROVIDER_PERMISSION') then 'platform'
    else 'unknown' end;
$$;

notify pgrst,'reload schema';
