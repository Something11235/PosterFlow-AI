"""Local persistent community data. Media transfer happens outside SQLite transactions."""
import hashlib
import json
import secrets
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path


class CommunityError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


def missing():
    return CommunityError('POST_NOT_FOUND', '作品不存在或已撤回。', 404)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False, separators=(',', ':'))


def timestamp():
    return datetime.now(timezone.utc).isoformat()


if __package__:
    from . import community_discovery as discovery
else:
    import community_discovery as discovery

SCHEMA = """
CREATE TABLE IF NOT EXISTS community_posts (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL, author_name TEXT NOT NULL,
    request_id TEXT NOT NULL, fingerprint TEXT NOT NULL,
    kind TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
    status TEXT NOT NULL, lease_token TEXT, lease_until REAL,
    media_url TEXT NOT NULL DEFAULT '', document TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL, UNIQUE(owner,request_id)
);
CREATE INDEX IF NOT EXISTS community_post_feed ON community_posts(status,kind,created_at DESC);
CREATE TABLE IF NOT EXISTS community_copy_assets (
    claim TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES community_posts(id),
    media_url TEXT NOT NULL, revision TEXT NOT NULL, next_try REAL NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS community_reactions (
    post_id TEXT NOT NULL REFERENCES community_posts(id), owner TEXT NOT NULL,
    reaction TEXT NOT NULL CHECK(reaction IN ('like','save')), PRIMARY KEY(post_id,reaction,owner)
);
CREATE TABLE IF NOT EXISTS community_comments (
    id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES community_posts(id), owner TEXT NOT NULL,
    author_name TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS community_comment_feed ON community_comments(post_id,created_at DESC);
CREATE TABLE IF NOT EXISTS community_moderation_events (
    seq INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('post','comment')), target_id TEXT NOT NULL,
    post_id TEXT NOT NULL REFERENCES community_posts(id), admin_id TEXT NOT NULL, hidden INTEGER NOT NULL,
    reason TEXT NOT NULL, moderated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS community_hidden (
    kind TEXT NOT NULL, target_id TEXT NOT NULL, event_seq INTEGER NOT NULL REFERENCES community_moderation_events(seq),
    PRIMARY KEY(kind,target_id)
);
CREATE INDEX IF NOT EXISTS community_hidden_recent ON community_hidden(event_seq DESC);
CREATE TABLE IF NOT EXISTS community_local_sessions(token_hash TEXT PRIMARY KEY, account TEXT NOT NULL, expires REAL NOT NULL);
"""

POST_VIEW = """
    SELECT p.*,
        (SELECT count(*) FROM community_reactions r WHERE r.post_id=p.id AND r.reaction='like') AS like_count,
        (SELECT count(*) FROM community_reactions r WHERE r.post_id=p.id AND r.reaction='save') AS save_count,
        (SELECT count(*) FROM community_comments c WHERE c.post_id=p.id AND NOT EXISTS
            (SELECT 1 FROM community_hidden h WHERE h.kind='comment' AND h.target_id=c.id)) AS comment_count,
        EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.reaction='like' AND r.owner=:viewer) AS liked,
        EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.reaction='save' AND r.owner=:viewer) AS saved
    FROM community_posts p WHERE p.status='published' AND NOT EXISTS
        (SELECT 1 FROM community_hidden h WHERE h.kind='post' AND h.target_id=p.id)
"""


class CommunityStore:
    def __init__(self, path):
        self.path = Path(path)
        self.initialized = False
        self.lock = threading.Lock()

    @contextmanager
    def connect(self, *, write=False):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path, timeout=8)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute('PRAGMA foreign_keys=ON')
            if not self.initialized:
                with self.lock:
                    if not self.initialized:
                        conn.executescript(SCHEMA+discovery.SCHEMA)
                        self.initialized = True
            if write:
                conn.execute('BEGIN IMMEDIATE')
            yield conn
            conn.commit()
        finally:
            conn.close()

    def local_session(self, token):
        if not token or len(token) > 128:
            return None
        with self.connect() as conn:
            row = conn.execute('SELECT account FROM community_local_sessions WHERE token_hash=? AND expires>?',
                               (hashlib.sha256(token.encode()).hexdigest(), time.time())).fetchone()
        return row['account'] if row else None

    def change_session(self, previous, account=None):
        token = secrets.token_urlsafe(32)
        with self.connect(write=True) as conn:
            conn.execute('DELETE FROM community_local_sessions WHERE token_hash=? OR expires<=?',
                         (hashlib.sha256(previous.encode()).hexdigest(), time.time()))
            if account:
                conn.execute('INSERT INTO community_local_sessions VALUES(?,?,?)',
                             (hashlib.sha256(token.encode()).hexdigest(), account, time.time() + 86400))
        return token

    def reserve(self, viewer, item):
        digest = hashlib.sha256(encoded(item).encode()).hexdigest()
        claim = str(uuid.uuid4())
        with self.connect(write=True) as conn:
            row = conn.execute('SELECT * FROM community_posts WHERE owner=? AND request_id=?',
                               (viewer['id'], item['request_id'])).fetchone()
            if row:
                if row['fingerprint'] != digest:
                    raise CommunityError('REQUEST_CONFLICT', '此发布编号已经用于另一份作品。', 409)
                if row['status'] == 'published':
                    return row['id'], None
                if row['status'] == 'withdrawn':
                    raise CommunityError('POST_WITHDRAWN', '原作品已撤回，请重新发起发布。', 410)
                if (row['lease_until'] or 0) > time.time():
                    raise CommunityError('PUBLISH_PENDING', '作品正在发布，请稍后使用同一编号重试。', 409)
                post_id = row['id']
                conn.execute('UPDATE community_posts SET lease_token=?,lease_until=? WHERE id=?',
                             (claim, time.time() + 600, post_id))
            else:
                post_id = str(uuid.uuid4())
                conn.execute("""INSERT INTO community_posts
                    (id,owner,author_name,request_id,fingerprint,kind,title,description,status,lease_token,lease_until,created_at)
                    VALUES(?,?,?,?,?,?,?,?,'pending',?,?,?)""",
                    (post_id, viewer['id'], viewer['name'], item['request_id'], digest, item['kind'],
                     item['title'], item['description'], claim, time.time() + 600, timestamp()))
        return post_id, claim

    def finish(self, post_id, claim, media_url, document):
        with self.connect(write=True) as conn:
            updated = conn.execute("""UPDATE community_posts SET status='published',document=?,media_url=?,
                lease_token=NULL,lease_until=NULL,created_at=? WHERE id=? AND status='pending' AND lease_token=?""",
                (encoded(document), media_url, timestamp(), post_id, claim))
            if not updated.rowcount:
                raise CommunityError('PUBLISH_PENDING', '原发布请求正在恢复，请稍后刷新。', 409)
            conn.execute('DELETE FROM community_copy_assets WHERE post_id=? AND claim=?', (post_id, claim))

    def stage_asset(self, post_id, claim, url):
        with self.connect(write=True) as conn:
            row = conn.execute("SELECT 1 FROM community_posts WHERE id=? AND status='pending' AND lease_token=?",
                               (post_id, claim)).fetchone()
            if not row:
                raise CommunityError('PUBLISH_PENDING', '发布请求已被接替，请稍后刷新。', 409)
            conn.execute('INSERT INTO community_copy_assets(claim,post_id,media_url,revision) VALUES(?,?,?,?)',
                         (claim, post_id, url, claim))

    def release(self, post_id, claim, url=''):
        with self.connect(write=True) as conn:
            conn.execute("UPDATE community_posts SET lease_token=NULL,lease_until=NULL WHERE id=? AND lease_token=?",
                         (post_id, claim))
            # A stalled writer may finish after a previous cleanup. Register its
            # unique URL again without ever scheduling the committed public URL.
            if url:
                conn.execute("""INSERT OR REPLACE INTO community_copy_assets(claim,post_id,media_url,revision)
                    SELECT ?,id,?,? FROM community_posts
                    WHERE id=? AND NOT (status='published' AND media_url=?)""",
                    (claim, url, str(uuid.uuid4()), post_id, url))

    def abandoned_assets(self, post_id=None):
        with self.connect(write=True) as conn:
            # Revoke expired claims before selecting their files; a late finish
            # must fail even if no replacement request has arrived.
            conn.execute("""UPDATE community_posts SET lease_token=NULL,lease_until=NULL
                WHERE status='pending' AND lease_until<=?""", (time.time(),))
            rows = conn.execute("""SELECT a.* FROM community_copy_assets a
                JOIN community_posts p ON p.id=a.post_id
                WHERE p.lease_token IS NOT a.claim AND NOT (p.status='published' AND p.media_url=a.media_url)
                  AND a.next_try<=? AND (? IS NULL OR a.post_id=?) ORDER BY a.next_try,a.rowid LIMIT 8""",
                (time.time(), post_id, post_id)).fetchall()
            conn.executemany('UPDATE community_copy_assets SET next_try=? WHERE claim=? AND revision=?',
                             [(time.time()+60, row['claim'], row['revision']) for row in rows])
            return [dict(row) for row in rows]

    def cleaned_asset(self, claim, revision):
        with self.connect(write=True) as conn:
            conn.execute("""UPDATE community_posts SET media_url='' WHERE status='withdrawn' AND EXISTS
                (SELECT 1 FROM community_copy_assets a WHERE a.claim=? AND a.revision=?
                 AND a.post_id=community_posts.id AND a.media_url=community_posts.media_url)""", (claim, revision))
            conn.execute('DELETE FROM community_copy_assets WHERE claim=? AND revision=?', (claim, revision))

    @staticmethod
    def present(row, viewer, *, summary=False):
        post = {key: row[key] for key in ('id','kind','title','description','author_name','media_url','created_at',
                                          'like_count','save_count','comment_count')}
        doc = json.loads(row['document'])
        doc.setdefault('adult', False)
        doc.setdefault('adult_locked', False)
        if summary:
            doc.pop('content', None)
        return {**post, **doc, 'liked': bool(row['liked']), 'saved': bool(row['saved']), 'is_mine': viewer == row['owner']}

    def list_posts(self, viewer, kind, query, scope, sort, offset, limit):
        where = []
        params = dict(viewer=viewer, offset=offset, limit=limit+1)
        if kind:
            where.append('p.kind=:kind')
            params['kind'] = kind
        if sort == 'adult':
            where.append("json_type(p.document,'$.adult')='true'")
        if query:
            where.append('(instr(lower(p.title),lower(:q)) OR instr(lower(p.description),lower(:q)) OR instr(lower(p.author_name),lower(:q)))')
            params['q'] = query
        if scope == 'mine':
            where.append('p.owner=:viewer')
        elif scope == 'saved':
            where.append("EXISTS(SELECT 1 FROM community_reactions r WHERE r.post_id=p.id AND r.owner=:viewer AND r.reaction='save')")
        sql = POST_VIEW + ''.join(' AND ' + condition for condition in where)
        order = 'like_count DESC,save_count DESC,comment_count DESC,' if sort == 'popular' else ''
        with self.connect() as conn:
            rows = conn.execute(sql + ' ORDER BY ' + order + 'p.created_at DESC,p.id DESC LIMIT :limit OFFSET :offset', params).fetchall()
        return [self.present(row, viewer, summary=True) for row in rows[:limit]], len(rows) > limit

    def detail(self, post_id, viewer):
        with self.connect() as conn:
            conn.execute('BEGIN')
            row = conn.execute(POST_VIEW + ' AND p.id=:id', dict(id=post_id, viewer=viewer)).fetchone()
            if not row:
                raise missing()
            rows = conn.execute("""SELECT id,author_name,text,created_at,owner FROM community_comments
                WHERE post_id=? AND NOT EXISTS (SELECT 1 FROM community_hidden h WHERE h.kind='comment'
                AND h.target_id=community_comments.id) ORDER BY created_at DESC,id DESC LIMIT 100""", (post_id,)).fetchall()
        comments = [{**{key: r[key] for key in ('id','author_name','text','created_at')}, 'is_mine': r['owner'] == viewer} for r in rows]
        return {'post': self.present(row, viewer), 'comments': comments}

    @staticmethod
    def require_post(conn, post_id):
        if not conn.execute("""SELECT 1 FROM community_posts p WHERE id=? AND status='published' AND NOT EXISTS
                (SELECT 1 FROM community_hidden h WHERE h.kind='post' AND h.target_id=p.id)""", (post_id,)).fetchone():
            raise missing()

    def moderate(self, kind, target_id, admin_id, hidden, reason):
        if kind not in ('post','comment') or not admin_id or not isinstance(hidden, bool) or not isinstance(reason, str):
            raise CommunityError('INVALID_MODERATION', '无效的管理操作。')
        reason = reason.strip()
        if len(reason) > 300 or (hidden and not reason):
            raise CommunityError('INVALID_MODERATION', '请填写 300 字以内的处理原因。')
        with self.connect(write=True) as conn:
            if kind == 'post':
                target = conn.execute("SELECT id FROM community_posts WHERE id=? AND status='published'", (target_id,)).fetchone()
            else:
                target = conn.execute("""SELECT p.id FROM community_comments c JOIN community_posts p ON p.id=c.post_id
                    WHERE c.id=? AND p.status='published'""", (target_id,)).fetchone()
            if not target:
                raise missing()
            current = conn.execute('SELECT 1 FROM community_hidden WHERE kind=? AND target_id=?', (kind, target_id)).fetchone()
            if bool(current) == hidden:
                return
            action = conn.execute("""INSERT INTO community_moderation_events
                (kind,target_id,post_id,admin_id,hidden,reason,moderated_at) VALUES(?,?,?,?,?,?,?)""",
                (kind, target_id, target['id'], admin_id, hidden, reason, timestamp()))
            if hidden:
                conn.execute('INSERT INTO community_hidden(kind,target_id,event_seq) VALUES(?,?,?)', (kind, target_id, action.lastrowid))
            else:
                conn.execute('DELETE FROM community_hidden WHERE kind=? AND target_id=?', (kind, target_id))

    def list_moderation(self, offset, limit):
        with self.connect() as conn:
            rows = conn.execute("""SELECT h.kind,h.target_id AS id,p.id AS post_id,
                    json_extract(p.document,'$.adult') AS adult,
                    json_extract(p.document,'$.adult_locked') AS adult_locked,
                    CASE h.kind WHEN 'post' THEN p.title ELSE substr(c.text,1,160) END AS title,e.reason,e.moderated_at
                FROM community_hidden h
                JOIN community_moderation_events e ON e.seq=h.event_seq
                JOIN community_posts p ON p.id=e.post_id AND p.status='published'
                LEFT JOIN community_comments c ON h.kind='comment' AND c.id=h.target_id
                ORDER BY h.event_seq DESC LIMIT ? OFFSET ?""", (limit+1, offset)).fetchall()
            return [dict(row, adult=bool(row['adult']), adult_locked=bool(row['adult_locked'])) for row in rows]

    def react(self, post_id, owner, reaction, active):
        with self.connect(write=True) as conn:
            self.require_post(conn, post_id)
            if active:
                conn.execute('INSERT OR IGNORE INTO community_reactions VALUES(?,?,?)', (post_id, owner, reaction))
            else:
                conn.execute('DELETE FROM community_reactions WHERE post_id=? AND owner=? AND reaction=?', (post_id, owner, reaction))

    def comment(self, post_id, viewer, text):
        with self.connect(write=True) as conn:
            self.require_post(conn, post_id)
            conn.execute('INSERT INTO community_comments VALUES(?,?,?,?,?,?)',
                         (str(uuid.uuid4()), post_id, viewer['id'], viewer['name'], text, timestamp()))

    def withdraw(self, post_id, owner):
        with self.connect(write=True) as conn:
            return self.withdraw_in_transaction(conn, post_id, owner)

    def discover(self, *args):
        return discovery.discover(self, *args)

    def curate(self, viewer, action, **options):
        return discovery.curate(self, viewer, action, **options)

    @staticmethod
    def withdraw_in_transaction(conn, post_id, owner):
        row = conn.execute("SELECT media_url FROM community_posts WHERE id=? AND owner=? AND status IN ('published','withdrawn')",
                           (post_id, owner)).fetchone()
        if not row:
            raise missing()
        conn.execute("UPDATE community_posts SET status='withdrawn',document='{}' WHERE id=?", (post_id,))
        if row['media_url']:
            conn.execute("""INSERT OR IGNORE INTO community_copy_assets(claim,post_id,media_url,revision)
                VALUES(?,?,?,?)""", ('withdraw:'+post_id, post_id, row['media_url'], post_id))
        return row['media_url']

    def clear_withdrawn_url(self, post_id):
        with self.connect(write=True) as conn:
            conn.execute("UPDATE community_posts SET media_url='' WHERE id=? AND status='withdrawn'", (post_id,))
            conn.execute('DELETE FROM community_copy_assets WHERE claim=?', ('withdraw:'+post_id,))
