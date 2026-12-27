-- NULL means legacy or not listening. Only a new opted-in leader can arm a stop.
-- Keep the original owner, budget, expiry and idempotent finish operation intact.
set local lock_timeout = '5s';
alter table private.ai_chat_requests add column if not exists stop_requested boolean;

create or replace function private.begin_stoppable_ai_chat_request(
  p_user_id uuid,p_request_id uuid,p_model text,p_kind text,p_fingerprint text,p_input_bound integer,p_output_bound integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare reservation jsonb;
begin
  if p_kind is null or p_kind not in ('chat','blender') then
    return jsonb_build_object('code','AI_CHAT_INPUT_INVALID');
  end if;
  reservation := private.begin_ai_chat_request(
    p_user_id,p_request_id,p_model,p_kind,p_fingerprint,p_input_bound,p_output_bound);
  if reservation->>'leader'='true' then
    update private.ai_chat_requests set stop_requested=false
      where user_id=p_user_id and request_id=p_request_id and status='processing';
  end if;
  return reservation;
end; $$;

-- Single-row, indexed read. Never load a potentially multi-megabyte reply to poll.
-- A signal is monotonic and races safely with the original worker's finish.
create or replace function private.stop_ai_chat_request(p_user_id uuid,p_request_id uuid,p_signal boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state jsonb;
begin
  if p_signal then
    update private.ai_chat_requests set stop_requested=true
      where user_id=p_user_id and request_id=p_request_id and kind in ('chat','blender')
        and status='processing' and stop_requested is false;
  end if;
  select jsonb_build_object('request_id',request_id,'status',status,'stop_requested',stop_requested)
    into state from private.ai_chat_requests
    where user_id=p_user_id and request_id=p_request_id and kind in ('chat','blender')
      and stop_requested is not null;
  if not found then return jsonb_build_object('code','AI_CHAT_NOT_FOUND'); end if;
  return jsonb_build_object('ok',true,'request',state);
end; $$;

create or replace function public.begin_stoppable_ai_chat_request(
  p_user_id uuid,p_request_id uuid,p_model text,p_kind text,p_fingerprint text,p_input_bound integer,p_output_bound integer)
returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_stoppable_ai_chat_request(
    p_user_id,p_request_id,p_model,p_kind,p_fingerprint,p_input_bound,p_output_bound);
$$;
create or replace function public.stop_ai_chat_request(p_user_id uuid,p_request_id uuid,p_signal boolean)
returns jsonb language sql security invoker set search_path='' as $$
  select private.stop_ai_chat_request(p_user_id,p_request_id,p_signal);
$$;
revoke all on function private.begin_stoppable_ai_chat_request(uuid,uuid,text,text,text,integer,integer),
  public.begin_stoppable_ai_chat_request(uuid,uuid,text,text,text,integer,integer),
  private.stop_ai_chat_request(uuid,uuid,boolean), public.stop_ai_chat_request(uuid,uuid,boolean)
  from public,anon,authenticated;
grant execute on function private.begin_stoppable_ai_chat_request(uuid,uuid,text,text,text,integer,integer),
  public.begin_stoppable_ai_chat_request(uuid,uuid,text,text,text,integer,integer),
  private.stop_ai_chat_request(uuid,uuid,boolean), public.stop_ai_chat_request(uuid,uuid,boolean)
  to service_role;

-- A late signal may race an output-limit frame. Recovery must not restart that turn.
create or replace function private.ai_chat_view(j private.ai_chat_requests) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'request_id',j.request_id,'kind',j.kind,'model',j.model,'status',j.status,'error_code',j.error_code,
    'created_at',j.created_at,'finished_at',j.finished_at,'stop_requested',nullif(j.stop_requested,false)))
    || jsonb_build_object('billing',jsonb_build_object('status',case when j.status = 'processing' then 'held'
        when j.error_code is not null and coalesce(j.charged,0)=0 then 'refunded' else 'settled' end,
        'reserved_credits',j.reserved::text,'charged_credits',j.charged::text,'usage',j.usage))
    || coalesce(case when j.stop_requested then j.result-'continuation_reason' else j.result end,'{}'::jsonb);
$$;

-- Exclude a deliberate stop with no delivered text from the failure detector.
do $migration$
declare
  query text := pg_get_viewdef('private.model_health_events'::regclass);
  source constant text := 'FROM private.ai_chat_requests';
begin
  if position('AI_CHAT_STOPPED' in query)=0 then
    if position(source in query)=0 then raise exception 'Unexpected model health view'; end if;
    execute 'create or replace view private.model_health_events with (security_invoker=true) as ' ||
      replace(query,source,source || ' where error_code is distinct from ''AI_CHAT_STOPPED''');
  end if;
end;
$migration$;
