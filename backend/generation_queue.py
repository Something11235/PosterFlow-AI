"""Admission for shared generation services, before any billable work."""
import logging
import os
import uuid

from flask import g, jsonify, request

log = logging.getLogger(__name__)
# Application budgets, not vendor guarantees. Override per service at deployment.
LIMITS = {"image": 10, "buytoken": 10, "legacy": 8, "video": 5, "music": 5,
          "audio": 5, "tts": 10, "text": 10}
ROUTES = {
    "/api/apimart-images/generations": "image", "/api/buytoken-images/generations": "buytoken",
    "/api/generate": "legacy", "/api/modify": "legacy",
    "/api/video/generations": "video", "/api/music/generations": "music",
    "/api/seed-audio/generations": "audio",
    "/api/chat/messages": "text", "/api/tavern/chat": "text",
    **{"/api/canvas-ai/" + path: "text" for path in ("image-analysis", "prompt", "storyboard")},
    **{"/api/ppt/" + path: "text" for path in ("outline", "generate", "page", "chat", "edit")},
}


def limit(lane):
    try:
        return max(1, min(500, int(os.getenv("GENERATION_LIMIT_" + lane.upper(), LIMITS[lane]))))
    except ValueError:
        return LIMITS[lane]


def platform_lane(path, data, headers):
    lane = ROUTES.get(path)
    if path.startswith("/api/music/operations/"):
        lane = "music"
    if not lane:
        return None
    if lane == "text":
        if path == "/api/tavern/chat" and data.get("billing_mode", "platform") != "platform":
            return None
    elif lane == "legacy":
        if str(data.get("billing_mode") or headers.get("X-Billing-Mode") or "").strip().lower() != "platform":
            return None
    elif headers.get("X-Billing-Mode", "own_key" if lane in ("image", "buytoken") else "platform").strip().lower() != "platform":
        return None
    params = data.get("parameters")
    if lane == "audio" and isinstance(params, dict) and params.get("model") == "doubao-seed-tts-3.0":
        return "tts"
    return lane


def respond(status=200, **body):
    reply = jsonify(body)
    reply.headers["Cache-Control"] = "private, no-store"
    return reply, status


def rejected(message, code="QUEUE_UNAVAILABLE", status=409):
    return respond(status, code=code, error=message, message=message, submission_unknown=False,
                   submission="not_submitted", generation_submitted=False, submission_phase="validation")


def step(server, action, owner, lane, rid=None, ticket=None):
    return server.SupabaseGateway().rpc("generation_queue_step", {
        "p_owner": owner, "p_lane": lane, "p_limit": limit(lane), "p_action": action,
        "p_request": rid, "p_ticket": ticket,
    })


def install(server):
    app = server.app
    app.config.setdefault("GENERATION_QUEUE", server.is_supabase_configured())

    @app.before_request
    def admit():
        if request.method != "POST" or not app.config["GENERATION_QUEUE"]:
            return
        path = request.path
        if path not in ROUTES and not path.startswith("/api/music/operations/"):
            return
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return
        lane = platform_lane(path, data, request.headers)
        if not lane:
            return
        origin = request.headers.get("Origin")
        if origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}:
            return rejected("请求来源不受支持。", "ORIGIN_FORBIDDEN", 403)
        try:
            user = server.optional_authenticated_user(report_cookie_errors=True)
        except server.SupabaseError as exc:
            return server.provider_error_response(server.as_provider_error(exc))
        if not user:
            return rejected("请先登录后再使用平台积分。", "AUTH_REQUIRED", 401)
        g.queue_user = user
        ticket = request.headers.get("X-Generation-Ticket")
        try:
            rid = str(uuid.UUID(str(data.get("request_id") or request.headers.get("X-Request-Id") or uuid.uuid4())))
            if ticket:
                ticket = str(uuid.UUID(ticket))
        except ValueError:
            return rejected("请求编号无效，请刷新页面。", "REQUEST_ID_INVALID", 400)
        owner = str(user.id)
        try:
            result = step(server, "claim" if ticket else "enter", owner, lane, rid, ticket)
        except server.SupabaseError:
            log.warning("Generation queue unavailable for %s", lane)
            return rejected("排队服务暂时不可用，本次尚未提交，请稍后重试。")
        state = result.get("state") if isinstance(result, dict) else None
        if state == "running":
            g.generation_slot = (owner, lane, rid, result["ticket"])
            return
        if state == "waiting":
            return respond(429, code="GENERATION_QUEUED", lane=lane, ticket=result["ticket"], request_id=rid,
                           ahead=result["ahead"], submission_unknown=False, generation_submitted=False,
                           error="当前服务繁忙，正在排队。请保持页面打开。")
        if state == "duplicate":
            return rejected("此任务已在排队或处理中，请查看原任务。", "QUEUE_DUPLICATE")
        if state == "full":
            return rejected("等待中的任务较多，请在已有任务完成后再提交。", "QUEUE_FULL", 429)
        return rejected("本次排队已结束，未提交新任务。", "QUEUE_EXPIRED")

    @app.post("/api/generation-queue/<action>")
    def queue_status(action):
        body = request.get_json(silent=True)
        if not app.config["GENERATION_QUEUE"] or action not in ("poll", "cancel"):
            return rejected("排队服务不可用。", status=404)
        if not isinstance(body, dict) or not isinstance(body.get("lane"), str) or body["lane"] not in LIMITS:
            return rejected("排队信息无效。", status=400)
        try:
            ticket = str(uuid.UUID(str(body.get("ticket"))))
        except ValueError:
            return rejected("排队编号无效。", status=400)
        try:
            user = server.require_authenticated_user()
            return respond(**step(server, action, str(user.id), body["lane"], ticket=ticket))
        except (server.ProviderError, server.SupabaseError) as exc:
            return server.provider_error_response(server.as_provider_error(exc))

    @app.after_request
    def release(response):
        slot = g.pop("generation_slot", None)
        if not slot:
            return response

        def finish():
            try:
                step(server, "finish", *slot)
            except server.SupabaseError:
                # Never turn an accepted job into a failed or retried submission.
                log.warning("Generation slot will expire for %s", slot[1])

        if response.is_streamed:
            # Release on normal exhaustion as well as WSGI close. On disconnect
            # let the provider stream drain via its own close handler first.
            source = response.response
            released = False

            def release_once():
                nonlocal released
                if not released:
                    released = True
                    finish()

            def stream():
                yield from source
                release_once()

            response.response = stream()
            response.call_on_close(release_once)
        else:
            finish()
        return response
