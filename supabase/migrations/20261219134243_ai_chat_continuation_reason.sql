-- Only extend the result whitelist. Keep grants, settlement math and historical results intact.
do $migration$
declare
  fn text := pg_get_functiondef('private.finish_ai_chat_request(uuid,uuid,jsonb,jsonb,text)'::regprocedure);
  old_guard constant text := $guard$p_result - 'reply' - 'balance_exhausted' <> '{}'::jsonb$guard$;
  new_guard constant text := $guard$p_result - 'reply' - 'balance_exhausted' - 'continuation_reason' <> '{}'::jsonb
      or (p_result ? 'continuation_reason' and
          (not j.metered or j.kind not in ('chat','blender') or p_result ? 'balance_exhausted'
           or jsonb_typeof(p_result->'continuation_reason') is distinct from 'string'
           or p_result->>'continuation_reason' not in ('length','timeout','interrupted')))$guard$;
begin
  if position(old_guard in fn) = 0 then
    raise exception 'Unexpected AI chat settlement version';
  end if;
  execute replace(fn, old_guard, new_guard);
end;
$migration$;
