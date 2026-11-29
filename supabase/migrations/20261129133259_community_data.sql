-- Flask verifies Supabase Auth and authorizes each operation before calling the
-- service-role RPCs below. Only finished publications can appear in the feed.
begin;
create schema if not exists private;
create table private.community_posts (
    id uuid primary key default gen_random_uuid(),
    owner uuid not null, author_name text not null, request_id uuid not null, fingerprint text not null,
    kind text not null check (kind in ('image','music','video','character','worldbook','prompt')),
    title text not null, description text not null, status text not null check (status in ('pending','published','withdrawn')),
    lease_token uuid, lease_until timestamptz, media_url text not null default '', document jsonb not null default '{}',
    like_count integer not null default 0, save_count integer not null default 0, comment_count integer not null default 0,
    created_at timestamptz not null default now(), unique(owner, request_id)
);
create index community_latest on private.community_posts (created_at desc,id desc) where status='published';
create index community_kind_latest on private.community_posts (kind,created_at desc,id desc) where status='published';
create index community_owner_latest on private.community_posts (owner,created_at desc,id desc) where status='published';
create index community_popular on private.community_posts (like_count desc,save_count desc,comment_count desc,created_at desc,id desc) where status='published';
create index community_expiring on private.community_posts (lease_until) where status='pending' and lease_until is not null;
create table private.community_reactions (
    post_id uuid not null references private.community_posts(id), owner uuid not null,
    reaction text not null check (reaction in ('like','save')), primary key(post_id,owner,reaction)
);
create index community_saved_by on private.community_reactions (owner,post_id) where reaction='save';
create table private.community_comments (
    id uuid primary key default gen_random_uuid(), post_id uuid not null references private.community_posts(id),
    owner uuid not null, author_name text not null, text text not null, created_at timestamptz not null default now()
);
create index community_comment_feed on private.community_comments (post_id,created_at desc,id desc);
create table private.community_copy_assets (
    claim text primary key, post_id uuid not null references private.community_posts(id),
    media_url text not null, revision uuid not null, next_try timestamptz not null default now()
);
create index community_assets_post on private.community_copy_assets(post_id);
create index community_assets_retry on private.community_copy_assets(next_try);
alter table private.community_posts enable row level security;
alter table private.community_reactions enable row level security;
alter table private.community_comments enable row level security;
alter table private.community_copy_assets enable row level security;
revoke all on private.community_posts, private.community_reactions, private.community_comments, private.community_copy_assets from public, anon, authenticated;
grant usage on schema private to service_role;
grant select, insert, update, delete on private.community_posts, private.community_reactions, private.community_comments, private.community_copy_assets to service_role;

create function public.pf_community_reserve(p_owner uuid,p_author text,p_request uuid,p_fingerprint text,
                                           p_kind text,p_title text,p_description text)
returns jsonb language plpgsql set search_path='' as $$
declare
    item private.community_posts;
    claim uuid := gen_random_uuid();
begin
    insert into private.community_posts(owner,author_name,request_id,fingerprint,kind,title,description,status,lease_token,lease_until)
    values(p_owner,p_author,p_request,p_fingerprint,p_kind,p_title,p_description,'pending',claim,now()+interval '10 minutes')
    on conflict(owner,request_id) do nothing returning * into item;
    if not found then
        select * into strict item from private.community_posts where owner=p_owner and request_id=p_request for update;
        if item.fingerprint <> p_fingerprint then raise exception using errcode='PFC02', message='request conflict'; end if;
        if item.status='published' then return jsonb_build_object('id',item.id,'claim',null); end if;
        if item.status='withdrawn' then raise exception using errcode='PFC03', message='post withdrawn'; end if;
        if item.lease_until > now() then raise exception using errcode='PFC04', message='publication pending'; end if;
        update private.community_posts set lease_token=claim,lease_until=now()+interval '10 minutes' where id=item.id;
    end if;
    return jsonb_build_object('id',item.id,'claim',claim);
end $$;

create function public.pf_community_stage(p_post uuid,p_claim uuid,p_url text)
returns void language plpgsql set search_path='' as $$
begin
    perform 1 from private.community_posts where id=p_post and status='pending' and lease_token=p_claim for update;
    if not found then raise exception using errcode='PFC04', message='publication pending'; end if;
    insert into private.community_copy_assets(claim,post_id,media_url,revision) values(p_claim::text,p_post,p_url,p_claim);
end $$;

create function public.pf_community_finish(p_post uuid,p_claim uuid,p_url text,p_document jsonb)
returns void language plpgsql set search_path='' as $$
begin
    update private.community_posts set status='published',document=p_document,media_url=p_url,
        lease_token=null,lease_until=null,created_at=clock_timestamp()
    where id=p_post and status='pending' and lease_token=p_claim;
    if not found then raise exception using errcode='PFC04', message='publication pending'; end if;
    delete from private.community_copy_assets where claim=p_claim::text and post_id=p_post;
end $$;

create function public.pf_community_release(p_post uuid,p_claim uuid,p_url text)
returns void language plpgsql set search_path='' as $$
declare item private.community_posts;
begin
    select * into strict item from private.community_posts where id=p_post for update;
    if item.lease_token=p_claim then
        update private.community_posts set lease_token=null,lease_until=null where id=p_post;
    end if;
    if p_url<>'' and not (item.status='published' and item.media_url=p_url) then
        insert into private.community_copy_assets(claim,post_id,media_url,revision) values(p_claim::text,p_post,p_url,gen_random_uuid())
        on conflict(claim) do update set revision=excluded.revision,next_try=now();
    end if;
end $$;

create function public.pf_community_abandoned(p_post uuid)
returns jsonb language plpgsql set search_path='' as $$
declare result jsonb;
begin
    update private.community_posts set lease_token=null,lease_until=null where id in
        (select id from private.community_posts where lease_until<=now() and status='pending' order by lease_until limit 32 for update skip locked);
    with due as (
        select a.claim from private.community_copy_assets a join private.community_posts p on a.post_id=p.id
        where (p_post is null or p.id=p_post) and p.lease_token::text is distinct from a.claim
        and not (p.status='published' and p.media_url=a.media_url) and a.next_try<=now()
        order by a.next_try,a.claim limit 8 for update of a skip locked
    ), taken as (
        update private.community_copy_assets a set next_try=now()+interval '1 minute'
        from due where a.claim=due.claim returning a.post_id,a.claim,a.media_url,a.revision
    ) select coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) into result from taken t;
    return result;
end $$;

create function public.pf_community_cleaned(p_claim text,p_revision uuid)
returns void language plpgsql set search_path='' as $$
begin
    update private.community_posts p set media_url='' from private.community_copy_assets a
    where a.claim=p_claim and a.revision=p_revision and p.id=a.post_id and p.status='withdrawn' and p.media_url=a.media_url;
    delete from private.community_copy_assets where claim=p_claim and revision=p_revision;
end $$;

create function public.pf_community_withdraw(p_post uuid,p_owner uuid)
returns text language plpgsql set search_path='' as $$
declare url text;
begin
    update private.community_posts set status='withdrawn',document='{}' where id=p_post and owner=p_owner
        and status in ('published','withdrawn') returning media_url into url;
    if not found then raise exception using errcode='PFC01', message='post not found'; end if;
    if url<>'' then insert into private.community_copy_assets(claim,post_id,media_url,revision)
        values('withdraw:'||p_post::text,p_post,url,p_post) on conflict(claim) do nothing;
    end if;
    return url;
end $$;

create function private.community_present(item private.community_posts,p_viewer uuid,p_summary boolean)
returns jsonb language sql stable set search_path='' as $$
    select (case when p_summary then jsonb_build_object('prompt',left(item.document->>'prompt',240),
                   'model',item.document->>'model') else item.document end)
        || jsonb_build_object('id',item.id,'kind',item.kind,'title',item.title,'description',item.description,
            'author_name',item.author_name,'media_url',item.media_url,'created_at',item.created_at,
            'like_count',item.like_count,'save_count',item.save_count,'comment_count',item.comment_count,
            'is_mine',coalesce(item.owner=p_viewer,false),
            'liked',exists(select 1 from private.community_reactions where post_id=item.id and owner=p_viewer and reaction='like'),
            'saved',exists(select 1 from private.community_reactions where post_id=item.id and owner=p_viewer and reaction='save'))
$$;

create function public.pf_community_list(p_viewer uuid,p_kind text,p_query text,p_scope text,p_sort text,p_offset integer,p_limit integer)
returns jsonb language sql stable set search_path='' as $$
    select coalesce(jsonb_agg(private.community_present(p,p_viewer,true) order by
        case when p_sort='popular' then like_count end desc,case when p_sort='popular' then save_count end desc,
        case when p_sort='popular' then comment_count end desc,created_at desc,id desc),'[]'::jsonb)
    from (select * from private.community_posts item where status='published'
        and (p_kind is null or kind=p_kind)
        and (p_query='' or strpos(lower(title),lower(p_query))>0 or strpos(lower(description),lower(p_query))>0 or strpos(lower(author_name),lower(p_query))>0)
        and (p_scope='all' or (p_scope='mine' and owner=p_viewer) or (p_scope='saved' and exists(
            select 1 from private.community_reactions where post_id=item.id and owner=p_viewer and reaction='save')))
        order by case when p_sort='popular' then like_count end desc,case when p_sort='popular' then save_count end desc,
        case when p_sort='popular' then comment_count end desc,created_at desc,id desc
        limit least(greatest(p_limit,1),51) offset greatest(p_offset,0)) p
$$;

create function public.pf_community_detail(p_post uuid,p_viewer uuid)
returns jsonb language sql stable set search_path='' as $$
    select jsonb_build_object('post',private.community_present(item,p_viewer,false),'comments',(
        select coalesce(jsonb_agg(to_jsonb(c) order by c.created_at desc,c.id desc),'[]'::jsonb)
        from (select id,author_name,text,created_at,coalesce(owner=p_viewer,false) as is_mine
              from private.community_comments where post_id=p_post order by created_at desc,id desc limit 100) c))
    from private.community_posts item where id=p_post and status='published'
$$;

create function public.pf_community_react(p_post uuid,p_owner uuid,p_reaction text,p_active boolean)
returns void language plpgsql set search_path='' as $$
declare delta integer;
begin
    perform 1 from private.community_posts where id=p_post and status='published' for update;
    if not found then raise exception using errcode='PFC01', message='post not found'; end if;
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

create function public.pf_community_comment(p_post uuid,p_owner uuid,p_author text,p_text text)
returns void language plpgsql set search_path='' as $$
begin
    update private.community_posts set comment_count=comment_count+1 where id=p_post and status='published';
    if not found then raise exception using errcode='PFC01', message='post not found'; end if;
    insert into private.community_comments(post_id,owner,author_name,text) values(p_post,p_owner,p_author,p_text);
end $$;

-- Revoke default Supabase API-role privileges within the creation transaction.
revoke all on function private.community_present(private.community_posts,uuid,boolean) from public, anon, authenticated;
grant execute on function private.community_present(private.community_posts,uuid,boolean) to service_role;
do $$
declare func regprocedure;
begin
    for func in select oid::regprocedure from pg_catalog.pg_proc
        where pronamespace='public'::regnamespace and starts_with(proname,'pf_community_')
    loop
        execute format('revoke all on function %s from public, anon, authenticated',func);
        execute format('grant execute on function %s to service_role',func);
    end loop;
end $$;
commit;
