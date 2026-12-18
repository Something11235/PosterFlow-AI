-- Isolated database only. Check the real invoker RPC with synthetic owners and no external calls.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
  rpc constant text := 'public.get_prompt_history(uuid,timestamptz,timestamptz,uuid,integer)';
  actor uuid := gen_random_uuid();
  peer uuid := gen_random_uuid();
  img uuid := gen_random_uuid();
  tune uuid := gen_random_uuid();
  clip uuid := gen_random_uuid();
  other_image uuid := gen_random_uuid();
  stamp timestamptz := statement_timestamp() - interval '1 hour';
  cutoff timestamptz := stamp - interval '30 days';
  expired timestamptz := statement_timestamp() - interval '7 days';
  image_params jsonb := '{"size":"custom","resolution":"2K","quality":"high","output_format":"png",
                         "custom_width":1536,"custom_height":1024}';
  music_params jsonb := '{"model":"suno","version":"v6","title":"海岸","custom":true,"instrumental":true}';
  video_params jsonb := '{"model":"seedance-2.0-mini","duration":5,"resolution":"720p","size":"16:9","generate_audio":false}';
  item record;
  first_page uuid[];
  next_page uuid[];
  last_id uuid;
  last_stamp timestamptz;
begin
  assert not has_function_privilege('anon', rpc, 'EXECUTE');
  assert not has_function_privilege('authenticated', rpc, 'EXECUTE');
  assert has_function_privilege('service_role', rpc, 'EXECUTE');
  assert not (select prosecdef from pg_proc where oid = rpc::regprocedure);

  insert into auth.users(id,email,email_confirmed_at)
    values (actor,actor||'@example.invalid',now()), (peer,peer||'@example.invalid',now());
  perform public.ensure_signup_bonus(actor);
  perform public.ensure_signup_bonus(peer);

  -- Same prompt, distinct requests. Three job types share one timestamp.
  insert into public.generation_jobs(id,user_id,request_id,billing_mode,provider,model,status,requested_count,
                                     prompt,created_at,image_keys,metadata)
  values ('33000000-1111-4111-8111-111111111111',actor,img,'platform','never-return-provider',
          'gpt-image-2.6-flare','succeeded',2,'海岸',stamp,'["never-return-file.png"]',
          image_params || '{"api_key":"never-return-key","url":"never-return-url","_request_id":"never-return-id",
                            "model":"never-return-custom","count":99,"references":["never-return-private"]}'),
         (gen_random_uuid(),actor,other_image,'own_key','test','old-model','succeeded',1,'海岸',stamp-interval '1 day','[]','{}'),
         (gen_random_uuid(),actor,gen_random_uuid(),'platform','test','old-model','succeeded',1,'',stamp,'[]','{}'),
         (gen_random_uuid(),actor,gen_random_uuid(),'platform','test','old-model','succeeded',1,'expired',expired,'[]','{}'),
         (gen_random_uuid(),peer,gen_random_uuid(),'platform','test','test','succeeded',1,'peer',stamp,'[]','{}');

  insert into public.music_jobs(id,user_id,owner_scope,request_id,billing_mode,model,version,request_fingerprint,
                                billing_status,history_created_at,history_prompt,history_parameters)
  select id,u,'never-return-'||u,req,'own_key','suno','v6',repeat('b',64),'not_applicable',dt,'海岸',music_params
  from (values ('22000000-1111-4111-8111-111111111111'::uuid,actor,tune,stamp),
               (gen_random_uuid(),actor,gen_random_uuid(),expired),
               (gen_random_uuid(),peer,gen_random_uuid(),stamp)) t(id,u,req,dt);

  insert into public.video_jobs(id,user_id,owner_scope,request_id,billing_mode,model,operation,request_fingerprint,
                                billing_status,unit_credit_cost,estimated_credits,resolution,requested_duration,
                                reference_metadata,history_created_at,history_prompt,history_parameters)
  select id,u,'user-'||u,req,'platform','seedance-2.0-mini','generate',repeat('a',64),
         'reserved',1,5,'720p',5,'[{"url":"never-return-video"}]',dt,'',video_params
  from (values ('11000000-1111-4111-8111-111111111111'::uuid,actor,clip,stamp),
               (gen_random_uuid(),actor,gen_random_uuid(),expired),
               (gen_random_uuid(),peer,gen_random_uuid(),stamp)) t(id,u,req,dt);

  set local role service_role;
  assert (select count(*) from public.get_prompt_history(actor,cutoff)) = 4;
  assert (select count(*) from public.get_prompt_history(peer,cutoff)) = 3;
  assert not exists(select from public.get_prompt_history(null,cutoff));
  assert not exists(select from public.get_prompt_history(actor,stamp));
  assert (select count(*) from public.get_prompt_history(actor,stamp-interval '1 minute')) = 3;
  assert not exists(select from public.get_prompt_history(actor,cutoff) h where to_jsonb(h)::text like '%never-return%');

  select * into strict item from public.get_prompt_history(actor,cutoff) where kind='image' and created_at=stamp;
  assert item.parameters = image_params || jsonb_build_object('_request_id',img,'model','gpt-image-2.6-flare','count',2);
  select * into strict item from public.get_prompt_history(actor,cutoff) where kind='image' and created_at<stamp;
  assert item.parameters = jsonb_build_object('_request_id',other_image,'model','old-model','count',1);
  select * into strict item from public.get_prompt_history(actor,cutoff) where kind='music';
  assert item.parameters = music_params || jsonb_build_object('_request_id',tune);
  select * into strict item from public.get_prompt_history(actor,cutoff) where kind='video';
  assert item.prompt='参考素材创作' and item.parameters = video_params || jsonb_build_object('_request_id',clip);

  select array_agg(id order by pos) into first_page
    from public.get_prompt_history(actor,cutoff,null,null,2) with ordinality as h(id,prompt,created_at,kind,parameters,pos);
  assert first_page = array['33000000-1111-4111-8111-111111111111','22000000-1111-4111-8111-111111111111']::uuid[];
  select array_agg(id order by pos) into next_page
    from public.get_prompt_history(actor,cutoff,stamp,first_page[2],2) with ordinality as h(id,prompt,created_at,kind,parameters,pos);
  assert cardinality(next_page)=2 and next_page[1]='11000000-1111-4111-8111-111111111111' and not first_page && next_page;
  assert not exists(select from public.get_prompt_history(actor,cutoff,stamp-interval '1 day',next_page[2]));
  reset role;

  -- The API takes the first 50 rows, then uses the 51st to decide if it should offer a cursor.
  insert into public.generation_jobs(user_id,request_id,billing_mode,provider,model,status,requested_count,prompt,created_at)
    select actor,gen_random_uuid(),'platform','test','test','succeeded',1,'batch-'||i,stamp
    from generate_series(1,52) i;
  set local role service_role;
  assert (select count(*) from public.get_prompt_history(actor,cutoff,null,null,500)) = 51;
  select id,created_at into strict last_id,last_stamp from public.get_prompt_history(actor,cutoff)
    with ordinality where ordinality=50;
  assert (select count(*) from public.get_prompt_history(actor,cutoff,last_stamp,last_id)) = 6;
  reset role;
end;
$$;

rollback;
