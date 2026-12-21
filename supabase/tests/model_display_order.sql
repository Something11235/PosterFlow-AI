-- Isolated fixtures only. Exercise the same public RPCs used by the server.
begin;
set local plpgsql.check_asserts = on;
insert into auth.users(id,email,email_confirmed_at)
  values('77777777-7777-4777-8777-777777777777','model-display@example.invalid',now());
select public.ensure_signup_bonus('77777777-7777-4777-8777-777777777777');

do $$
declare
  fn text;
begin
  foreach fn in array array['private.update_model_display(uuid,bigint,jsonb,jsonb)',
                            'public.update_model_display(uuid,bigint,jsonb,jsonb)'] loop
    assert not has_function_privilege('anon',fn,'execute');
    assert not has_function_privilege('authenticated',fn,'execute');
    assert has_function_privilege('service_role',fn,'execute');
  end loop;
  assert not has_column_privilege('authenticated','private.model_badge_settings','model_order','select');
  assert not has_column_privilege('anon','private.model_badge_settings','model_order','update');
end;
$$;

set local role service_role;
do $$
declare
  actor uuid := '77777777-7777-4777-8777-777777777777';
  initial jsonb := public.get_model_badges();
  rev bigint := (initial->>'revision')::bigint;
  labels jsonb := initial->'badges' || '{"suno":"hot","flowmusic":"new"}'::jsonb;
  ordering jsonb := '{"music":["flowmusic","suno"]}';
  invalid jsonb;
  saved jsonb;
  r jsonb;
begin
  assert initial->'order' = '{}'::jsonb;
  assert initial ? 'health';
  assert not initial ? 'updated_by';
  r := public.update_model_display(gen_random_uuid(),rev,labels,ordering);
  assert r->>'code' = 'ADMIN_REQUIRED';
  foreach invalid in array array['[]'::jsonb, '{"bad":[]}', '{"bad":["suno"]}', '{"music":1}',
                                 '{"music":[]}', '{"music":[null]}', '{"music":["unknown"]}',
                                 '{"music":["suno","suno"]}', '{"music":["suno"],"image":["suno"]}'] loop
    r := public.update_model_display(actor,rev,labels,invalid);
    assert r->>'code' = 'MODEL_BADGES_INVALID';
  end loop;
  assert public.get_model_badges() = initial;
  r := public.update_model_display(actor,rev,labels,ordering);
  assert r->>'ok' = 'true' and (r->>'revision')::bigint = rev + 1;
  assert r->'order' = ordering and r->'badges' = labels;
  saved := public.get_model_badges();
  assert saved->'order' = ordering and saved->'badges' = labels and saved->'health' = initial->'health';

  r := public.update_model_display(actor,rev,initial->'badges','{}');
  assert r->>'code' = 'MODEL_BADGES_CONFLICT';
  r := public.update_model_display(actor,rev+1,'{"suno":"bad"}','{}');
  assert r->>'code' = 'MODEL_BADGES_INVALID';
  assert public.get_model_badges() = saved;

  labels := labels || '{"suno":""}'::jsonb;
  r := public.update_model_badges(actor,rev+1,labels);
  assert r->'order' = ordering and (r->>'revision')::bigint = rev + 2;
  assert public.get_model_badges()->'order' = ordering;
  r := public.update_model_display(actor,rev+2,labels,'{}');
  assert r->'order' = '{}'::jsonb and (r->>'revision')::bigint = rev + 3;
  assert public.get_model_badges()->'order' = '{}'::jsonb;
  assert public.get_model_badges()->'health' = initial->'health';
end;
$$;
reset role;
rollback;
