-- One deployment unit. Keep the existing function identities, grants, account
-- lock order, cost snapshots and continuation rules, including pending jobs.
set local lock_timeout = '5s';

do $migration$
declare
  start_fn text := pg_get_functiondef('private.begin_ai_chat_request(uuid,uuid,text,text,text,integer,integer)'::regprocedure);
  extend_fn text := pg_get_functiondef('private.extend_text_budget(text,uuid,uuid,numeric,text)'::regprocedure);
  finish_fn text := pg_get_functiondef('private.finish_ai_chat_request(uuid,uuid,jsonb,jsonb,text)'::regprocedure);
  output_guard constant text := 'p_output_bound not between 1 and 16000';
  draft_guard constant text := 'octet_length(p_source) not between 1 and 98304';
  final_draft_guard constant text := $s$octet_length(p_usage->>'checkpoint_source') between 1 and 98304$s$;
  reply_guard constant text := 'octet_length(p_result::text)>524288';
  usage_guard constant text := 'j.metered and i+o>266000';
begin
  -- Require both the metered budget migration and the later continuation guard.
  if strpos(start_fn, output_guard)=0 or strpos(start_fn, 'private.text_price_hold(')=0
     or strpos(extend_fn, draft_guard)=0 or strpos(finish_fn, final_draft_guard)=0
     or strpos(finish_fn, reply_guard)=0 or strpos(finish_fn, usage_guard)=0
     or strpos(finish_fn, $s$p_result ? 'continuation_reason'$s$)=0 then
    raise exception 'Unexpected AI chat budget or settlement version';
  end if;

  -- 1 MiB of source and 24 KiB for file boundary markers. Use the same guard
  -- on incremental checkpoints and the last checkpoint included in usage.
  extend_fn := replace(extend_fn, draft_guard, 'octet_length(p_source) not between 1 and 1073152');
  finish_fn := replace(finish_fn, final_draft_guard,
                       $s$octet_length(p_usage->>'checkpoint_source') between 1 and 1073152$s$);
  -- The reply may contain a serialized project and escaped strings inside JSON.
  finish_fn := replace(finish_fn, reply_guard, 'octet_length(p_result::text)>4194304');
  -- Settlement allows 250,000 input + 393,216 output and 16,384 additional
  -- provider tokens (hidden instructions and tools), not new user input.
  -- Only chat and its studio routes use these ceilings. Other ledgers keep
  -- their own request limits, including when they share extend_text_budget.
  start_fn := replace(start_fn, output_guard, 'p_output_bound not between 1 and 393216');
  finish_fn := replace(finish_fn, usage_guard, 'j.metered and i+o>659600');

  execute extend_fn;
  execute finish_fn;
  execute start_fn;
end;
$migration$;
