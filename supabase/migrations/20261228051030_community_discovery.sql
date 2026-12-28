-- Keep historical undated reactions out of time-bounded rankings.
alter table private.community_reactions add column interacted_at timestamptz;
alter table private.community_reactions alter column interacted_at set default now();
create index community_reactions_period on private.community_reactions(interacted_at,post_id);
create table private.community_follows (
  follower uuid not null, creator uuid not null, name text not null, created_at timestamptz not null default now(),
  primary key(follower,creator),check(follower<>creator)
);
create index community_followed on private.community_follows(creator,created_at desc);
create table private.community_groups (
  id uuid primary key default gen_random_uuid(),owner uuid not null,kind text not null check(kind in ('theme','collection')),
  title text not null check(length(title) between 1 and 60), deadline timestamptz,created_at timestamptz not null default now(),
  check((kind='theme')=(deadline is not null))
);
create index community_creator_groups on private.community_groups(owner,kind);
create table private.community_group_posts (
  group_id uuid not null references private.community_groups(id) on delete cascade,
  post_id uuid not null references private.community_posts(id),primary key(group_id,post_id)
);
create table private.community_featured (
  post_id uuid primary key references private.community_posts(id),created_at timestamptz not null default now()
);
create table private.community_private (
  id uuid primary key,owner uuid not null,document jsonb not null,created_at timestamptz not null default now()
);
create index community_archive on private.community_private(owner,created_at desc);
alter table private.community_follows enable row level security;
alter table private.community_groups enable row level security;
alter table private.community_group_posts enable row level security;
alter table private.community_featured enable row level security;
alter table private.community_private enable row level security;
revoke all on private.community_follows,private.community_groups,private.community_group_posts,
  private.community_featured,private.community_private from public,anon,authenticated;
grant select,insert,update,delete on private.community_follows,private.community_groups,private.community_group_posts,
  private.community_featured,private.community_private to service_role;

-- Only the authenticated backend can supply p_actor, p_name and p_admin.
create function public.pf_community_curate(p_actor uuid,p_name text,p_admin boolean,p_opts jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare
  op text:=p_opts->>'action';
  post uuid:=(p_opts->>'post')::uuid;
  group_key uuid:=(p_opts->>'group')::uuid;
  active boolean:=(p_opts->>'active')::boolean;
  deadline_at timestamptz:=(p_opts->>'deadline')::timestamptz;
  album private.community_groups;
  item private.community_posts;
  manager boolean;
begin
  if p_actor is null or (op in ('theme','feature') and p_admin is not true) then
    raise exception using errcode='PFC06',message='permission required';
  end if;
  if op in ('theme','collection') then
    if op='theme' and not (deadline_at>now() and deadline_at<=now()+interval '730 days') then
      raise exception using errcode='PFC07',message='invalid deadline';
    end if;
    insert into private.community_groups(owner,kind,title,deadline) values(p_actor,op,p_opts->>'title',deadline_at)
      returning id into group_key;
    return jsonb_build_object('id',group_key);
  end if;
  if op in ('membership','private','feature','follow') then
    perform private.community_require_visible_post(post);
    select * into strict item from private.community_posts where id=post;
  end if;
  if op in ('membership','ungroup') then
    select * into album from private.community_groups where id=group_key for update;
    if not found then raise exception using errcode='PFC01',message='group unavailable';end if;
    manager:=album.kind='theme' and p_admin is true;
    if op='ungroup' then
      if not manager and (album.kind<>'collection' or album.owner<>p_actor) then
        raise exception using errcode='PFC06',message='group owner required';
      end if;
      delete from private.community_groups where id=group_key;
    else
      if not manager and (item.owner<>p_actor or (album.kind='collection' and album.owner<>p_actor)) then
        raise exception using errcode='PFC06',message='post owner required';
      end if;
      if active then
        if album.deadline<=now() then raise exception using errcode='PFC07',message='theme closed';end if;
        insert into private.community_group_posts values(group_key,post) on conflict do nothing;
      else
        delete from private.community_group_posts where group_id=group_key and post_id=post;
      end if;
    end if;
  elsif op='follow' then
    if item.owner=p_actor then raise exception using errcode='PFC08',message='self follow';end if;
    if active then
      insert into private.community_follows(follower,creator,name) values(p_actor,item.owner,p_name) on conflict do nothing;
    else
      delete from private.community_follows where follower=p_actor and creator=item.owner;
    end if;
  elsif op='feature' then
    if active then insert into private.community_featured(post_id) values(post) on conflict do nothing;
    else delete from private.community_featured where post_id=post;end if;
  elsif op='private' then
    if item.owner<>p_actor then raise exception using errcode='PFC01',message='post unavailable';end if;
    insert into private.community_private(id,owner,document) values(post,p_actor,
      (private.community_present(item,p_actor,false)-'media_url')||jsonb_build_object('private',true));
    return jsonb_build_object('url',public.pf_community_withdraw(post,p_actor));
  else raise exception using errcode='PFC06',message='unknown operation';
  end if;
  return '{"ok":true}'::jsonb;
end $$;

create function public.pf_community_discover(p_viewer uuid,p_opts jsonb,p_kind text,p_query text,p_offset int,p_limit int)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  feed text:=p_opts->>'feed';
  anchor uuid:=(p_opts->>'post')::uuid;
  group_key uuid:=(p_opts->>'group')::uuid;
  since_time timestamptz:=now()-case when p_opts->>'days'='30' then interval '30 days' else interval '7 days' end;
  item private.community_posts;
  creator_key uuid:=p_viewer;
  response jsonb:='{"posts":[],"has_more":false}';
  rows_json jsonb;
  take int:=least(greatest(p_limit,1),50);
begin
  if feed in ('notices','following','private') and p_viewer is null then
    raise exception using errcode='PFC06',message='permission required';
  end if;
  if feed='notices' then
    with visible as (select p.* from private.community_posts p where p.status='published' and p.owner=p_viewer
        and not exists(select from private.community_hidden h where h.kind='post' and h.target_id=p.id)),
    activity as (
      select 'follow' as event,name as actor,null::uuid as post,null::text as title,created_at as at from private.community_follows where creator=p_viewer
      union all
      select 'like','一位创作者',p.id,p.title,r.interacted_at from visible p join private.community_reactions r
        on r.post_id=p.id and r.owner<>p.owner and r.reaction='like' and r.interacted_at is not null
      union all
      select 'comment',(array_agg(c.author_name order by c.created_at desc))[1],p.id,p.title,max(c.created_at)
        from visible p join private.community_comments c on c.post_id=p.id and c.owner<>p.owner
        where not exists(select from private.community_hidden h where h.kind='comment' and h.target_id=c.id)
        group by p.id,c.owner,p.title)
    select coalesce(jsonb_agg(to_jsonb(a) order by a.at desc),'[]') into rows_json from
      (select * from activity order by at desc limit 60)a;
    return response||jsonb_build_object('notices',rows_json);
  end if;
  if feed='private' then
    select coalesce(jsonb_agg(x.document order by x.created_at desc),'[]') into rows_json from
      (select document,created_at from private.community_private where owner=p_viewer order by created_at desc
        limit take+1 offset greatest(p_offset,0))x;
    return jsonb_build_object('posts',rows_json-take,'has_more',jsonb_array_length(rows_json)>take);
  end if;
  if feed in ('groups','author') then
    if anchor is not null or feed='author' then
      select p.* into item from private.community_posts p where p.status='published' and p.id=anchor and not exists
        (select from private.community_hidden h where h.kind='post' and h.target_id=p.id);
      if not found then raise exception using errcode='PFC01',message='post unavailable';end if;
      creator_key:=item.owner;
      response:=response||jsonb_build_object('profile',jsonb_build_object('name',item.author_name,
        'mine',coalesce(creator_key=p_viewer,false),
        'followers',(select count(*) from private.community_follows where creator=creator_key),
        'following',exists(select from private.community_follows where creator=creator_key and follower=p_viewer),
        'featured',exists(select from private.community_featured where post_id=anchor)));
    end if;
    select coalesce(jsonb_agg(to_jsonb(g)-'created_at' order by g.created_at desc),'[]') into rows_json from (
      select a.id,a.title,a.kind,a.deadline,a.created_at,coalesce(a.owner=p_viewer,false) as mine,
        exists(select from private.community_group_posts i where i.group_id=a.id and i.post_id=anchor) as joined,
        (select count(*) from private.community_group_posts i join private.community_posts p on p.id=i.post_id
          where i.group_id=a.id and p.status='published' and not exists
            (select from private.community_hidden h where h.kind='post' and h.target_id=p.id)) as total
        from private.community_groups a where a.kind='theme' or a.owner=creator_key order by a.created_at desc limit 120
    )g where g.mine or g.total>0 or g.kind='theme';
    response:=response||jsonb_build_object('groups',rows_json);
    if feed='groups' then return response;end if;
  end if;
  with scores as (
    select p as work,f.created_at as picked,
      case when feed='rank' then
        (select count(*) from private.community_reactions r where r.post_id=p.id and r.owner<>p.owner and r.interacted_at>=since_time)
        +(select count(distinct c.owner) from private.community_comments c where c.post_id=p.id and c.owner<>p.owner
            and c.created_at>=since_time and not exists(select from private.community_hidden h where h.kind='comment' and h.target_id=c.id))
      else 0 end as score
    from private.community_posts p left join private.community_featured f on f.post_id=p.id
    where p.status='published' and not exists(select from private.community_hidden h where h.kind='post' and h.target_id=p.id)
      and (p_kind is null or p.kind=p_kind)
      and (p_query='' or strpos(lower(p.title||' '||p.description||' '||p.author_name),lower(p_query))>0)
      and (feed='rank' or feed='featured' and f.post_id is not null
        or feed='following' and exists(select from private.community_follows where follower=p_viewer and creator=p.owner)
        or feed='author' and p.owner=creator_key
        or feed='group' and exists(select from private.community_group_posts where post_id=p.id and group_id=group_key))
  ), ranked as (
    select work,score,case when feed='rank' then dense_rank() over(order by score desc) end as place,
      case when feed='featured' then picked end as chosen from scores where feed<>'rank' or score>0
    order by score desc,chosen desc,(work).created_at desc,(work).id desc limit take+1 offset greatest(p_offset,0))
  select coalesce(jsonb_agg(private.community_present(work,p_viewer,true)||
          case when feed='rank' then jsonb_build_object('score',score,'rank',place) else '{}'::jsonb end
          order by score desc,chosen desc,(work).created_at desc,(work).id desc),'[]') into rows_json from ranked;
  return response||jsonb_build_object('posts',rows_json-take,'has_more',jsonb_array_length(rows_json)>take);
end $$;
revoke all on function public.pf_community_curate(uuid,text,boolean,jsonb),
 public.pf_community_discover(uuid,jsonb,text,text,integer,integer) from public,anon,authenticated;
grant execute on function public.pf_community_curate(uuid,text,boolean,jsonb),
 public.pf_community_discover(uuid,jsonb,text,text,integer,integer) to service_role;
