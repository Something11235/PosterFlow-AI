-- Preserve owner, cursor, cutoff and RPC signature. Match the local archive by request ID,
-- never by prompt text. Do not expose media URLs, keys, or arbitrary provider metadata.
create or replace function public.get_prompt_history(p_user_id uuid,p_cutoff timestamptz,p_before timestamptz default null,p_before_id uuid default null,p_limit integer default 51)
returns table(id uuid,prompt text,created_at timestamptz,kind text,parameters jsonb)
language sql security invoker set search_path='' as $$
 select h.id,h.prompt,h.created_at,h.kind,h.parameters from (
   select g.id,g.prompt,g.created_at,'image'::text as kind,jsonb_strip_nulls(jsonb_build_object(
      '_request_id', g.request_id, 'model', g.model, 'count', g.requested_count,
      'size', g.metadata->'size', 'resolution', g.metadata->'resolution',
      'quality', g.metadata->'quality', 'output_format', g.metadata->'output_format',
      'custom_width', g.metadata->'custom_width', 'custom_height', g.metadata->'custom_height'
   )) as parameters
    from public.generation_jobs g where g.user_id=p_user_id and g.prompt<>''
     and g.created_at>greatest(p_cutoff,statement_timestamp()-interval '7 days')
   union all
   select m.id,m.history_prompt,m.history_created_at,'music'::text,coalesce(m.history_parameters,'{}'::jsonb) || jsonb_build_object('_request_id',m.request_id)
    from public.music_jobs m where m.user_id=p_user_id and m.history_prompt<>''
     and m.history_created_at>greatest(p_cutoff,statement_timestamp()-interval '7 days')
   union all
   select v.id,coalesce(nullif(v.history_prompt,''),'参考素材创作'),v.history_created_at,'video'::text,coalesce(v.history_parameters,'{}'::jsonb) || jsonb_build_object('_request_id',v.request_id)
    from public.video_jobs v where v.user_id=p_user_id and v.history_created_at>greatest(p_cutoff,statement_timestamp()-interval '7 days')
 ) h
 where p_before is null or (h.created_at,h.id)<(p_before,p_before_id)
 order by h.created_at desc,h.id desc limit least(greatest(p_limit,1),51);
$$;
