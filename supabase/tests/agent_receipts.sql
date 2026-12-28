-- Exercise the original business RPCs with an Agent ticket. All data rolls back.
begin;
set local plpgsql.check_asserts=on;
update private.supplier_price_cards set prices='{
  "gpt-6.3-astra":{"input":24,"output":120,"cache_read":1.2,"cache_write":30},
  "gpt-6.2-sol":{"input":12,"output":60,"cache_read":0.6,"cache_write":15},
  "deepseek-v4.1-flash":{"input":12,"output":48,"cache_read":0.24},
  "deepseek_peak":{"input":12,"output":48,"cache_read":0.24}
}' where model='buytoken';
update private.supplier_price_cards set prices=null where model='seedance-2-6';
do $$
declare
  u uuid:=gen_random_uuid();
  owner_key text:='user-'||u;
  task uuid:=gen_random_uuid();
  state jsonb:=jsonb_build_object('id',task,'version',1,'status','running','steps','[]'::jsonb,'spent',0);
  rid uuid;
  fp text:=repeat('b',64);
  token uuid:=gen_random_uuid();
  ticket jsonb;
  result jsonb;
  remaining numeric:=300;
  rev integer:=0;
  t record;
  params jsonb:='{"model":"seedance-2-6","prompt":"fixture","duration":5,"resolution":"720p",
    "size":"adaptive","omni_reference_task_type":"auto","tools":[{"type":"web_search"}],"output_format":"mp4","generate_audio":true,
    "watermark":false,"nsfw_check":false,"return_last_frame":false}';
begin
  insert into auth.users(id,email,email_confirmed_at) values (u,'agent-receipts@example.invalid',now());
  perform public.ensure_signup_bonus(u);
  update public.credit_accounts set balance=remaining where user_id=u;
  for t in select * from (values
    ('chat','gpt-6.3-astra',123,123,'platform','completed'),
    ('ppt','gpt-6.3-astra',123,123,'platform','completed'),
    ('canvasAI','gpt-6.3-astra',121,121,'platform','completed'),
    ('tts','doubao-seed-tts-3.0',500,500,'platform','completed'),
    ('image','nano-banana-pro',10000,10000,'platform','completed'),
    ('image','gpt-image-2.6-flare',15000,15000,'platform','completed'),
    ('music','suno',20000,20000,'platform','completed'),
    ('music','flowmusic',20000,0,'platform','failed'),
    ('video','seedance-2-6',450000,20000,'platform','completed'),
    ('video','seedance-2-6',0,0,'own_key','completed')
  ) as cases(runner,model,bound,paid,source,outcome)
  loop
    rid:=gen_random_uuid();
    ticket:=jsonb_build_object('rid',rid,'source',t.source,'runner',t.runner,'model',t.model,'limit',t.bound);
    result:=public.agent_checkpoint_v1(u,'save',task,rev,state,ticket);
    rev:=rev+1;
    assert (result#>>'{task,revision}')::int=rev,result::text;
    assert public.agent_checkpoint_v1(u,'bill',task,null,null,ticket)->>'receipt' is null;
    if t.runner='chat' then
      result:=public.begin_persistent_ai_chat_request(u,rid,t.model,'chat',fp,100,4096,t.bound/10000.0);
      assert result->>'leader'='true' and (result#>>'{meter,held}')::numeric=.0123,result::text;
      perform public.finish_ai_chat_request(u,rid,'{"reply":"partial"}',
        '{"status":"confirmed","input_tokens":100,"output_tokens":3000,"total_tokens":3100}',null);
      perform public.finish_ai_chat_request(u,rid,null,null,'AI_CHAT_STOPPED');
    elsif t.runner='ppt' then
      result:=public.begin_ppt_request(u,rid,t.model,'chat',fp,1500,1000);
      assert (result#>>'{meter,run_budget}')::numeric=.0123 and (result#>>'{meter,held}')::numeric=.0123,result::text;
      perform public.extend_text_budget('ppt',u,rid,12);
      perform public.finish_ppt_request(u,rid,'{"reply":"sample"}',
        '{"status":"confirmed","input_tokens":1000,"output_tokens":250,"total_tokens":1250}',null);
      perform public.finish_ppt_request(u,rid,null,null,'PPT_RESULT_EXPIRED');
    elsif t.runner='canvasAI' then
      result:=public.begin_canvas_text_request(u,rid,t.model,'prompt',fp,2000,1000);
      assert (result#>>'{meter,run_budget}')::numeric=.0121 and (result#>>'{meter,held}')::numeric=.0121,result::text;
      perform public.extend_text_budget('canvas',u,rid,12);
      perform public.finish_canvas_text_request(u,rid,'{"prompt":"例句"}',
        '{"status":"confirmed","input_tokens":1000,"output_tokens":250,"total_tokens":1250}',null,'gpt-6.2-sol',
        '[{"model":"gpt-6.3-astra","outcome":"timeout"},{"model":"gpt-6.2-sol","outcome":"succeeded"}]');
      result:=public.read_canvas_text_request(u,rid);
      assert result#>>'{request,model}'='gpt-6.2-sol',result::text;
    elsif t.runner='tts' then
      perform public.begin_seed_tts_job(owner_key,u,rid,fp,1,.05);
      perform public.finish_seed_tts_job(owner_key,rid,true);
      perform public.finish_seed_tts_job(owner_key,rid,false,'SEED_TTS_FAILED');
    elsif t.model='nano-banana-pro' then
      perform public.begin_apimart_image_job(owner_key,u,rid,t.source,t.model,1,fp,'sample');
      perform public.apply_apimart_image_job(owner_key,rid,'submitted','agent_apimart_'||rid);
      perform public.apply_apimart_image_job(owner_key,rid,'claim',null,'[]',token);
      perform public.apply_apimart_image_job(owner_key,rid,'completed',null,'["fixture.png"]',token);
      perform public.apply_apimart_image_job(owner_key,rid,'completed',null,'["fixture.png"]',token);
    elsif t.runner='image' then
      perform public.begin_buytoken_gpt26_image_job(owner_key,u,rid,t.source,t.model,1,fp,'sample',2,'1K');
      perform public.apply_buytoken_gpt26_image_job(owner_key,rid,'sending');
      perform public.apply_buytoken_gpt26_image_job(owner_key,rid,'received','["https://example.invalid/result"]');
      perform public.apply_buytoken_gpt26_image_job(owner_key,rid,'claim',p_token:=token);
      perform public.apply_buytoken_gpt26_image_job(owner_key,rid,'completed',p_images:='["image.png"]',p_token:=token);
      perform public.apply_buytoken_gpt26_image_job(owner_key,rid,'failed');
    elsif t.runner='music' then
      perform public.begin_music_job(owner_key,u,rid,t.source,t.model,case when t.model='suno' then 'v6' else 'lyria-3.5' end,fp);
      perform public.apply_music_job(owner_key,rid,'submission_unknown');
      assert public.agent_checkpoint_v1(u,'bill',task,null,null,ticket)->>'receipt' is null;
      perform public.apply_music_job(owner_key,rid,t.outcome,null,2);
      perform public.apply_music_job(owner_key,rid,'failed');
    else
      if t.source='own_key' then owner_key:=owner_key||'-'||repeat('e',64); end if;
      perform public.begin_seedance26_job(owner_key,u,rid,t.source,'generate',fp,params,'[]');
      perform public.apply_seedance26_job(owner_key,rid,'submitted','agent_video_'||rid);
      perform public.apply_seedance26_job(owner_key,rid,'completed',p_cost_usd=>.08,p_tokens=>234);
      perform public.apply_seedance26_job(owner_key,rid,'completed',p_cost_usd=>1);
    end if;
    result:=public.agent_checkpoint_v1(u,'bill',task,null,null,ticket);
    assert result#>>'{receipt,status}'=t.outcome and (result#>>'{receipt,units}')::int=t.paid,t.model||': '||result::text;
    assert public.agent_checkpoint_v1(u,'bill',task,null,null,ticket)=result;
    remaining:=remaining-t.paid/10000.0;
    assert (select balance=remaining from public.credit_accounts where user_id=u),t.model;
  end loop;
end; $$;
rollback;
