-- Labels are post metadata, not part of the original asset, prompt or remix.
-- Keep installed visibility rules, function signatures and grants intact.
-- Unmarked historical posts need no backfill.
set local lock_timeout='5s';
do $migration$
declare
  change record;
  definition text;
begin
  for change in select * from (values
    ('public.pf_community_list(uuid,text,text,text,text,integer,integer)'::regprocedure,
      $marker$and (p_kind is null or kind=p_kind)$marker$,
      $insert$and (p_sort is distinct from 'adult' or item.document @> '{"adult":true}'::jsonb)
        $insert$),
    ('private.community_present(private.community_posts,uuid,boolean)'::regprocedure,
      $marker$'author_name',item.author_name$marker$,
      $insert$'adult',coalesce(item.document->'adult'='true'::jsonb,false),
            'adult_locked',coalesce(item.document->'adult_locked'='true'::jsonb,false),
            $insert$),
    ('public.pf_community_moderation_list(integer,integer)'::regprocedure,
      $marker$p.id as post_id,$marker$,
      $insert$coalesce(p.document->'adult'='true'::jsonb,false) as adult,
               coalesce(p.document->'adult_locked'='true'::jsonb,false) as adult_locked,
               $insert$),
    ('public.pf_community_curate(uuid,text,boolean,jsonb)'::regprocedure,
      $marker$if op in ('theme','collection') then$marker$,
      $insert$if op='adult' then
    -- The service supplies the actor and verified administrator status.
    -- Lock before checking ownership and any existing moderation decision.
    perform private.community_require_visible_post(post);
    select * into strict item from private.community_posts where id=post;
    if jsonb_typeof(p_opts->'active') is distinct from 'boolean'
       or (p_admin is not true and (item.owner is distinct from p_actor
           or item.document @> '{"adult_locked":true}'::jsonb)) then
      raise exception using errcode='PFC06',message='post owner or moderator required';
    end if;
    update private.community_posts
      set document=item.document || jsonb_build_object('adult',active,'adult_locked',active and p_admin is true)
      where id=post;
    return jsonb_build_object('ok',true,'adult',active,'adult_locked',active and p_admin is true);
  end if;
  $insert$)
  ) as edits(signature,marker,addition) loop
    definition:=pg_get_functiondef(change.signature);
    if cardinality(string_to_array(definition,change.marker))<>2 or position('adult' in definition)>0 then
      raise exception 'Unexpected installed community definition: %',change.signature;
    end if;
    execute replace(definition,change.marker,change.addition || change.marker);
  end loop;
end;
$migration$;
