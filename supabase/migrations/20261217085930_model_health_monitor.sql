-- Service-only task health. Never read provider payloads, prompts, usage or results.
set local lock_timeout = '5s';

create table private.model_pauses (
  model text primary key,
  paused boolean not null,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create table private.model_health_cache (
  singleton boolean primary key default true check (singleton),
  observed_at timestamptz,
  live jsonb not null default '{}',
  alerts jsonb not null default '[]'
);
insert into private.model_health_cache default values;
alter table private.model_pauses enable row level security;
alter table private.model_health_cache enable row level security;
revoke all on private.model_pauses,private.model_health_cache from public,anon,authenticated,service_role;

-- Run inside the original reservation transaction, including any ledger entries.
-- AFTER INSERT cannot block an existing idempotent replay, callback or settlement.
-- Shared advisory locks let new jobs proceed in parallel but serialize with a pause.
create function private.guard_model_pause() returns trigger
language plpgsql security definer set search_path='' as $$
declare selected_model text;
begin
  if tg_table_name='canvas_text_requests' then
    selected_model := new.requested_model;
  else
    selected_model := new.model;
  end if;
  perform pg_advisory_xact_lock_shared(hashtextextended('model_pause:'||selected_model,0));
  if exists(select 1 from private.model_pauses where model=selected_model and paused) then
    raise sqlstate 'PT423' using message='MODEL_PAUSED';
  end if;
  return new;
end; $$;
revoke all on function private.guard_model_pause() from public,anon,authenticated,service_role;

create trigger guard_model_pause after insert on public.generation_jobs
  for each row when (new.billing_mode='platform') execute function private.guard_model_pause();
create trigger guard_model_pause after insert on public.music_jobs
  for each row when (new.billing_mode='platform') execute function private.guard_model_pause();
create trigger guard_model_pause after insert on public.video_jobs
  for each row when (new.billing_mode='platform' and new.operation='generate') execute function private.guard_model_pause();
create trigger guard_model_pause after insert on public.seed_audio_jobs
  for each row when (new.billing_mode='platform') execute function private.guard_model_pause();
create trigger guard_model_pause after insert on public.tavern_requests
  for each row execute function private.guard_model_pause();
create trigger guard_model_pause after insert on private.ppt_requests
  for each row execute function private.guard_model_pause();
create trigger guard_model_pause after insert on private.canvas_text_requests
  for each row execute function private.guard_model_pause();
create trigger guard_model_pause after insert on private.ai_chat_requests
  for each row execute function private.guard_model_pause();

create index if not exists health_generation_created_idx on public.generation_jobs (created_at);
create index if not exists health_guest_image_created_idx on public.apimart_image_jobs (created_at)
  where generation_job_id is null and user_id is null and billing_mode='own_key';
create index if not exists health_video_created_idx on public.video_jobs (created_at) where operation='generate';
create index if not exists health_canvas_created_idx on private.canvas_text_requests (created_at);
create index if not exists health_chat_created_idx on private.ai_chat_requests (created_at);

-- Only explicit provider failures count against reliability. Generic failures,
-- including APIMART_TASK_FAILED, may also reflect moderation or bad input.
create function private.model_health_failure(code text) returns text
language sql immutable security invoker set search_path='' as $$
  select case
    when code in ('IMAGE_PROVIDER_TIMEOUT','PROVIDER_TIMEOUT','VIDEO_PROVIDER_TIMEOUT',
      'VIDEO_PROVIDER_BUSY','MUSIC_PROVIDER_TIMEOUT','MUSIC_PROVIDER_BUSY','MUSIC_PROVIDER_JOB_FAILED',
      'SEED_AUDIO_PROVIDER_TIMEOUT','PPT_PROVIDER_TIMEOUT','PPT_PROVIDER_UNAVAILABLE',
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
revoke all on function private.model_health_failure(text) from public,anon,authenticated,service_role;

-- Exactly one row per recorded task. A provider shadow row is counted only for
-- guest images with no corresponding generation job. No joins to callbacks.
create view private.model_health_events with (security_invoker=true) as
select model, user_id, request_id, created_at, finished_at,
       case when mode='platform' then 'platform' else 'custom' end as source,
       case when result in ('succeeded','completed') then 'success'
            when result not in ('failed','refunded') then 'pending'
            when mode='own_key' then 'custom'
            else private.model_health_failure(code) end as outcome
from (
  select model,user_id,request_id,created_at,settled_at as finished_at,billing_mode as mode,
         status as result,error_code as code
    from public.generation_jobs
  union all
  select model,user_id,request_id,created_at,updated_at,billing_mode,status,error_code
    from public.apimart_image_jobs where user_id is null and generation_job_id is null and billing_mode='own_key'
  union all
  select model,user_id,request_id,created_at,settled_at,billing_mode,status,error_code
    from public.music_jobs
  union all
  select model,user_id,request_id,created_at,settled_at,billing_mode,status,error_code
    from public.video_jobs where operation='generate'
  union all
  select model,user_id,request_id,created_at,settled_at,billing_mode,status,error_code
    from public.seed_audio_jobs
  union all
  select model,user_id,request_id,created_at,settled_at,'platform',status,error_code
    from public.tavern_requests
  union all
  select model,user_id,request_id,created_at,finished_at,'platform',status,error_code
    from private.ppt_requests
  union all
  -- Canvas records do not include an end timestamp. Never infer zero latency.
  select coalesce(model,requested_model),user_id,request_id,created_at,null::timestamptz,'platform',status,error_code
    from private.canvas_text_requests
  union all
  select model,user_id,request_id,created_at,finished_at,'platform',status,error_code
    from private.ai_chat_requests
) j
where coalesce(code,'') not in ('REFERENCE_UPLOAD_FAILED','REFERENCE_UPLOAD_INCOMPLETE',
  'REFERENCE_UPLOAD_QUOTA_EXCEEDED','REFERENCE_UPLOAD_RATE_LIMITED','REFERENCE_UPLOAD_INVALID',
  'REFERENCE_UPLOAD_UNAVAILABLE','REFERENCE_LINK_UNAVAILABLE','REFERENCE_STORAGE_UNAVAILABLE',
  'SEED_AUDIO_UPLOAD_INVALID','VIDEO_REFERENCE_UNAVAILABLE','MUSIC_REFERENCE_STORAGE');
revoke all on private.model_health_events from public,anon,authenticated,service_role;

create function private.health_is_admin(actor uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from public.profiles p join auth.users a on a.id=p.id
    where p.id=actor and p.role='admin' and p.status='active' and p.deleted_at is null and a.email_confirmed_at is not null);
$$;
revoke all on function private.health_is_admin(uuid) from public,anon,authenticated,service_role;

-- Shared 60 s, on-demand cache for all sessions and all report time ranges.
-- Lock only on a cold read and recheck after waiting to coalesce refreshes.
create function private.health_snapshot() returns private.model_health_cache
language plpgsql security invoker set search_path='' as $$
declare
  snap private.model_health_cache;
  fresh jsonb;
  changes jsonb;
  observed timestamptz := statement_timestamp();
begin
  select * into strict snap from private.model_health_cache where singleton;
  if snap.observed_at > observed - interval '60 seconds' then return snap; end if;
  select * into strict snap from private.model_health_cache where singleton for update;
  if snap.observed_at > observed - interval '60 seconds' then return snap; end if;

  with recent as (
    select model,outcome,
      row_number() over (partition by model order by created_at desc,request_id desc,user_id desc,outcome) as rn
    from private.model_health_events
    where created_at >= observed - interval '6 hours' and created_at <= observed
      and source='platform' and outcome in ('success','upstream')
  ), stats as (
    select model,count(*) as n,round(100.0*count(*) filter(where outcome='success')/count(*),1) as pct
      from recent where rn<=20 group by model
  )
  select coalesce(jsonb_object_agg(model,jsonb_build_object(
      'valid',n,'rate',pct,'status',case when n<5 then 'insufficient' when pct<60 then 'down'
                                       when pct<90 then 'unstable' else 'healthy' end)), '{}')
  into fresh from stats;

  -- Start an alert for a newly degraded model. Recovery requires enough
  -- evidence: sample expiry is not a success and never clears manual pauses.
  with transitions as (
    select coalesce(n.key,o.key) as model,
           coalesce(n.value->>'status','insufficient') as status,
           coalesce(o.value->>'status','insufficient') as previous_status, observed as at
      from jsonb_each(fresh) n full join jsonb_each(snap.live) o on n.key=o.key
  )
  select coalesce(jsonb_agg(to_jsonb(t) order by model),'[]') into changes
    from transitions t where status<>previous_status and
      (status in ('unstable','down') or previous_status in ('unstable','down'));

  update private.model_health_cache
    set live=fresh,observed_at=observed,
        alerts=(select coalesce(jsonb_agg(value order by ord),'[]')
                  from jsonb_array_elements(changes||snap.alerts) with ordinality a(value,ord) where ord<=50)
    where singleton returning * into snap;
  return snap;
end; $$;
revoke all on function private.health_snapshot() from public,anon,authenticated,service_role;

create function private.get_model_health_status() returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare snap private.model_health_cache; states jsonb;
begin
  snap := private.health_snapshot();
  select coalesce(jsonb_object_agg(coalesce(p.model,n.key),
            case when p.paused then 'paused' else 'unstable' end),'{}')
    into states from jsonb_each(snap.live) n full join private.model_pauses p on n.key=p.model
    where p.paused or n.value->>'status' in ('unstable','down');
  return jsonb_build_object('ok',true,'models',states);
end; $$;

create function private.set_model_pause(p_actor_id uuid,p_model text,p_paused boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare snap private.model_health_cache;
begin
  if not private.health_is_admin(p_actor_id) then
    return jsonb_build_object('ok',false,'code','ADMIN_REQUIRED');
  end if;
  if p_paused is null or p_model is null or p_model !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$' then
    return jsonb_build_object('ok',false,'code','MODEL_HEALTH_INVALID');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('model_pause:'||p_model,0));
  insert into private.model_pauses(model,paused,changed_by)
    values(p_model,p_paused,p_actor_id)
    on conflict(model) do update set paused=excluded.paused,changed_by=excluded.changed_by,changed_at=now()
    where private.model_pauses.paused<>excluded.paused;
  -- Reads the same observation as other users. Manual controls are not cached.
  snap := private.health_snapshot();
  return jsonb_build_object('ok',true,'model',p_model,'paused',p_paused,
    'status',coalesce(snap.live->p_model->>'status','insufficient'));
end; $$;

create function private.get_admin_model_health(p_actor_id uuid,p_hours integer) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare
  snap private.model_health_cache;
  report jsonb;
  period_end constant timestamptz := statement_timestamp();
  period_start timestamptz;
  slot_count integer;
begin
  if not private.health_is_admin(p_actor_id) then
    return jsonb_build_object('ok',false,'code','ADMIN_REQUIRED');
  end if;
  if p_hours is null or p_hours not in (1,6,24,168) then
    return jsonb_build_object('ok',false,'code','MODEL_HEALTH_INVALID');
  end if;
  period_start := period_end-make_interval(hours=>p_hours);
  slot_count := case p_hours when 1 then 12 when 6 then 18 when 24 then 24 when 168 then 21 end;
  snap := private.health_snapshot();
  with data as materialized (
    select model,source,user_id,created_at,outcome,
           -- One slot per task. Interior boundaries belong to the later slot.
           -- Include the exact statement timestamp in the final slot.
           least(slot_count,width_bucket(extract(epoch from created_at-period_start),
                 0::numeric,p_hours*3600,slot_count)) as slot,
           source='platform' and outcome in ('success','upstream') as is_valid,
           case when outcome='success' and finished_at>=created_at
                then extract(epoch from (finished_at-created_at))*1000 end as elapsed
    from private.model_health_events
    where created_at between period_start and period_end
  ), stats as (
    select model,source,count(*) as calls,count(distinct user_id) as users,max(created_at) as last_at,
           count(*) filter(where outcome='pending') as pending,
           count(*) filter(where outcome='success') as success,
           count(*) filter(where is_valid) as valid,
           round(avg(elapsed)) as avg_ms,round(max(elapsed)) as max_ms,count(elapsed) as timed,
           jsonb_build_object(
             'upstream',count(*) filter(where outcome='upstream'),
             'network',count(*) filter(where outcome='network'),
             'content',count(*) filter(where outcome='content'),
             'invalid',count(*) filter(where outcome='invalid'),
             'platform',count(*) filter(where outcome='platform'),
             'custom',count(*) filter(where outcome='custom'),
             'unknown',count(*) filter(where outcome='unknown')) as failures
    from data group by model,source
  ), keys as (
    select model,source from stats
    union select model,'platform' from private.model_pauses where paused
    union select jsonb_object_keys(snap.live),'platform'
  ), periods as (
    select model,source,slot,jsonb_build_object('calls',count(*),
      'success',count(*) filter(where outcome='success'),'valid',count(*) filter(where is_valid)) as counts
    from data group by model,source,slot
  ), timeline as (
    -- Retain nulls for empty slots, including a paused model with no activity.
    select model,source,jsonb_agg(counts order by slot) as buckets
    from keys cross join generate_series(1,slot_count) as g(slot)
    left join periods using(model,source,slot)
    group by model,source
  )
  select coalesce(jsonb_agg(jsonb_build_object(
     'model',k.model,'source',k.source,'status',coalesce(l.info->>'status','insufficient'),
     'paused',coalesce(p.paused,false),'last_at',s.last_at,
     'calls',coalesce(s.calls,0),'users',coalesce(s.users,0),'pending',coalesce(s.pending,0),
     'success',coalesce(s.success,0),'valid',coalesce(s.valid,0),'buckets',k.buckets,
     'success_rate',round(100.0*s.success/nullif(s.valid,0),1),
     'avg_ms',s.avg_ms,'max_ms',s.max_ms,'timed',coalesce(s.timed,0),
     'live_valid',coalesce(l.info->'valid','0'::jsonb),'live_success_rate',l.info->'rate',
     'failures',coalesce(s.failures,'{"upstream":0,"network":0,"content":0,"invalid":0,"platform":0,"custom":0,"unknown":0}')
  ) order by k.model,k.source),'[]') into report
    from timeline k left join stats s using(model,source)
    left join private.model_pauses p on p.model=k.model and k.source='platform'
    cross join lateral (select case when k.source='platform' then snap.live->k.model end as info) l;
  return jsonb_build_object('ok',true,'updated_at',snap.observed_at,'period_end',period_end,
                            'rows',report,'alerts',snap.alerts,
                            'live_hours',6,'min_samples',5);
end; $$;

create function public.get_admin_model_health(p_actor_id uuid,p_hours integer) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.get_admin_model_health(p_actor_id,p_hours);
$$;
create function public.set_model_pause(p_actor_id uuid,p_model text,p_paused boolean) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.set_model_pause(p_actor_id,p_model,p_paused);
$$;
create function public.get_model_health_status() returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.get_model_health_status();
$$;

-- Public badges reflect manual choices only. Reading badges never runs the
-- automatic rating query or reads the administrator's snapshot or alerts.
create function private.get_model_pauses() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_object_agg(model,'paused'::text),'{}') from private.model_pauses where paused;
$$;
create or replace function public.get_model_badges() returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.get_model_badges() || jsonb_build_object('health',private.get_model_pauses());
$$;

revoke all on function public.get_model_badges(),private.get_model_pauses(),
  public.get_admin_model_health(uuid,integer),private.get_admin_model_health(uuid,integer),
  public.set_model_pause(uuid,text,boolean),private.set_model_pause(uuid,text,boolean),
  public.get_model_health_status(),private.get_model_health_status() from public,anon,authenticated;
grant execute on function public.get_model_badges(),private.get_model_pauses(),
  public.get_admin_model_health(uuid,integer),private.get_admin_model_health(uuid,integer),
  public.set_model_pause(uuid,text,boolean),private.set_model_pause(uuid,text,boolean),
  public.get_model_health_status(),private.get_model_health_status() to service_role;
