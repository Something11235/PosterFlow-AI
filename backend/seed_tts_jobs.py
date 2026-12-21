"""Deliver complete, private MP3 files. A lost HTTP response must never trigger another synthesis."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os

if __package__:
    from . import seed_tts as tts
    from .supabase_service import SupabaseError
else:
    import seed_tts as tts
    from supabase_service import SupabaseError


def key():
    return os.getenv("VOLCENGINE_TTS_API_KEY", "").strip()


def is_tts(raw):
    params = raw.get("parameters")
    return isinstance(params, dict) and params.get("model") == tts.MODEL


def path(job):
    return f"posterflow/{job['owner_scope']}/seed-tts/{job['request_id']}/speech.mp3"


def _finish(store, job, success, error=None):
    args = {"p_owner": job["owner_scope"], "p_request_id": job["request_id"],
            "p_success": success, "p_error_code": error}
    try:
        return store.rpc("finish_seed_tts_job", args)
    except SupabaseError as exc:
        if exc.status < 500:
            raise
        # Only the ledger transition can be retried.
        return store.rpc("finish_seed_tts_job", args)


def recover(server, store, job):
    if job["status"] != "submitting":
        return job
    since = datetime.fromisoformat(job["created_at"].replace("Z", "+00:00"))
    if datetime.now(timezone.utc) - since < timedelta(minutes=15):
        return job
    # A function may exit after uploading the complete file but before settling.
    prefix, name = path(job).rsplit("/", 1)
    saved = any(row.get("name") == name for row in server._supabase_list(prefix))
    return _finish(store, job, saved, None if saved else "SEED_TTS_TIMEOUT")["job"]


def deliver(server, store, job):
    job = recover(server, store, job)
    info = {"job": job}
    if job["status"] == "completed" and job["billing_status"] == "settled":
        try:
            url = server._supabase_create_signed_url(path(job), expires_in=3600)
        except Exception:
            info["warning"] = "音频已保存，暂时无法获取试听链接，请查询原任务。"
        else:
            info["result"] = {"output_format": "mp3", "audios": [{"url": url, "description": "语音合成 · MP3"}]}
    return info


def generate(server, store, owner, user, rid, raw):
    params = tts.body(raw["parameters"])
    quote = tts.estimate(params)
    expected = raw.get("expected_reserved_credits")
    if type(expected) not in (int, float) or expected != quote["reserved_credits"]:
        exc = tts.MusicError("SEED_AUDIO_QUOTE_CHANGED", "语音合成报价已更新，请核对后提交。", 409)
        exc.reserved_credits = quote["reserved_credits"]
        raise exc
    digest = hashlib.sha256(json.dumps(params, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    begun = store.rpc("begin_seed_tts_job", {
        "p_owner": owner, "p_user_id": user, "p_request_id": rid, "p_fingerprint": digest,
        "p_characters": quote["characters"], "p_expected_reserved_credits": expected,
    })
    job = begun["job"]
    if begun.get("existing"):
        return {**deliver(server, store, job), "idempotent": True}
    try:
        mp3 = tts.synthesize(key(), params, rid)
        server._supabase_put(path(job), mp3, "audio/mpeg")
    except Exception as exc:
        code = exc.code if isinstance(exc, tts.MusicError) else "SEED_TTS_SAVE_FAILED"
        return {"job": _finish(store, job, False, code)["job"]}
    settled = _finish(store, job, True)
    return deliver(server, store, settled["job"])
