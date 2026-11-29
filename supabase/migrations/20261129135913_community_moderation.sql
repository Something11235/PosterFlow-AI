begin;

-- Keep visibility independent of the publication and its owned media. An author
-- can still withdraw a hidden post, and no moderator can restore a withdrawal.
create table private.community_moderation_events (
    seq bigint generated always as identity primary key,
    kind text not null check(kind in ('post','comment')),
    target_id uuid not null,
    post_id uuid not null references private.community_posts(id),
    admin_id uuid not null,
    hidden boolean not null,
    reason text not null check(length(reason)<=300 and (not hidden or length(btrim(reason))>0)),
    moderated_at timestamptz not null default clock_timestamp()
);
create index community_moderation_history on private.community_moderation_events(kind,target_id,seq desc);
create table private.community_hidden (
    kind text not null,
    target_id uuid not null,
    event_seq bigint not null references private.community_moderation_events(seq),
    primary key(kind,target_id)
);
create index community_hidden_recent on private.community_hidden(event_seq desc);
alter table private.community_moderation_events enable row level security;
alter table private.community_hidden enable row level security;
revoke all on private.community_moderation_events, private.community_hidden from public, anon, authenticated, service_role;
grant select, insert on private.community_moderation_events to service_role;
grant select, insert, delete on private.community_hidden to service_role;

create function public.pf_community_moderate(p_kind text,p_target uuid,p_admin uuid,p_hidden boolean,p_reason text)
returns void language plpgsql set search_path='' as $$
declare
    post uuid;
    event_id bigint;
begin
    if p_kind is null or p_kind not in ('post','comment') or p_admin is null or p_hidden is null or p_reason is null
       or length(btrim(p_reason))>300 or (p_hidden and btrim(p_reason)='') then
        raise exception using errcode='PFC05', message='invalid moderation action';
    end if;
    if p_kind='comment' then
        select post_id into post from private.community_comments where id=p_target;
    else
        post := p_target;
    end if;
    perform 1 from private.community_posts where id=post and status='published' for update;
    if not found then raise exception using errcode='PFC01', message='post or comment not found'; end if;
    if p_hidden = exists(select from private.community_hidden where kind=p_kind and target_id=p_target) then return; end if;

    insert into private.community_moderation_events(kind,target_id,post_id,admin_id,hidden,reason)
        values(p_kind,p_target,post,p_admin,p_hidden,btrim(p_reason)) returning seq into event_id;
    if p_hidden then
        insert into private.community_hidden values(p_kind,p_target,event_id);
    else
        delete from private.community_hidden where kind=p_kind and target_id=p_target;
    end if;
    if p_kind='comment' then
        update private.community_posts set comment_count=comment_count + (case when p_hidden then -1 else 1 end) where id=post;
    end if;
end $$;

create function public.pf_community_moderation_list(p_offset integer,p_limit integer)
returns jsonb language sql stable set search_path='' as $$
    select coalesce(jsonb_agg(to_jsonb(item)-'event_seq' order by event_seq desc),'[]'::jsonb)
    from (
        select h.kind,h.target_id as id,p.id as post_id,
               case h.kind when 'post' then p.title else left(c.text,160) end as title,e.reason,e.moderated_at,h.event_seq
        from private.community_hidden h
        join private.community_moderation_events e on e.seq=h.event_seq
        join private.community_posts p on p.id=e.post_id and p.status='published'
        left join private.community_comments c on h.kind='comment' and c.id=h.target_id
        order by h.event_seq desc limit least(greatest(p_limit,1),101) offset greatest(p_offset,0)
    ) item
$$;

create or replace function public.pf_community_list(p_viewer uuid,p_kind text,p_query text,p_scope text,p_sort text,p_offset integer,p_limit integer)
returns jsonb language sql stable set search_path='' as $$
    select coalesce(jsonb_agg(private.community_present(p,p_viewer,true) order by
        case when p_sort='popular' then like_count end desc,case when p_sort='popular' then save_count end desc,
        case when p_sort='popular' then comment_count end desc,created_at desc,id desc),'[]'::jsonb)
    from (select * from private.community_posts item where status='published'
        and not exists(select from private.community_hidden h where h.kind='post' and h.target_id=item.id)
        and (p_kind is null or kind=p_kind)
        and (p_query='' or strpos(lower(title),lower(p_query))>0 or strpos(lower(description),lower(p_query))>0 or strpos(lower(author_name),lower(p_query))>0)
        and (p_scope='all' or (p_scope='mine' and owner=p_viewer) or (p_scope='saved' and exists(
            select 1 from private.community_reactions where post_id=item.id and owner=p_viewer and reaction='save')))
        order by case when p_sort='popular' then like_count end desc,case when p_sort='popular' then save_count end desc,
        case when p_sort='popular' then comment_count end desc,created_at desc,id desc
        limit least(greatest(p_limit,1),51) offset greatest(p_offset,0)) p
$$;

create or replace function public.pf_community_detail(p_post uuid,p_viewer uuid)
returns jsonb language sql stable set search_path='' as $$
    select jsonb_build_object('post',private.community_present(item,p_viewer,false),'comments',(
        select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id desc),'[]'::jsonb)
        from (select id,author_name,text,created_at,coalesce(owner=p_viewer,false) as is_mine
              from private.community_comments msg where post_id=p_post
              and not exists(select from private.community_hidden h where h.kind='comment' and h.target_id=msg.id)
              order by created_at desc,id desc limit 100) c))
    from private.community_posts item where id=p_post and status='published'
        and not exists(select from private.community_hidden h where h.kind='post' and h.target_id=p_post)
$$;

-- The second statement reads the moderation state after acquiring the same
-- post lock held by moderators, including when this transaction had to wait.
create function private.community_require_visible_post(p_post uuid)
returns void language plpgsql set search_path='' as $$
begin
    perform 1 from private.community_posts where id=p_post and status='published' for update;
    if not found or exists(select from private.community_hidden where kind='post' and target_id=p_post) then
        raise exception using errcode='PFC01', message='post not found';
    end if;
end $$;

create or replace function public.pf_community_react(p_post uuid,p_owner uuid,p_reaction text,p_active boolean)
returns void language plpgsql set search_path='' as $$
declare delta integer;
begin
    perform private.community_require_visible_post(p_post);
    if p_active then
        insert into private.community_reactions(post_id,owner,reaction) values(p_post,p_owner,p_reaction) on conflict do nothing;
        get diagnostics delta=row_count;
    else
        delete from private.community_reactions where post_id=p_post and owner=p_owner and reaction=p_reaction;
        get diagnostics delta=row_count;
        delta := -delta;
    end if;
    if delta<>0 then update private.community_posts
        set like_count=like_count+case when p_reaction='like' then delta else 0 end,
            save_count=save_count+case when p_reaction='save' then delta else 0 end where id=p_post;
    end if;
end $$;

create or replace function public.pf_community_comment(p_post uuid,p_owner uuid,p_author text,p_text text)
returns void language plpgsql set search_path='' as $$
begin
    perform private.community_require_visible_post(p_post);
    update private.community_posts set comment_count=comment_count+1 where id=p_post;
    insert into private.community_comments(post_id,owner,author_name,text) values(p_post,p_owner,p_author,p_text);
end $$;

revoke all on function public.pf_community_moderate(text,uuid,uuid,boolean,text), public.pf_community_moderation_list(integer,integer),
    private.community_require_visible_post(uuid) from public,anon,authenticated;
grant execute on function public.pf_community_moderate(text,uuid,uuid,boolean,text), public.pf_community_moderation_list(integer,integer),
    private.community_require_visible_post(uuid) to service_role;
commit;
