"""Community discovery. Keep public post IDs as profile locators, never expose account IDs."""
import json
import uuid
from datetime import datetime, timedelta, timezone

SCHEMA="""
create table if not exists community_follows(
    follower text not null, creator text not null, name text not null, created_at text not null,
    primary key(follower,creator), check(follower<>creator)
);
create index if not exists community_followed on community_follows(creator,created_at desc);
create table if not exists community_groups(
    id text primary key, owner text not null, kind text not null, title text not null,
    deadline text, created_at text not null
);
create index if not exists community_creator_groups on community_groups(owner,kind);
create table if not exists community_group_posts(
    group_id text not null references community_groups(id) on delete cascade,
    post_id text not null references community_posts(id), primary key(group_id,post_id)
);
create table if not exists community_featured(
    post_id text primary key references community_posts(id), created_at text not null
);
create table if not exists community_private(
    id text primary key,owner text not null,document text not null,created_at text not null
);
create table if not exists community_reaction_times(
    post_id text not null, owner text not null, reaction text not null, created_at text not null,
    primary key(post_id,owner,reaction)
);
create trigger if not exists community_log_reaction after insert on community_reactions
begin
    insert or replace into community_reaction_times values(new.post_id,new.owner,new.reaction,
        strftime('%Y-%m-%dT%H:%M:%f+00:00','now'));
end;
create trigger if not exists community_drop_reaction after delete on community_reactions
begin
    delete from community_reaction_times where post_id=old.post_id and owner=old.owner and reaction=old.reaction;
end;
"""
VISIBLE="""p.status='published' and not exists
(select from_missing.target_id from community_hidden from_missing where from_missing.kind='post' and from_missing.target_id=p.id)"""
COMMENTS="""not exists(select 1 from community_hidden h where h.kind='comment' and h.target_id=c.id)"""


def validate_options(data, identifier, text, invalid, write=False):
    if not write:
        feed=data.get("feed")
        if feed not in ("following","featured","rank","group","groups","author","notices","private"):
            raise invalid("请选择有效的广场栏目。")
        if str(data.get("days","7")) not in ("7","30"):
            raise invalid("请选择近 7 天或 30 天。")
        result={"feed":feed,"days":int(data.get("days",7))}
        if feed=="author" or (feed=="groups" and data.get("post")):
            result["post"]=identifier(data.get("post"))
        if feed=="group":
            result["group"]=identifier(data.get("group"))
        return result
    action=data.get("action")
    if action not in ("collection","theme","ungroup","follow","feature","membership","private","adult"):
        raise invalid("无效的广场操作。")
    result={"action":action}
    if action in ("follow","feature","membership","private","adult"):
        result["post"]=identifier(data.get("post"))
    if action in ("membership","ungroup"):
        result["group"]=identifier(data.get("group"))
    if action in ("follow","feature","membership","adult"):
        if type(data.get("active")) is not bool:raise invalid("请选择操作状态。")
        result["active"]=data["active"]
    if action in ("theme","collection"):
        result["title"]=text(data.get("title"),60,"名称",required=True)
    if action=="theme":
        try:
            deadline=datetime.fromisoformat(str(data.get("deadline","")).replace("Z","+00:00"))
            now=datetime.now(timezone.utc)
            if not deadline.tzinfo or not now<deadline<=now+timedelta(days=730):raise ValueError()
            result["deadline"]=deadline.astimezone(timezone.utc).isoformat()
        except (ValueError,OverflowError):
            raise invalid("请设置今后两年内的有效活动截止时间。") from None
    return result


def curate(store,viewer,action,**options):
    if __package__:
        from .community_store import CommunityError,encoded,missing,timestamp
    else:
        from community_store import CommunityError,encoded,missing,timestamp
    denied=CommunityError("COMMUNITY_FORBIDDEN","没有权限修改这项内容。",403)
    actor,now=viewer['id'],timestamp()
    with store.connect(write=True) as conn:
        post=options.get("post")
        if post:
            row=conn.execute("select p.* from community_posts p where p.id=? and "+VISIBLE,(post,)).fetchone()
            if not row:raise missing()
            creator=row['owner']
        if action in ('theme','feature') and not viewer['can_moderate']:raise denied
        if action in ("theme","collection"):
            key=str(uuid.uuid4())
            conn.execute("insert into community_groups values(?,?,?,?,?,?)",
                         (key,actor,action,options["title"],options.get("deadline"),now))
            return {"id":key}
        if action in ("ungroup","membership"):
            group=options["group"]
            album=conn.execute("select * from community_groups where id=?",(group,)).fetchone()
            if not album:raise missing()
            admin=album["kind"]=="theme" and viewer["can_moderate"]
            if action=="ungroup":
                if not (admin or album["kind"]=="collection" and album["owner"]==actor):raise denied
                conn.execute("delete from community_groups where id=?",(group,))
            else:
                if not admin and (creator!=actor or album["kind"]=="collection" and album["owner"]!=actor):raise denied
                if options["active"]:
                    if album["deadline"] and now>=album["deadline"]:
                        raise CommunityError("THEME_CLOSED","活动已截止。",409)
                    conn.execute("insert or ignore into community_group_posts values(?,?)",(group,post))
                else:
                    conn.execute("delete from community_group_posts where group_id=? and post_id=?",(group,post))
        elif action=="follow":
            if creator==actor:raise CommunityError("SELF_FOLLOW","不能关注自己。")
            if options["active"]:
                conn.execute("insert or ignore into community_follows values(?,?,?,?)",(actor,creator,viewer["name"],now))
            else:
                conn.execute("delete from community_follows where follower=? and creator=?",(actor,creator))
        elif action=="adult":
            # BEGIN IMMEDIATE protects the lock check and the document update.
            document=json.loads(row["document"])
            if not viewer["can_moderate"] and (creator!=actor or document.get("adult_locked")):
                raise denied
            active=options["active"]
            flags={"adult":active,"adult_locked":active and viewer["can_moderate"]}
            document.update(flags)
            conn.execute("update community_posts set document=? where id=?",(encoded(document),post))
            return {"ok":True,**flags}
        elif action=="feature":
            if options["active"]:
                conn.execute("insert or ignore into community_featured values(?,?)",(post,now))
            else:conn.execute("delete from community_featured where post_id=?",(post,))
        elif action=="private":
            if creator!=actor:raise missing()
            doc={k:row[k] for k in ("id","kind","title","description","created_at","author_name")}
            doc.update(json.loads(row["document"]),is_mine=True,private=True)
            conn.execute("insert into community_private values(?,?,?,?)",(post,actor,json.dumps(doc),now))
            # Same cleanup mechanism as a withdrawal. Direct file URLs do not
            # belong in the private archive. Raw media stays in My Works.
            return {"url":store.withdraw_in_transaction(conn,post,actor)}
        return {"ok":True}


def discover(store,viewer,opts,kind,query,offset,limit):
    if __package__:
        from .community_store import POST_VIEW,missing
    else:
        from community_store import POST_VIEW,missing
    feed=opts['feed']
    values=dict(viewer=viewer,limit=limit+1,offset=offset,post=opts.get("post"),group=opts.get("group"),query=query,kind=kind,
                since=(datetime.now(timezone.utc)-timedelta(days=opts["days"])).isoformat())
    result={"posts":[],"has_more":False}
    with store.connect() as conn:
        conn.execute("begin")
        where=["(:kind is null or p.kind=:kind)",
               "(:query='' or instr(lower(p.title||' '||p.description||' '||p.author_name),lower(:query))>0)"]
        order="created_at desc,id desc"
        if feed=="notices":
            # Aggregate messages per actor, without revealing private collections or bookmarks.
            sql=f"""with visible as (select p.* from community_posts p where {VISIBLE} and owner=:viewer),
            activity as (
              select 'follow' as event,name as actor,null as post,null as title,created_at as at from community_follows where creator=:viewer
              union all
              select 'like','一位创作者',p.id,p.title,r.created_at from visible p join community_reaction_times r
                on r.post_id=p.id and r.reaction='like' and r.owner<>p.owner
              union all
              select 'comment',c.author_name,p.id,p.title,max(c.created_at) from visible p join community_comments c
                on c.post_id=p.id and c.owner<>p.owner where {COMMENTS} group by p.id,c.owner)
              select * from activity order by at desc limit 60"""
            result["notices"]=[dict(r) for r in conn.execute(sql,values)]
            return result
        if feed=="private":
            rows=conn.execute("""select document from community_private where owner=:viewer
                order by created_at desc limit :limit offset :offset""",values).fetchall()
            return {"posts":[json.loads(row[0]) for row in rows[:limit]],"has_more":len(rows)>limit}
        if feed=="groups" or feed=="author":
            if values["post"]:
                card=conn.execute(f"select p.* from community_posts p where p.id=:post and {VISIBLE}",values).fetchone()
                if not card:raise missing()
                values["creator"]=card["owner"]
                result["profile"]={"name":card["author_name"],"mine":card["owner"]==viewer,
                    "following":bool(conn.execute("select 1 from community_follows where follower=:viewer and creator=:creator",values).fetchone()),
                    "followers":conn.execute("select count(*) from community_follows where creator=:creator",values).fetchone()[0],
                    "featured":bool(conn.execute("select 1 from community_featured where post_id=:post",values).fetchone())}
            else:values["creator"]=viewer
            groups=conn.execute(f"""select g.id,g.title,g.kind,g.deadline,g.owner=:viewer as mine,
              exists(select 1 from community_group_posts i where i.group_id=g.id and i.post_id=:post) as joined,
              (select count(*) from community_group_posts i join community_posts p on i.post_id=p.id where i.group_id=g.id and {VISIBLE}) as total
              from community_groups g where g.kind='theme' or g.owner=:creator order by g.created_at desc limit 120""",values)
            result["groups"]=[dict(g) for g in groups if g["mine"] or g["total"] or g["kind"]=="theme"]
            if feed=="groups":return result
            where.append("p.owner=:creator")
        if feed=="group":
            where.append("exists(select 1 from community_group_posts i where i.group_id=:group and i.post_id=p.id)")
        if feed=="following":
            where.append("exists(select 1 from community_follows f where f.follower=:viewer and f.creator=p.owner)")
        if feed=="featured":
            where.append("exists(select 1 from community_featured f where f.post_id=p.id)")
            order="(select f.created_at from community_featured f where f.post_id=src.id) desc,"+order
        sql=POST_VIEW+" and "+" and ".join(where)
        if feed=="rank":
            # One point per person and action, not per click or comment.
            sql=f"""select * ,dense_rank() over(order by score desc) as place from (
              select x.*,(select count(*) from community_reaction_times r where r.post_id=x.id and r.owner<>x.owner and r.created_at>=:since)
                +(select count(distinct c.owner) from community_comments c where c.post_id=x.id and c.owner<>x.owner and c.created_at>=:since and {COMMENTS}) as score
              from ({sql}) x) where score>0"""
            order="score desc,"+order
        rows=conn.execute(f"select * from ({sql}) src order by {order} limit :limit offset :offset",values).fetchall()
        result["posts"]=[{**store.present(r,viewer,summary=True),**({"score":r["score"],"rank":r["place"]} if feed=="rank" else {})} for r in rows[:limit]]
        result["has_more"]=len(rows)>limit
        return result
