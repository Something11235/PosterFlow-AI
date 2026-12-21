-- One short transaction per admission or poll. Never store prompts, files or credentials.
set local lock_timeout = '5s';
create table private.generation_queue (
  ticket uuid primary key default gen_random_uuid(),
  sequence_id bigint generated always as identity,
  lane text not null,
  owner_id uuid not null,
  request_id uuid not null,
  phase text not null check (phase in ('waiting','running','tracking')),
  expires_at timestamptz not null,
  unique(lane,owner_id,request_id)
);
alter table private.generation_queue enable row level security;
revoke all on private.generation_queue from public, anon, authenticated;
create index generation_dispatch on private.generation_queue(lane,phase,sequence_id);

-- Async providers return before inference ends. Retain the slot through the
-- durable job, including uncertain submissions. The hard lease bounds stale jobs.
create function private.generation_active(lane text, uid uuid, rid uuid)
returns boolean language sql stable set search_path='' as $$
  select case
    when lane in ('image','buytoken') then exists(
      select 1 from public.apimart_image_jobs where owner_scope='user-'||uid::text and user_id=uid and request_id=rid
      and billing_mode='platform' and status not in ('completed','failed'))
    when lane='video' then exists(
      select 1 from public.video_jobs where owner_scope='user-'||uid::text and user_id=uid and request_id=rid
      and billing_mode='platform' and status not in ('completed','failed'))
    when lane='music' then exists(
      select 1 from public.music_jobs where owner_scope='user-'||uid::text and user_id=uid and request_id=rid
      and billing_mode='platform' and status not in ('completed','failed'))
    when lane='audio' then exists(
      select 1 from public.seed_audio_jobs where owner_scope='user-'||uid::text and user_id=uid and request_id=rid
      and billing_mode='platform' and status not in ('completed','failed'))
    else false end
$$;
revoke all on function private.generation_active(text,uuid,uuid) from public,anon,authenticated;

create function public.generation_queue_step(p_action text,p_owner uuid,p_lane text,p_limit integer,
    p_request uuid default null,p_ticket uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  item private.generation_queue;
  free_slots integer;
  ahead integer;
  stamp timestamptz;
begin
  if p_owner is null or p_limit is null or p_limit not between 1 and 500
    or p_lane is null or p_lane not in ('image','buytoken','legacy','video','music','audio','tts','text')
    or p_action is null or p_action not in ('enter','poll','claim','cancel','finish') then
    raise exception 'Invalid queue request';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('generation-queue:'||p_lane,0));
  stamp := clock_timestamp();
  if p_action in ('finish','cancel') then
    if p_action='finish' and private.generation_active(p_lane,p_owner,p_request) then
      update private.generation_queue set phase='tracking',expires_at=stamp+
        case when p_lane='video' then interval '30 minutes' else interval '15 minutes' end
        where ticket=p_ticket and owner_id=p_owner and lane=p_lane and phase='running' and request_id=p_request;
    else
      delete from private.generation_queue where ticket=p_ticket and owner_id=p_owner and lane=p_lane
        and ((p_action='cancel' and phase='waiting') or (p_action='finish' and phase='running' and request_id=p_request));
    end if;
    return jsonb_build_object('state','closed');
  end if;
  delete from private.generation_queue where lane=p_lane and
    (expires_at<=stamp or (phase='tracking' and not private.generation_active(lane,owner_id,request_id)));
  if p_action='enter' then
    if p_request is null then raise exception 'Missing request id'; end if;
    if exists(select 1 from private.generation_queue where lane=p_lane and owner_id=p_owner and request_id=p_request) then
      return jsonb_build_object('state','duplicate');
    end if;
    if (select count(*) from private.generation_queue where lane=p_lane and owner_id=p_owner and phase='waiting')>=16 then
      return jsonb_build_object('state','full');
    end if;
    insert into private.generation_queue(lane,owner_id,request_id,phase,expires_at)
      values (p_lane,p_owner,p_request,'waiting',stamp+interval '90 seconds') returning * into item;
  else
    select * into item from private.generation_queue where ticket=p_ticket and lane=p_lane and owner_id=p_owner and phase='waiting';
    if not found or (p_action='claim' and item.request_id is distinct from p_request) then
      return jsonb_build_object('state','expired');
    end if;
    update private.generation_queue set expires_at=stamp+interval '90 seconds' where ticket=item.ticket;
  end if;
  select p_limit-count(*) filter(where phase<>'waiting'),
         count(*) filter(where phase='waiting' and sequence_id<item.sequence_id)
    into free_slots,ahead from private.generation_queue where lane=p_lane;
  -- Reserve available places for the oldest tickets even if a later client polls first.
  if ahead<free_slots then
    if p_action='poll' then return jsonb_build_object('state','ready'); end if;
    update private.generation_queue set phase='running',expires_at=stamp+interval '12 minutes' where ticket=item.ticket;
    return jsonb_build_object('state','running','ticket',item.ticket);
  end if;
  return jsonb_build_object('state','waiting','ticket',item.ticket,'ahead',ahead);
end;
$$;
revoke all on function public.generation_queue_step(text,uuid,text,integer,uuid,uuid) from public,anon,authenticated;
grant execute on function public.generation_queue_step(text,uuid,text,integer,uuid,uuid) to service_role;
