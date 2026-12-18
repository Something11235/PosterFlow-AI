-- Synthetic ledger entries only. Requests that returned a reply without
-- confirmed usage are successful deliveries, not an extra failed request.
begin;
set local plpgsql.check_asserts = on;
do $$
declare
  u uuid := gen_random_uuid(); other_user uuid := gen_random_uuid(); req uuid := gen_random_uuid();
  tag text := 'chat_' || left(u::text,8); report_day date := date '2026-12-11';
  midnight timestamptz := report_day::timestamp at time zone 'Asia/Shanghai';
  astra text := 'gpt-6.3-astra'; flash text := 'deepseek-v4.1-flash'; sol text := 'gpt-6.2-sol';
  r jsonb; counts jsonb; fp text := repeat('a',64);
  fn text := 'get_admin_ai_chat_overview(date,date,text,integer)';
begin
  assert not has_function_privilege('anon','public.'||fn,'execute');
  assert not has_function_privilege('authenticated','public.'||fn,'execute');
  assert not has_function_privilege('authenticated','private.'||fn,'execute');
  assert has_function_privilege('service_role','public.'||fn,'execute');
  assert not has_table_privilege('service_role','private.ai_chat_requests','select');
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data) values
    (u,tag||'@example.invalid',now(),jsonb_build_object('username',tag||'_owner')),
    (other_user,tag||'2@example.invalid',now(),jsonb_build_object('username',tag||'_other'));
  insert into private.ai_chat_requests
    (user_id,request_id,fingerprint,kind,model,status,created_at,reserved,charged,input_rate,output_rate,
     cache_rate,usage,result,error_code)
  values
    (u,req,fp,'chat',astra,'succeeded',midnight,1,0.0123,24,120,1.2,
      '{"status":"confirmed","input_tokens":200,"output_tokens":60,"cache_read_tokens":80,"cache_write_tokens":10,"total_tokens":260}',
      '{"reply":"NOT_FOR_ANALYTICS"}',null),
    (u,gen_random_uuid(),fp,'chat',flash,'failed',midnight+interval '2 hours',0.5,0,6,24,0.12,
      '{"status":"partial","input_tokens":999}',null,'AI_CHAT_RESPONSE_INTERRUPTED'),
    (u,gen_random_uuid(),fp,'chat',sol,'succeeded',midnight+interval '3 hours',0.5,0,6,30,0.3,
      '{"status":"missing"}','{"reply":"NOT_FOR_ANALYTICS"}','AI_CHAT_USAGE_UNCONFIRMED'),
    (u,gen_random_uuid(),fp,'chat',astra,'processing',midnight+interval '23 hours 59 minutes',0.4567,null,24,120,1.2,null,null,null),
    (other_user,req,fp,'chat',flash,'succeeded',midnight+interval '4 hours',1,0.0045,6,24,0.12,
      '{"status":"confirmed","input_tokens":40,"output_tokens":10,"cache_miss_tokens":10,"total_tokens":50}',null,null),
    (u,gen_random_uuid(),fp,'chat',astra,'succeeded',midnight-interval '1 microsecond',99,99,24,120,1.2,null,null,null),
    (u,gen_random_uuid(),fp,'chat',astra,'succeeded',midnight+interval '1 day',99,99,24,120,1.2,null,null,null);

  set local role service_role;
  r := public.get_admin_ai_chat_overview(report_day, report_day, upper(tag));
  counts := r->'metrics';
  assert counts @> '{"requests":5,"users":2,"completed":3,"pending":1,"failed":1,"unbilled":1,
    "input_tokens":240,"output_tokens":70,"cache_read_tokens":110,"cache_write_tokens":10,
    "credits":0.0168,"reserved":0.4567}'::jsonb, counts::text;
  assert jsonb_array_length(r->'models')=3;
  assert r->'models' @> '[{"model":"gpt-6.3-astra","requests":2,"credits":0.0123,"failed":0}]'::jsonb;
  assert r->'failures' = '[{"error_code":"AI_CHAT_RESPONSE_INTERRUPTED","requests":1}]'::jsonb;
  assert r#>>'{jobs,0,status}'='processing' and r#>'{jobs,0,charged_credits}'='null'::jsonb;
  assert strpos(r::text,'NOT_FOR_ANALYTICS')=0 and strpos(r::text,fp)=0;
  assert not exists(select 1 from jsonb_array_elements(r->'jobs') j where
    (j - array['request_id','user_id','username','email','created_at','model','status','input_tokens','output_tokens',
        'cache_read_tokens','cache_write_tokens','charged_credits','reserved_credits','error_code']) <> '{}');
  r := public.get_admin_ai_chat_overview(report_day, report_day, u::text, 1);
  assert jsonb_array_length(r->'jobs')=1 and (r#>>'{metrics,requests}')::int=4;
  assert (r#>>'{metrics,credits}')::numeric=0.0123 and (r#>>'{metrics,users}')::int=1;
  assert public.get_admin_ai_chat_overview(report_day, report_day, tag||'@example.invalid')->'metrics' = r->'metrics';
  assert public.get_admin_ai_chat_overview(report_day, report_day, tag||'_owner')->'metrics' = r->'metrics';
  r := public.get_admin_ai_chat_overview(report_day, report_day, tag||'_missing');
  assert (r#>>'{metrics,requests}')::int=0 and r->'jobs'='[]' and r->'failures'='[]' and r->'models'='[]';
  reset role;
end; $$;
rollback;
