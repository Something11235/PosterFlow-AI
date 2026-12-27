"""Authenticated Seed Audio requests with independent key scopes and billing."""

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
from uuid import UUID

from flask import Blueprint, current_app, jsonify, request, send_file

try:
    from backend import seed_audio as api, seed_tts as tts, seed_tts_jobs as tts_jobs, seed_voice_clone
    from backend.seed_audio_pricing import estimate
    from backend.seed_audio_refs import References, LIMITS, LOCAL_LIMITS
    from backend.seed_audio_store import Store, local_db
    from backend.seedance25 import actual_cost
    from backend.supabase_service import SupabaseError, is_supabase_configured
except ModuleNotFoundError:
    import seed_audio as api
    import seed_tts as tts
    import seed_tts_jobs as tts_jobs
    import seed_voice_clone
    from seed_audio_pricing import estimate
    from seed_audio_refs import References, LIMITS, LOCAL_LIMITS
    from seed_audio_store import Store, local_db
    from seedance25 import actual_cost
    from supabase_service import SupabaseError, is_supabase_configured

PUBLIC = (
    "request_id",
    "model",
    "task_type",
    "status",
    "error_code",
    "billing_mode",
    "billing_status",
    "price_kind",
    "reserved_credits",
    "charged_credits",
    "duration_ms",
    "created_at",
)


def public(row):
    values = {k: row[k] for k in PUBLIC if k in row}
    if row.get("model") == tts.MODEL:
        values["characters"] = row["pricing_profile"]["characters"]
        if row.get("status") == "failed":
            values["failure_reason"] = {
                **{code: message + "已退回积分。" for code, message in tts.FAILURE_MESSAGES.items()},
                "SEED_TTS_SAVE_FAILED": "音频保存失败，已退回积分。",
                "SEED_TTS_TIMEOUT": "合成超时，已退回积分。",
                "SEED_TTS_PROVIDER_TIMEOUT": "语音服务响应超时，已退回积分。",
            }.get(row.get("error_code"), "语音合成未完成，已退回积分。")
    if row.get("error_code") in api.REASONS:
        values["failure_reason"] = api.REASONS[row["error_code"]]
    return values


def uuid_value(value):
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError):
        api.invalid("需要有效的请求编号。")


def voice_info(data):
    if isinstance(data, list) and len(data) == 1:
        data = data[0]
    if isinstance(data, dict) and isinstance(data.get("voice"), dict):
        data = data["voice"]
    if not isinstance(data, dict):
        raise api.MusicError("SEED_AUDIO_VOICE_RESPONSE", "音色状态尚未确认。", 502)
    reference = data.get("reference") or ""
    vid = (
        data.get("id")
        or data.get("voice_id")
        or (reference[7:] if isinstance(reference, str) and reference.startswith("file://") else "")
    )
    if not isinstance(vid, str) or not api.VOICE.fullmatch(vid):
        raise api.MusicError("SEED_AUDIO_VOICE_RESPONSE", "音色编号尚未确认。", 502)
    return {
        "id": vid,
        "reference": "file://" + vid,
        "status": data.get("status")
        if data.get("status") in ("active", "failed", "expired", "processing")
        else "processing",
        "description": str(data.get("description") or "")[:1200],
        **{k: data[k] for k in ("created_at", "expires_at") if isinstance(data.get(k), (str, int))},
    }


def platform_audio_key():
    return os.getenv("APIMART_AUDIO_API_KEY", "").strip() or os.getenv("APIMART_MUSIC_API_KEY", "").strip()


def create_blueprint(server):
    bp = Blueprint("seed_audio", __name__, url_prefix="/api/seed-audio")
    refs = References(server)

    @bp.before_request
    def origin():
        value = request.headers.get("Origin")
        if (
            request.method != "GET"
            and value
            and value.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}
        ):
            raise api.MusicError("ORIGIN_FORBIDDEN", "请求来源不受支持。", 403)

    @bp.after_request
    def private(response):
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        return response

    @bp.errorhandler(api.MusicError)
    def error(exc):
        details = {"reserved_credits": exc.reserved_credits} if hasattr(exc, "reserved_credits") else {}
        response = jsonify(code=exc.code, error=exc.message, submission_unknown=exc.uncertain, **details)
        response.status_code = exc.status
        if getattr(exc, "retry_after", None):
            response.headers["Retry-After"] = exc.retry_after
        return response

    @bp.errorhandler(SupabaseError)
    def database_error(exc):
        if exc.status in (401, 403):
            return jsonify(error=exc.message, code=exc.code), exc.status
        return jsonify(error="音频任务数据库暂时不可用，请保留原请求编号。", code="SEED_AUDIO_DATABASE"), 503

    @bp.errorhandler(Exception)
    def unexpected(exc):
        if hasattr(exc, "status") and hasattr(exc, "message"):
            return jsonify(code=exc.code, error=exc.message), exc.status
        if getattr(exc, "code", None) == 413:
            return jsonify(code="SEED_AUDIO_TOO_LARGE", error="文件超过大小限制。"), 413
        current_app.logger.warning(
            "seed_audio_error endpoint=%s type=%s", request.endpoint, type(exc).__name__
        )
        return jsonify(code="SEED_AUDIO_UNAVAILABLE", error="请求未能确认，请保留原编号稍后查询。"), 503

    def context(*, reading=False, speech=False):
        mode = request.headers.get("X-Billing-Mode", "platform")
        if speech and mode != "platform":
            api.invalid("语音合成仅支持平台积分，请主动切换计费方式后再提交。")
        if mode == "platform":
            if any(
                request.headers.get(k)
                for k in (
                    "X-Music-Api-Key",
                    "X-Music-Endpoint",
                    "X-Music-Query-Template",
                    "X-Music-Auth-Type",
                )
            ):
                api.invalid("平台模式不接受自定义服务凭据。")
            user = server.require_authenticated_user()
            key = platform_audio_key()
            if speech and (not tts_jobs.key() or not refs.storage or local_db()):
                raise api.MusicError("SEED_TTS_NOT_CONFIGURED", "语音合成服务暂未配置。", 503)
            if local_db() or (not key and not reading and not speech):
                raise api.MusicError("SEED_AUDIO_NOT_CONFIGURED", "平台音频服务或积分账本尚未配置。", 503)
            account = server.SupabaseGateway().rpc("get_account_snapshot", {"p_user_id": user.id})
            if not account.get("email_verified"):
                raise api.MusicError("EMAIL_UNVERIFIED", "请先完成邮箱验证。", 403)
            if (account.get("profile") or {}).get("status") != "active":
                raise api.MusicError("ACCOUNT_FROZEN", "当前账户不可用。", 403)
            return mode, api.Connection(key), "user-" + user.id, user.id
        if mode != "own_key":
            api.invalid("请选择平台积分或自带 Key。")
        key = request.headers.get("X-Music-Api-Key", "").strip()
        if not key or len(key) > 4096 or any(not 33 <= ord(c) <= 126 for c in key):
            raise api.MusicError("SEED_AUDIO_KEY_REQUIRED", "请填写有效的服务商 API Key。", 401)
        service = api.Connection.personal(
            key,
            request.headers.get("X-Music-Endpoint", "").strip(),
            request.headers.get("X-Music-Query-Template", "").strip(),
            request.headers.get("X-Music-Auth-Type", "bearer"),
        )
        user = server.optional_authenticated_user()
        ident = "user-" + user.id if user else "guest"
        return mode, service, ident + "-" + service.scope_digest(), user.id if user else None

    def payload():
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            api.invalid("请求体须为 JSON 对象。")
        return data

    def response(job, **more):
        return jsonify(success=True, job=public(job), **more)

    def record_submission(store, owner, rid, event, **fields):
        try:
            return store.apply(owner, rid, event, **fields)
        except SupabaseError as exc:
            if exc.status < 500:
                raise
            # The RPC is idempotent even if its first write reached the database.
            return store.apply(owner, rid, event, **fields)

    def check_voice(vid, owner, mode, store):
        if not api.VOICE.fullmatch(vid):
            api.invalid("音色 ID 无效。")
        if mode == "platform" and vid not in store.voice_ids(owner):
            raise api.MusicError("SEED_AUDIO_VOICE_NOT_FOUND", "未找到本人的音色。", 404)

    @bp.get("/config")
    def config():
        return jsonify(
            success=True,
            model=api.MODEL,
            tts_configured=bool(tts_jobs.key() and refs.storage and not local_db() and is_supabase_configured()),
            tts_voices=[{"id": vid, "name": name} for vid, name in tts.VOICES.items()],
            platform_configured=bool(platform_audio_key())
            and not local_db()
            and is_supabase_configured(),
            references_configured=refs.available,
            pricing=api.prices(),
            formats=api.FORMATS,
            languages=api.LANGUAGES,
            upload_limits=LIMITS if refs.storage else LOCAL_LIMITS,
        )

    @bp.route("/voice-favorites", methods=["GET", "POST"])
    def voice_favorites():
        # Preferences belong to the signed-in account, independent of billing and provider keys.
        user = server.require_authenticated_user()
        server.enforce_rate_limit("seed-tts-favorites", user.id, 120, 60)
        raw = payload() if request.method == "POST" else {}
        if set(raw) - {"add", "remove"}:
            api.invalid("音色收藏只接受 add 和 remove。")
        add, remove = raw.get("add", []), raw.get("remove", [])
        for ids in (add, remove):
            if (not isinstance(ids, list) or len(ids) > len(tts.VOICES)
                    or any(not isinstance(vid, str) or vid not in tts.VOICES for vid in ids)):
                api.invalid("请使用当前可选的系统音色 ID。")
        if set(add).intersection(remove):
            api.invalid("同一音色不能同时收藏和取消收藏。")
        try:
            result = server.SupabaseGateway().rpc("sync_seed_tts_voice_favorites", {
                "p_user_id": user.id, "p_add": sorted(set(add)), "p_remove": sorted(set(remove)),
            })
        except SupabaseError:
            raise api.MusicError("SEED_TTS_FAVORITES_UNAVAILABLE", "音色收藏暂时无法同步，请稍后重试。", 503)
        if isinstance(result, dict) and result.get("code") == "ACCOUNT_UNAVAILABLE":
            raise api.MusicError("ACCOUNT_UNAVAILABLE", "当前账户不可用。", 403)
        favorites = result.get("voice_ids") if isinstance(result, dict) else None
        if not isinstance(favorites, list) or not all(isinstance(vid, str) for vid in favorites):
            raise api.MusicError("SEED_TTS_FAVORITES_UNAVAILABLE", "音色收藏暂时无法同步，请稍后重试。", 503)
        return jsonify(success=True, voice_ids=[vid for vid in favorites if vid in tts.VOICES])

    @bp.post("/generations")
    def generate():
        raw = payload()
        speech = tts_jobs.is_tts(raw)
        mode, service, owner, user = context(speech=speech)
        server.enforce_rate_limit("seed-audio-submit", owner, 8, 60)
        rid = uuid_value(raw.get("request_id"))
        if speech:
            return response(**tts_jobs.generate(server, Store(), owner, user, rid, raw))
        measured = {}
        params = api.body(raw.get("parameters"), durations=measured)
        digest = hashlib.sha256(
            json.dumps(params, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
        store = Store()
        existing = store.jobs(owner, rid)
        if existing:
            if digest != existing[0]["request_fingerprint"]:
                raise api.MusicError("SEED_AUDIO_REQUEST_CONFLICT", "该请求对应不同参数。", 409)
            return response(existing[0], idempotent=True)
        quote = None
        if mode == "platform":
            quote = estimate(params, refs.pricing_durations(raw, params, measured, owner))
            expected = raw.get("expected_reserved_credits")
            if type(expected) not in (int, float) or expected != quote["reserved_credits"]:
                error = api.MusicError(
                    "SEED_AUDIO_QUOTE_CHANGED", "本次预留积分已更新，请确认最新报价后提交。", 409
                )
                error.reserved_credits = quote["reserved_credits"]
                raise error
        for v in set(params.get("audio_urls", [])):
            if v.startswith("file://"):
                vid = v[7:]
                check_voice(vid, owner, mode, store)
                if voice_info(api.request_api("GET", "/audios/voices/" + vid, service))["status"] != "active":
                    api.invalid("请等待音色状态变为 active 后使用。")
        started = store.begin(
            owner, user, rid, mode, params["task_type"], api.price_kind(params), digest, quote
        )
        if started.get("existing"):
            return response(started["job"], idempotent=True)
        try:
            task = api.submit(service, params)
        except api.MusicError as exc:
            record_submission(
                store, owner, rid, "submission_unknown" if exc.uncertain else "rejected", error=exc.code
            )
            raise
        rec = record_submission(store, owner, rid, "submitted", task_id=task)
        return response(rec["job"], credit_balance=rec.get("balance")), 202

    @bp.post("/quote")
    def quote_generation():
        server.enforce_rate_limit("seed-audio-quote", request.remote_addr or "local", 90, 60)
        raw = payload()
        if tts_jobs.is_tts(raw):
            return jsonify(success=True, quote=tts.estimate(tts.body(raw["parameters"])))
        measured = {}
        params = api.body(raw.get("parameters"), for_quote=True, durations=measured)
        return jsonify(success=True, quote=estimate(params, refs.pricing_durations(raw, params, measured)))

    @bp.get("/tasks")
    def history():
        _, _, owner, _ = context(reading=True)
        return jsonify(success=True, jobs=[public(j) for j in Store().jobs(owner)])

    def reconcile(store, owner, service, job):
        rid = job["request_id"]
        task = job.get("provider_task_id")
        if not task or job["status"] == "failed":
            return {"job": job}
        if not api.TASK.fullmatch(task):
            raise api.MusicError("SEED_AUDIO_BAD_RESPONSE", "任务标识无效。", 502)
        try:
            row = api.request_api("GET", "/tasks/" + task, service)
        except api.MusicError as exc:
            if job["status"] == "completed" and exc.status == 404:
                saved = (
                    store.apply(owner, rid, "completed")
                    if job.get("billing_status") == "awaiting_balance"
                    else {"job": job}
                )
                return {**saved, "warning": "音频结果已过期，本站保留任务记录。"}
            raise
        if not isinstance(row, dict) or row.get("id", task) != task:
            raise api.MusicError("SEED_AUDIO_BAD_RESPONSE", "任务查询响应无效。", 502)
        status = row.get("status")
        progress = row.get("progress", 0)
        info = {"progress": max(0, min(100, progress)) if type(progress) in (float, int) else 0}
        if status == "completed":
            result = api.result_fields(row.get("result"))
            if not result["audios"] and not result["video_url"]:
                return {"job": job, "warning": "服务商暂未返回可下载的产物，请稍后刷新。"}
            saved = store.apply(
                owner, rid, "completed", cost=actual_cost(row), duration=result["duration_ms"]
            )
            if saved["job"].get("billing_status") in ("settled", "not_applicable"):
                info["result"] = result
            elif saved["job"].get("billing_status") == "awaiting_balance":
                info["warning"] = "任务已生成，请补足积分后刷新。"
            else:
                info["warning"] = "任务已生成，正在等待最终计费信息。"
        elif status in ("failed", "cancelled", "canceled"):
            saved = store.apply(owner, rid, "failed", error=api.failure_code(row))
        else:
            saved = store.apply(owner, rid, "processing")
        return {**saved, **info}

    @bp.get("/tasks/<rid>")
    def query(rid):
        _, service, owner, _ = context(reading=True)
        store = Store()
        records = store.jobs(owner, uuid_value(rid))
        if not records:
            raise api.MusicError("SEED_AUDIO_NOT_FOUND", "未找到当前账户与服务的任务。", 404)
        if records[0].get("model") == tts.MODEL:
            return response(**tts_jobs.deliver(server, store, records[0]))
        if not service.key:
            raise api.MusicError("SEED_AUDIO_NOT_CONFIGURED", "平台音频服务尚未配置。", 503)
        updated = reconcile(store, owner, service, records[0])
        return response(
            updated["job"],
            credit_balance=updated.get("balance"),
            **{k: updated[k] for k in ("result", "warning", "progress", "billing_pending") if k in updated},
        )

    @bp.post("/reconcile")
    def background():
        secret = os.getenv("SEED_AUDIO_RECONCILE_SECRET", "")
        if not secret or not hmac.compare_digest(
            request.headers.get("Authorization", ""), "Bearer " + secret
        ):
            raise api.MusicError("AUTH_REQUIRED", "需要对账凭证。", 401)
        store = Store()
        service = api.Connection(platform_audio_key())
        if store.path or not (service.key or refs.storage):
            raise api.MusicError("SEED_AUDIO_NOT_CONFIGURED", "平台对账服务尚未配置。", 503)
        checked = 0
        # Stale jobs can be settled from storage even after the speech key rotates.
        if refs.storage:
            stale = store.db._request("GET", "/rest/v1/seed_audio_jobs", params={
                "model": "eq." + tts.MODEL, "status": "eq.submitting", "limit": "8",
                "created_at": "lt." + (datetime.now(timezone.utc) - timedelta(minutes=15)).isoformat(),
            }) or []
            for job in stale:
                try:
                    tts_jobs.recover(server, store, job)
                    checked += 1
                except (api.MusicError, SupabaseError, server.ProviderError):
                    continue
        if not service.key:
            return jsonify(success=True, checked=checked)
        rows = (
            store.db._request(
                "GET",
                "/rest/v1/seed_audio_jobs",
                params={
                    "billing_mode": "eq.platform",
                    "or": "(status.not.in.(completed,failed),billing_status.eq.awaiting_balance)",
                    "provider_task_id": "not.is.null",
                    "order": "last_checked_at.asc.nullsfirst,created_at.asc,id.asc",
                    "limit": "8",
                    "select": "*",
                },
            )
            or []
        )
        for job in rows:
            try:
                # Rotate this job before I/O so even a provider timeout moves the queue forward.
                store.apply(job["owner_scope"], job["request_id"], "checked")
                reconcile(store, job["owner_scope"], service, job)
                checked += 1
            except (api.MusicError, SupabaseError):
                continue
        return jsonify(success=True, checked=checked)

    @bp.post("/references/uploads")
    def upload():
        _, _, owner, _ = context()
        server.enforce_rate_limit("seed-audio-upload", owner, 30, 60)
        return jsonify(success=True, **refs.issue(payload(), owner))

    @bp.put("/references/local/<ticket>")
    def put_local(ticket):
        refs.put(ticket)
        return "", 204

    @bp.get("/references/local/<ticket>")
    def get_local(ticket):
        if not local_db() or refs.storage or not os.getenv("SEED_AUDIO_PUBLIC_BASE_URL"):
            raise api.MusicError("SEED_AUDIO_NOT_FOUND", "未找到素材。", 404)
        r = refs.read_ticket(ticket)
        return send_file(
            refs.directory() / r["id"], mimetype=r["mime"], as_attachment=True, download_name=r["name"]
        )

    @bp.post("/references/complete")
    def complete():
        _, service, owner, _ = context()
        return jsonify(success=True, reference=refs.complete(owner, payload().get("upload_ticket"), service))

    @bp.post("/voices")
    def register():
        mode, service, owner, _ = context()
        if request.mimetype == "multipart/form-data":
            upload = request.files.get("file")
            if not upload:
                api.invalid("请选择音色样本。")
            content = upload.read(api.MAX_FILE + 1)
            if len(content) > api.MAX_FILE:
                api.invalid("音色音频样本最多 15 MB。")
            raw = {
                "file": base64.b64encode(content).decode(),
                "description": request.form.get("description", ""),
            }
        else:
            raw = payload()
        if set(raw) - {"file", "url", "description"} or ("file" in raw) == ("url" in raw):
            api.invalid("请提供一个音色样本文件或链接。")
        desc = raw.get("description", "")
        if not isinstance(desc, str):
            api.invalid("音色说明须为文字。")
        server.enforce_rate_limit("seed-audio-register", owner, 20, 60)
        if "file" in raw:
            content, _ = api.decode_audio(raw["file"], api.MAX_FILE, voice=True)
            extension, mime = ("wav", "audio/wav") if content.startswith(b"RIFF") else ("mp3", "audio/mpeg")
            files = {"file": (f"voice.{extension}", content, mime)}
            if desc:
                files["description"] = (None, desc)
            upstream = api.request_api("POST", "/audios/voices", service, files=files)
        else:
            params = {"url": api.media(raw["url"], "voice")}
            if desc:
                params["description"] = desc
            upstream = api.request_api("POST", "/audios/voices", service, payload=params)
        v = voice_info(upstream)
        if mode == "platform":
            Store().voice(owner, v["id"])
        return jsonify(success=True, voice=v), 201

    @bp.get("/voices")
    def voices():
        mode, service, owner, _ = context()
        try:
            page = int(request.args.get("page", 1))
            size = int(request.args.get("page_size", 20))
        except ValueError:
            api.invalid("页码无效。")
        if not 1 <= page <= 100000 or not 1 <= size <= 100:
            api.invalid("页码或每页条数无效。")
        if mode == "platform":
            ids = sorted(Store().voice_ids(owner), reverse=True)

            def fetch(vid):
                try:
                    return voice_info(api.request_api("GET", "/audios/voices/" + vid, service))
                except api.MusicError as exc:
                    if exc.status == 404:
                        return None
                    raise

            with ThreadPoolExecutor(max_workers=4) as pool:
                items = [v for v in pool.map(fetch, ids[(page - 1) * size : page * size]) if v]
            total = len(ids)
        else:
            data = api.request_api("GET", "/audios/voices", service, params={"page": page, "page_size": size})
            rows = (
                (data.get("voices") or data.get("items") or data.get("list") or [])
                if isinstance(data, dict)
                else data
            )
            if not isinstance(rows, list):
                raise api.MusicError("SEED_AUDIO_VOICE_RESPONSE", "音色列表响应无效。", 502)
            items = [voice_info(v) for v in rows]
            total = data.get("total") if isinstance(data, dict) else None
        return jsonify(success=True, voices=items, page=page, page_size=size, total=total)

    @bp.route("/voices/<vid>", methods=["GET", "DELETE"])
    def voice(vid):
        mode, service, owner, _ = context()
        store = Store()
        check_voice(vid, owner, mode, store)
        if request.method == "DELETE":
            api.request_api("DELETE", "/audios/voices/" + vid, service)
            if mode == "platform":
                store.voice(owner, vid, delete=True)
            return jsonify(success=True)
        return jsonify(
            success=True, voice=voice_info(api.request_api("GET", "/audios/voices/" + vid, service))
        )

    seed_voice_clone.install(bp, server)
    return bp
