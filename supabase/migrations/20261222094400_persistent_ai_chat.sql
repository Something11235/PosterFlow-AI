-- Each segment receives the remaining allowance from the previous settled
-- receipt. A null cap preserves the original request and all older price snapshots.
set local lock_timeout = '5s';
alter table private.ai_chat_requests add column if not exists run_budget numeric(18,4);

create or replace function private.begin_persistent_ai_chat_request(
  p_user_id uuid,p_request_id uuid,p_model text,p_kind text,p_fingerprint text,p_input_bound integer,
  p_output_bound integer,p_run_budget numeric)
returns jsonb language plpgsql security definer set search_path='' as $$
declare reservation jsonb;
begin
  if p_kind is null or p_kind not in ('chat','blender','game_free','game_demo','3d_free','3d_demo')
     or p_run_budget is null or p_run_budget not between 0.01 and 100 or round(p_run_budget,4)<>p_run_budget then
    return jsonb_build_object('code','AI_CHAT_INPUT_INVALID');
  end if;
  reservation := private.begin_ai_chat_request(
    p_user_id,p_request_id,p_model,p_kind,p_fingerprint,p_input_bound,p_output_bound);
  if reservation->>'leader'='true' then
    if jsonb_typeof(reservation->'meter') is distinct from 'object' then raise exception 'Missing meter'; end if;
    update private.ai_chat_requests set stop_requested=false,run_budget=p_run_budget
      where user_id=p_user_id and request_id=p_request_id and status='processing' and metered;
    if not found then raise exception 'Missing reservation'; end if;
    reservation := jsonb_set(reservation,'{meter,run_budget}',to_jsonb(p_run_budget::text));
  end if;
  return reservation;
end; $$;

create or replace function public.begin_persistent_ai_chat_request(
  p_user_id uuid,p_request_id uuid,p_model text,p_kind text,p_fingerprint text,p_input_bound integer,
  p_output_bound integer,p_run_budget numeric)
returns jsonb language sql security invoker set search_path='' as $$
  select private.begin_persistent_ai_chat_request(
    p_user_id,p_request_id,p_model,p_kind,p_fingerprint,p_input_bound,p_output_bound,p_run_budget);
$$;
revoke all on function private.begin_persistent_ai_chat_request(uuid,uuid,text,text,text,integer,integer,numeric),
  public.begin_persistent_ai_chat_request(uuid,uuid,text,text,text,integer,integer,numeric)
  from public,anon,authenticated;
grant execute on function private.begin_persistent_ai_chat_request(uuid,uuid,text,text,text,integer,integer,numeric),
  public.begin_persistent_ai_chat_request(uuid,uuid,text,text,text,integer,integer,numeric)
  to service_role;

create or replace function private.stop_ai_chat_request(p_user_id uuid,p_request_id uuid,p_signal boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare state jsonb;
begin
  if p_signal then
    update private.ai_chat_requests set stop_requested=true
      where user_id=p_user_id and request_id=p_request_id and (kind in ('chat','blender') or run_budget is not null)
        and status='processing' and stop_requested is false;
  end if;
  select jsonb_build_object('request_id',request_id,'status',status,'stop_requested',stop_requested)
    into state from private.ai_chat_requests
    where user_id=p_user_id and request_id=p_request_id and (kind in ('chat','blender') or run_budget is not null)
      and stop_requested is not null;
  if not found then return jsonb_build_object('code','AI_CHAT_NOT_FOUND'); end if;
  return jsonb_build_object('ok',true,'request',state);
end; $$;

-- Clamp measured overruns before extending the hold. Preserve the original
-- invoice in the ledger, the same way an account-balance overrun is recorded.
do $migration$
declare
  def text := pg_get_functiondef('private.finish_ai_chat_request(uuid,uuid,jsonb,jsonb,text)'::regprocedure);
  debit constant text := 'if j.metered and price>j.reserved then';
  drafts constant text := 'reason in (''AI_CHAT_TIMEOUT'',''AI_CHAT_RESPONSE_INTERRUPTED'',''AI_CHAT_BALANCE_EXHAUSTED'',';
begin
  if position('j.run_budget' in def)=0 then
    if position(debit in def)=0 or position('invoice := price;' in def)=0 or position(drafts in def)=0 then
      raise exception 'Unexpected AI chat settlement definition';
    end if;
    def := replace(def,'invoice := price;','invoice := coalesce(invoice,price);');
    def := replace(def,debit,'if j.run_budget is not null and price>j.run_budget then
      invoice := price;
      price := j.run_budget;
    end if;
    ' || debit);
    def := replace(def,drafts,drafts || '''AI_CHAT_STOPPED'',');
    execute def;
  end if;
end; $migration$;
notify pgrst, 'reload schema';
