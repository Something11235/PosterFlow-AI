-- Change limits in place. Preserve the service-only RPCs, pending holds,
-- original rate snapshots, lock order and the legacy fixed-hold path.
set local lock_timeout = '5s';

do $migration$
declare
  ppt_start text := pg_get_functiondef('private.begin_ppt_request(uuid,uuid,text,text,text,integer,integer)'::regprocedure);
  ppt_finish text := pg_get_functiondef('private.finish_ppt_request(uuid,uuid,jsonb,jsonb,text)'::regprocedure);
  tavern_start text := pg_get_functiondef('private.reserve_tavern_text(uuid,uuid,text,text,text,integer,integer,text,numeric)'::regprocedure);
  tavern_finish text := pg_get_functiondef('private.finish_tavern_request(uuid,uuid,text,jsonb,text,text,uuid,text)'::regprocedure);
  history_fn text := pg_get_functiondef('private.get_tavern_requests(uuid,uuid)'::regprocedure);
  reviews_fn text := pg_get_functiondef('private.list_tavern_billing_reviews(uuid)'::regprocedure);
  ppt_output constant text := 'p_output_bound not between 1 and 16000';
  ppt_reply constant text := 'octet_length(p_result::text)>524288';
  ppt_total constant text := 'j.metered and i+o>266000';
  tavern_output constant text := 'p_output_bound not between 64 and 4096';
  tavern_reply constant text := 'char_length(p_response_text)>65536';
  tavern_total constant text := $s$j.metered and ((u->>'total_tokens')::numeric>266000$s$;
  row_view constant text := 'private.tavern_request_view(j)';
begin
  if strpos(ppt_start, ppt_output)=0 or strpos(ppt_start, 'private.text_price_hold(')=0
     or strpos(ppt_finish, ppt_reply)=0 or strpos(ppt_finish, ppt_total)=0
     or strpos(tavern_start, tavern_output)=0 or strpos(tavern_start, 'private.text_price_hold(')=0
     or strpos(tavern_start, $s$p_model is distinct from 'deepseek-v4.1-flash'$s$)=0
     or strpos(tavern_finish, tavern_reply)=0 or strpos(tavern_finish, tavern_total)=0
     or strpos(history_fn, row_view)=0 or strpos(reviews_fn, row_view)=0
     or not exists (
       select 1 from pg_constraint where conrelid='public.tavern_requests'::regclass
         and conname='tavern_requests_response_text_check' and convalidated
         and pg_get_constraintdef(oid)='CHECK ((char_length(response_text) <= 65536))'
     ) then
    raise exception 'Unexpected Tavern or PPT request version';
  end if;

  -- PPT keeps 250,000 input tokens plus the same provider allowance as chat.
  ppt_start := replace(ppt_start, ppt_output,
    $s$p_output_bound not between 1 and (case when p_model='deepseek-v4.1-flash' then 393216 else 128000 end)$s$);
  ppt_finish := replace(ppt_finish, ppt_reply, 'octet_length(p_result::text)>4194304');
  ppt_finish := replace(ppt_finish, ppt_total, 'j.metered and i+o>659600');

  -- Tavern accepts full-context history. Its input bound is a UTF-8 byte
  -- estimate, while settlement checks the model's combined token window.
  tavern_start := replace(tavern_start, tavern_output, 'p_output_bound not between 64 and 393216');
  tavern_finish := replace(tavern_finish, tavern_reply, 'char_length(p_response_text)>3145728');
  tavern_finish := replace(tavern_finish, tavern_total, $s$j.metered and ((u->>'total_tokens')::numeric>1048576$s$);

  -- Keep oversized text out of the 50/100-row aggregates before JSON encoding.
  -- The existing view still controls expiry, field visibility and detail reads.
  create function private.tavern_list_view(p_row public.tavern_requests) returns jsonb
  language plpgsql stable security invoker set search_path='' as $view$
  begin
    if octet_length(p_row.response_text)>32768 then
      p_row.response_text := null;
    end if;
    return private.tavern_request_view(p_row);
  end;
  $view$;
  revoke all on function private.tavern_list_view(public.tavern_requests)
    from public,anon,authenticated,service_role;
  history_fn := replace(history_fn, row_view,
    'case when p_request_id is null then private.tavern_list_view(j) else private.tavern_request_view(j) end');
  reviews_fn := replace(reviews_fn, row_view, 'private.tavern_list_view(j)');

  execute history_fn;
  execute reviews_fn;
  execute ppt_finish;
  execute ppt_start;
  execute tavern_finish;
  execute tavern_start;

  alter table public.tavern_requests
    drop constraint tavern_requests_response_text_check,
    add constraint tavern_requests_response_text_check check (char_length(response_text) <= 3145728);
end;
$migration$;
