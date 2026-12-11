"""Owner-scoped Seed Audio jobs and platform voice ownership."""

from contextlib import closing, contextmanager
import os
from pathlib import Path
import sqlite3

try:
    from backend.music_provider import MusicError
    from backend.supabase_service import SupabaseGateway
except ModuleNotFoundError:
    from music_provider import MusicError
    from supabase_service import SupabaseGateway


def local_db():
    path = os.getenv("SEED_AUDIO_LOCAL_DB", "").strip()
    return path if path and not os.getenv("VERCEL") and os.getenv("FLASK_ENV") != "production" else None


class Store:
    def __init__(self):
        self.path = local_db()
        self.db = None if self.path else SupabaseGateway()

    @contextmanager
    def connect(self):
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=8)) as conn:
            conn.row_factory = sqlite3.Row
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS seed_audio_jobs(
                    owner_scope text,request_id text,request_fingerprint text,model text,task_type text,price_kind text,
                    status text,billing_mode text,billing_status text,provider_task_id text,error_code text,
                    reserved_credits real default 0,charged_credits real default 0,last_checked_at text,
                    created_at text default (strftime('%Y-%m-%dT%H:%M:%SZ','now')),primary key(owner_scope,request_id));
                CREATE TABLE IF NOT EXISTS seed_audio_voices(owner_scope text,voice_id text,primary key(owner_scope,voice_id));
            """)
            with conn:
                yield conn

    def rpc(self, name, args):
        value = self.db.rpc(name, args)
        if not isinstance(value, dict) or not value.get("ok"):
            code = value.get("code") if isinstance(value, dict) else None
            if code == "AUDIO_QUOTE_CHANGED":
                error = MusicError(
                    "SEED_AUDIO_QUOTE_CHANGED", "本次预留积分已更新，请确认最新报价后提交。", 409
                )
                if type(value.get("reserved_credits")) in (float, int):
                    error.reserved_credits = value["reserved_credits"]
                raise error
            messages = {
                "INSUFFICIENT_CREDITS": "积分不足以预留本次音频任务。",
                "AUDIO_REQUEST_CONFLICT": "请求编号已用于不同参数。",
                "EMAIL_UNVERIFIED": "请先完成邮箱验证。",
                "ACCOUNT_FROZEN": "账户暂不可用。",
                "SEED_AUDIO_QUEUE_FULL": "当前进行中的音频任务已达上限。",
                "SEED_AUDIO_UNSETTLED_BALANCE": "请先处理待结算的音频任务。",
            }
            raise MusicError(
                code or "SEED_AUDIO_DATABASE",
                messages.get(code, "音频任务暂时无法处理，请保留原请求编号。"),
                409,
            )
        return value

    def begin(self, owner, user, rid, mode, task, kind, fingerprint, quote=None):
        if not self.path:
            return self.rpc(
                "begin_seed_audio_job",
                dict(
                    p_owner=owner,
                    p_user_id=user,
                    p_request_id=rid,
                    p_mode=mode,
                    p_task_type=task,
                    p_price_kind=kind,
                    p_fingerprint=fingerprint,
                    p_estimated_duration_ms=quote["estimated_duration_ms"] if quote else None,
                    p_estimate_source=quote["estimate_source"] if quote else None,
                    p_expected_reserved_credits=quote["reserved_credits"] if quote else None,
                ),
            )
        if mode != "own_key":
            raise MusicError(
                "SEED_AUDIO_PLATFORM_UNAVAILABLE", "本地模式未连接平台积分账本，请使用自带 Key。", 503
            )
        with self.connect() as conn:
            inserted = conn.execute(
                """insert or ignore into seed_audio_jobs
                (owner_scope,request_id,request_fingerprint,model,task_type,price_kind,status,billing_mode,billing_status)
                values(?,?,?,'seed-audio-1.5',?,?,'submitting','own_key','not_applicable')""",
                (owner, rid, fingerprint, task, kind),
            ).rowcount
            job = dict(
                conn.execute(
                    "select * from seed_audio_jobs where owner_scope=? and request_id=?", (owner, rid)
                ).fetchone()
            )
            if job["request_fingerprint"] != fingerprint:
                raise MusicError("SEED_AUDIO_REQUEST_CONFLICT", "请求编号已用于不同参数。", 409)
            return {"ok": True, "existing": not inserted, "job": job}

    def apply(self, owner, rid, event, task_id=None, error=None, cost=None, duration=None):
        if not self.path:
            return self.rpc(
                "apply_seed_audio_job",
                dict(
                    p_owner=owner,
                    p_request_id=rid,
                    p_event=event,
                    p_task_id=task_id,
                    p_error_code=error,
                    p_cost_usd=str(cost) if cost is not None else None,
                    p_duration_ms=duration,
                ),
            )
        with self.connect() as conn:
            if event == "checked":
                conn.execute("begin immediate")
                if "last_checked_at" not in {
                    r["name"] for r in conn.execute("pragma table_info(seed_audio_jobs)")
                }:
                    conn.execute("alter table seed_audio_jobs add column last_checked_at text")
                conn.execute(
                    """update seed_audio_jobs set last_checked_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                       where owner_scope=? and request_id=?""",
                    (owner, rid),
                )
            else:
                status = "failed" if event == "rejected" else event
                conn.execute(
                    """update seed_audio_jobs set status=?,provider_task_id=coalesce(?,provider_task_id),error_code=?
                    where owner_scope=? and request_id=? and status not in ('completed','failed')""",
                    (status, task_id, error, owner, rid),
                )
            row = conn.execute(
                "select * from seed_audio_jobs where owner_scope=? and request_id=?", (owner, rid)
            ).fetchone()
            if not row:
                raise MusicError("SEED_AUDIO_NOT_FOUND", "未找到当前账户与服务的任务。", 404)
            return {"ok": True, "job": dict(row)}

    def jobs(self, owner, rid=None):
        if self.path:
            with self.connect() as conn:
                records = (
                    conn.execute(
                        "select * from seed_audio_jobs where owner_scope=? and request_id=?", (owner, rid)
                    )
                    if rid
                    else conn.execute(
                        "select * from seed_audio_jobs where owner_scope=? order by rowid desc limit 50",
                        (owner,),
                    )
                )
                return [dict(row) for row in records]
        params = {"owner_scope": "eq." + owner, "select": "*", "order": "created_at.desc", "limit": "50"}
        if rid:
            params["request_id"] = "eq." + rid
        return self.db._request("GET", "/rest/v1/seed_audio_jobs", params=params) or []

    def voice_ids(self, owner):
        if self.path:
            with self.connect() as conn:
                return {
                    row[0]
                    for row in conn.execute(
                        "select voice_id from seed_audio_voices where owner_scope=?", (owner,)
                    )
                }
        records = self.db._request(
            "GET", "/rest/v1/seed_audio_voices", params={"owner_scope": "eq." + owner, "select": "voice_id"}
        )
        return {row["voice_id"] for row in records or []}

    def voice(self, owner, vid, *, delete=False):
        if self.path:
            with self.connect() as conn:
                conn.execute(
                    "delete from seed_audio_voices where owner_scope=? and voice_id=?"
                    if delete
                    else "insert or ignore into seed_audio_voices values(?,?)",
                    (owner, vid),
                )
        elif delete:
            self.db._request(
                "DELETE",
                "/rest/v1/seed_audio_voices",
                params={"owner_scope": "eq." + owner, "voice_id": "eq." + vid},
            )
        else:
            self.db._request(
                "POST",
                "/rest/v1/seed_audio_voices",
                body={"owner_scope": owner, "voice_id": vid},
                headers={"Prefer": "resolution=ignore-duplicates"},
            )
