-- APIMart Gold prices are USD per billable minute. Store the rate and conversion
-- on each job so a subsequent price change cannot reprice existing tasks.
create table public.seed_audio_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete cascade,
  owner_scope text not null check (length(owner_scope) between 5 and 180),
  request_id uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  model text not null default 'seed-audio-1.5' check (model='seed-audio-1.5'),
  task_type text not null check (task_type in ('generate','dubbing','separate')),
  price_kind text not null check (price_kind in ('text','reference','reference-video','dubbing','separate')),
  status text not null default 'submitting' check (status in ('submitting','submitted','processing','submission_unknown','completed','failed')),
  provider_task_id text,
  billing_mode text not null check (billing_mode in ('platform','own_key')),
  billing_status text not null check (billing_status in ('reserved','not_applicable','settled','refunded','awaiting_balance')),
  pricing_profile jsonb not null,
  reserved_credits numeric not null default 0 check (reserved_credits>=0),
  charged_credits numeric not null default 0 check (charged_credits>=0),
  provider_cost_usd numeric,
  duration_ms bigint,
  saw_completion boolean not null default false,
  error_code text,
  created_at timestamptz not null default now(),
  last_checked_at timestamptz,
  settled_at timestamptz,
  unique (owner_scope,request_id),
  unique (owner_scope,provider_task_id),
  check (billing_mode <> 'platform' or user_id is not null),
  check ((task_type='generate' and price_kind in ('text','reference','reference-video')) or task_type=price_kind)
);
create index seed_audio_owner_history on public.seed_audio_jobs(owner_scope,created_at desc);
create index seed_audio_recover on public.seed_audio_jobs(last_checked_at nulls first)
  where billing_mode='platform' and billing_status in ('reserved','awaiting_balance') and provider_task_id is not null;
create table public.seed_audio_voices (
  owner_scope text not null,
  voice_id text not null,
  created_at timestamptz not null default now(),
  primary key(owner_scope,voice_id),
  unique (voice_id)
);
alter table public.seed_audio_jobs enable row level security;
alter table public.seed_audio_voices enable row level security;
revoke all on public.seed_audio_jobs, public.seed_audio_voices from public, anon, authenticated;
grant select on public.seed_audio_jobs to service_role;
grant select,insert,delete on public.seed_audio_voices to service_role;

alter table public.credit_transactions add column seed_audio_job_id uuid references public.seed_audio_jobs(id) on delete set null;
create index seed_audio_transactions on public.credit_transactions(seed_audio_job_id) where seed_audio_job_id is not null;

create function private.seed_audio_credits(p_usd numeric,p_profile jsonb)
returns numeric language sql immutable strict set search_path='' as $$
  select ceil(p_usd*(p_profile->>'usd_cny')::numeric*(p_profile->>'markup')::numeric*2/(p_profile->>'credit_cny')::numeric)/2
$$;
create function private.begin_seed_audio_job(p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,p_task_type text,p_fingerprint text,p_price_kind text,
  p_estimated_duration_ms bigint,p_estimate_source text,p_expected_reserved_credits numeric)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.seed_audio_jobs;
  profile jsonb;
  rate numeric;
  held numeric := 0;
  available numeric;
begin
  rate := case p_price_kind when 'text' then 0.15 when 'reference' then 0.15 when 'reference-video' then 0.90
                             when 'dubbing' then 0.60 when 'separate' then 0.05 end;
  if rate is null or p_owner is null or length(p_owner) not between 5 and 180 or p_request_id is null
     or p_mode is null or p_mode not in ('platform','own_key') or p_task_type is null or p_fingerprint is null
     or p_fingerprint !~ '^[0-9a-f]{64}$' or not ((p_task_type='generate' and p_price_kind in ('text','reference','reference-video'))
                                               or (p_task_type in ('dubbing','separate') and p_price_kind=p_task_type)) then
    return jsonb_build_object('ok',false,'code','INVALID_AUDIO_INPUT');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('seed-audio:'||p_owner,0));
  select * into job from public.seed_audio_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if found then
    if job.request_fingerprint<>p_fingerprint or job.billing_mode<>p_mode or job.user_id is distinct from p_user_id
       or job.task_type<>p_task_type or job.price_kind<>p_price_kind then
      return jsonb_build_object('ok',false,'code','AUDIO_REQUEST_CONFLICT');
    end if;
    return jsonb_build_object('ok',true,'existing',true,'job',to_jsonb(job));
  end if;
  profile := jsonb_build_object('version',2,'usd_per_minute',rate,'usd_cny',7,'credit_cny',0.38,'markup',1.2,
                                'estimated_duration_ms',p_estimated_duration_ms,'estimate_source',p_estimate_source);
  if p_mode='platform' then
    if p_user_id is null or p_owner<>'user-'||p_user_id::text then return jsonb_build_object('ok',false,'code','AUTH_REQUIRED'); end if;
    if not exists(select from auth.users where id=p_user_id and email_confirmed_at is not null) then return jsonb_build_object('ok',false,'code','EMAIL_UNVERIFIED'); end if;
    if not exists(select from public.profiles where id=p_user_id and status='active' and deleted_at is null) then return jsonb_build_object('ok',false,'code','ACCOUNT_FROZEN'); end if;
    if p_estimated_duration_ms is null or p_estimated_duration_ms<=0
       or p_estimated_duration_ms>(case when p_price_kind='separate' then 2160000 else 360000 end)
       or p_estimate_source is null or not (case p_price_kind
         when 'separate' then p_estimate_source='stems'
         when 'reference' then p_estimate_source in ('media','text')
         when 'text' then p_estimate_source='text'
         else p_estimate_source='media' end) then
      return jsonb_build_object('ok',false,'code','INVALID_AUDIO_ESTIMATE');
    end if;
    held := private.seed_audio_credits(rate*p_estimated_duration_ms/60000,profile);
    if p_expected_reserved_credits is distinct from held then
      return jsonb_build_object('ok',false,'code','AUDIO_QUOTE_CHANGED','reserved_credits',held);
    end if;
    update public.credit_accounts set balance=balance-held,updated_at=now() where user_id=p_user_id and balance>=held returning balance into available;
    if not found then return jsonb_build_object('ok',false,'code','INSUFFICIENT_CREDITS','reserved_credits',held); end if;
  end if;
  insert into public.seed_audio_jobs(owner_scope,user_id,request_id,request_fingerprint,billing_mode,billing_status,task_type,price_kind,pricing_profile,reserved_credits)
    values(p_owner,p_user_id,p_request_id,p_fingerprint,p_mode,case when p_mode='platform' then 'reserved' else 'not_applicable' end,
           p_task_type,p_price_kind,profile,held) returning * into job;
  if held>0 then
    insert into public.credit_transactions(user_id,seed_audio_job_id,type,delta,idempotency_key,metadata)
      values(p_user_id,job.id,'reserve',-held,'seed-audio-reserve:'||job.id,jsonb_build_object('media_type','audio','model',job.model,'pricing_profile',profile));
  end if;
  return jsonb_build_object('ok',true,'existing',false,'job',to_jsonb(job),'balance',available);
end;
$$;

create function private.apply_seed_audio_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,
                                             p_error_code text default null,p_cost_usd numeric default null,p_duration_ms bigint default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  job public.seed_audio_jobs;
  usd numeric;
  charge numeric := 0;
  difference numeric;
  available numeric;
begin
  if p_event is null or p_event not in ('submitted','submission_unknown','rejected','processing','completed','failed','checked') then
    return jsonb_build_object('ok',false,'code','INVALID_AUDIO_EVENT');
  end if;
  select * into job from public.seed_audio_jobs where owner_scope=p_owner and request_id=p_request_id for update;
  if not found then return jsonb_build_object('ok',false,'code','AUDIO_JOB_NOT_FOUND'); end if;
  if p_task_id is not null and job.provider_task_id is not null and p_task_id<>job.provider_task_id then
    return jsonb_build_object('ok',false,'code','AUDIO_REQUEST_CONFLICT');
  end if;
  if job.status='failed' or (job.status='completed' and job.billing_status<>'awaiting_balance') then
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
  end if;
  if p_event='checked' then
    -- Rotate the reconciliation queue even when the provider has no usable response.
    update public.seed_audio_jobs set last_checked_at=clock_timestamp() where id=job.id returning * into job;
    return jsonb_build_object('ok',true,'job',to_jsonb(job));
  end if;
  if p_event='completed' then
    if job.billing_mode='platform' then
      -- Prefer the supplier's total if available; duration_ms is already summed over stems.
      usd := coalesce(job.provider_cost_usd,
             case when p_cost_usd>0 and p_cost_usd<'Infinity'::numeric then p_cost_usd end,
             case when p_duration_ms>0 then p_duration_ms*(job.pricing_profile->>'usd_per_minute')::numeric/60000 end);
      if usd is null then
        update public.seed_audio_jobs set saw_completion=true,status='processing',last_checked_at=now() where id=job.id returning * into job;
        return jsonb_build_object('ok',true,'job',to_jsonb(job),'billing_pending',true);
      end if;
      charge := private.seed_audio_credits(usd,job.pricing_profile);
      difference := charge-job.reserved_credits;
      update public.credit_accounts set balance=balance-difference,total_spent=total_spent+charge,
        total_refunded=total_refunded+greatest(-difference,0),updated_at=now()
        where user_id=job.user_id and balance>=difference returning balance into available;
      if not found then
        update public.seed_audio_jobs set saw_completion=true,status='completed',billing_status='awaiting_balance',provider_cost_usd=usd,
          duration_ms=coalesce(duration_ms,p_duration_ms),last_checked_at=now() where id=job.id returning * into job;
        return jsonb_build_object('ok',true,'job',to_jsonb(job),'billing_pending',true);
      end if;
      insert into public.credit_transactions(user_id,seed_audio_job_id,type,delta,idempotency_key,metadata)
        values(job.user_id,job.id,'spend',-difference,'seed-audio-spend:'||job.id,
          jsonb_build_object('media_type','audio','model',job.model,'charged_credits',charge,'reserved_credits',job.reserved_credits,'provider_cost_usd',usd));
    end if;
    update public.seed_audio_jobs set saw_completion=true,status='completed',billing_status=case when billing_mode='platform' then 'settled' else 'not_applicable' end,
      charged_credits=charge,provider_cost_usd=usd,duration_ms=coalesce(duration_ms,p_duration_ms),last_checked_at=now(),settled_at=now() where id=job.id returning * into job;
  elsif job.saw_completion then
    return jsonb_build_object('ok',true,'job',to_jsonb(job),'billing_pending',true);
  elsif p_event in ('failed','rejected') then
    if job.billing_mode='platform' then
      update public.credit_accounts set balance=balance+job.reserved_credits,total_refunded=total_refunded+job.reserved_credits,updated_at=now()
        where user_id=job.user_id returning balance into available;
      insert into public.credit_transactions(user_id,seed_audio_job_id,type,delta,idempotency_key,metadata)
        values(job.user_id,job.id,'refund',job.reserved_credits,'seed-audio-refund:'||job.id,jsonb_build_object('media_type','audio','model',job.model));
    end if;
    update public.seed_audio_jobs set status='failed',billing_status=case when billing_mode='platform' then 'refunded' else 'not_applicable' end,
      error_code=left(p_error_code,100),last_checked_at=now(),settled_at=now() where id=job.id returning * into job;
  elsif p_event='submitted' then
    if p_task_id is null or p_task_id !~ '^[a-zA-Z0-9_-]{8,160}$' then return jsonb_build_object('ok',false,'code','INVALID_AUDIO_TASK'); end if;
    update public.seed_audio_jobs set provider_task_id=p_task_id,status=case when status='processing' then status else 'submitted' end,
      last_checked_at=now() where id=job.id returning * into job;
  elsif p_event='processing' or (p_event='submission_unknown' and job.provider_task_id is null) then
    update public.seed_audio_jobs set status=p_event,last_checked_at=now() where id=job.id returning * into job;
  end if;
  return jsonb_build_object('ok',true,'job',to_jsonb(job),'balance',available);
end;
$$;

create function public.begin_seed_audio_job(p_owner text,p_user_id uuid,p_request_id uuid,p_mode text,p_task_type text,p_fingerprint text,p_price_kind text,
  p_estimated_duration_ms bigint,p_estimate_source text,p_expected_reserved_credits numeric)
returns jsonb language sql security invoker set search_path='' as $$
 select private.begin_seed_audio_job(p_owner,p_user_id,p_request_id,p_mode,p_task_type,p_fingerprint,p_price_kind,
                                     p_estimated_duration_ms,p_estimate_source,p_expected_reserved_credits)
$$;
create function public.apply_seed_audio_job(p_owner text,p_request_id uuid,p_event text,p_task_id text default null,
                                           p_error_code text default null,p_cost_usd numeric default null,p_duration_ms bigint default null)
returns jsonb language sql security invoker set search_path='' as $$
 select private.apply_seed_audio_job(p_owner,p_request_id,p_event,p_task_id,p_error_code,p_cost_usd,p_duration_ms)
$$;
revoke all on function private.seed_audio_credits(numeric,jsonb),private.begin_seed_audio_job(text,uuid,uuid,text,text,text,text,bigint,text,numeric),
  private.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint),public.begin_seed_audio_job(text,uuid,uuid,text,text,text,text,bigint,text,numeric),
  public.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint) from public,anon,authenticated;
grant execute on function private.begin_seed_audio_job(text,uuid,uuid,text,text,text,text,bigint,text,numeric),
  private.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint),public.begin_seed_audio_job(text,uuid,uuid,text,text,text,text,bigint,text,numeric),
  public.apply_seed_audio_job(text,uuid,text,text,text,numeric,bigint) to service_role;
