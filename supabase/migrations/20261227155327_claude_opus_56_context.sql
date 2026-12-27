-- Claude-only input allowance. Keep the 128,000 output ceiling, existing
-- request identities, price snapshots, ACLs, checkpoint and byte limits.
-- Settlement guard: 1,000,000 input + 128,000 output + 16,384 provider
-- overhead. The provider may enforce a tighter combined context window.
set local lock_timeout = '5s';

do $migration$
declare
  scope text; start_fn text; finish_fn text;
  old_input constant text := 'p_input_bound not between 1 and 250000';
  new_input constant text :=
    $s$p_input_bound not between 1 and (case when p_model='claude-opus-5-6' then 1000000 else 250000 end)$s$;
  old_usage constant text := 'j.metered and i+o>659600';
  new_usage constant text :=
    $s$j.metered and i+o>(case when j.model='claude-opus-5-6' then 1144384 else 659600 end)$s$;
  old_tavern constant text := $s$j.metered and ((u->>'total_tokens')::numeric>1048576$s$;
  new_tavern constant text :=
    $s$j.metered and ((u->>'total_tokens')::numeric>(case when j.model='claude-opus-5-6' then 1144384 else 1048576 end)$s$;
begin
  -- Studio and persistent/stoppable chat use the same entry and settlement.
  foreach scope in array array['ai_chat','ppt'] loop
    start_fn := pg_get_functiondef(format('private.begin_%s_request(uuid,uuid,text,text,text,integer,integer)',scope)::regprocedure);
    finish_fn := pg_get_functiondef(format('private.finish_%s_request(uuid,uuid,jsonb,jsonb,text)',scope)::regprocedure);
    if strpos(start_fn,old_input)=0 or strpos(start_fn,'claude-opus-5-6')=0
       or strpos(finish_fn,old_usage)=0 or strpos(finish_fn,'private.text_cache_write_cost(')=0 then
      raise exception 'Unexpected % Claude capacity or settlement version', scope;
    end if;
    execute replace(start_fn,old_input,new_input);
    execute replace(finish_fn,old_usage,new_usage);
  end loop;

  -- Tavern takes an estimated UTF-8 byte count on entry. Only the actual
  -- token counter used for settlement needs the expanded allowance.
  finish_fn := pg_get_functiondef('private.finish_tavern_request(uuid,uuid,text,jsonb,text,text,uuid,text)'::regprocedure);
  if strpos(finish_fn,old_tavern)=0 or strpos(finish_fn,'private.tavern_snapshot_charge(')=0 then
    raise exception 'Unexpected Tavern settlement version';
  end if;
  execute replace(finish_fn,old_tavern,new_tavern);
end;
$migration$;
