"""Checkpoints and one-use authorization for browser-controlled Agent tasks."""
import hashlib
import re
from decimal import Decimal, InvalidOperation

from flask import Blueprint, g, jsonify, request

try:
    from .agent_tasks import CATALOG, TaskError, advance, check, step_of, uid
    from .supabase_service import SupabaseError
except ImportError:
    from agent_tasks import CATALOG, TaskError, advance, check, step_of, uid
    from supabase_service import SupabaseError


class AgentStore:
    def __init__(self, gateway):
        self.gateway = gateway

    def rpc(self, user, action, tid=None, revision=None, state=None, ticket=None):
        result = self.gateway.rpc("agent_checkpoint_v1", {
            "p_user": user, "p_action": action, "p_id": tid, "p_revision": revision,
            "p_state": state, "p_ticket": ticket,
        })
        check(isinstance(result, dict), "任务同步暂不可用。", "AGENT_STORAGE", 503)
        code = result.get("code")
        if code:
            raise TaskError({"AGENT_PAUSED":"模型已被暂停，请重选服务。",
                             "AGENT_BALANCE":"账户可用积分不足，已停止派发。",
                             "AGENT_CONFLICT":"另一个窗口正在执行，请重新加载。",
                             "AGENT_DUPLICATE":"这项任务已提交，请查原单。"}.get(code, "暂时不能启动此步骤。"), code, 409)
        return result

    def read(self, user, tid):
        return self.rpc(user, "get", tid).get("task")

    def recent(self, user):
        return self.rpc(user, "list").get("tasks", [])

    def versions(self, user, tid):
        return self.rpc(user, "history", tid).get("versions", [])

    def version(self, user, tid, number):
        return self.rpc(user, "version", tid, number).get("task")

    def write(self, user, tid, old, state, ticket):
        return self.rpc(user, "save", tid, old.get("revision", 0), state, ticket)["task"]

    def external(self, user, tid, rid, status):
        self.rpc(user, "external", tid, ticket={"rid": rid, "status": status})

    def receipt(self, user, tid, step):
        return self.rpc(user, "bill", tid, ticket={"rid": step["rid"]}).get("receipt")


def transition(store, user, tid, event, authorize=None):
    for _ in range(5):
        old = store.read(user, tid) or {}
        if authorize:
            check(old.get("steps"), "任务不存在。", "AGENT_NOT_FOUND", 404)
            authorize(step_of(old, uid(event["id"]), uid(event["rid"])), old)
        state = advance(old, tid, event, bill=lambda s: store.receipt(user, tid, s))
        if old == state:
            return state
        ticket = None
        if event["action"] == "dispatch":
            step = step_of(state, event["id"], event["rid"])
            ticket = {k: step[k] for k in ("rid", "source", "model", "limit")}
            ticket["runner"] = CATALOG[step["tool"]]["runner"]
        if event["action"] == "approve":
            ticket = {"rid": event["rid"], "action": "approve", "limit": event["units"]}
        try:
            return store.write(user, tid, old, state, ticket)
        except TaskError as error:
            if error.code != "AGENT_CONFLICT":
                raise
    raise TaskError("记录已更新，请重新加载。", "AGENT_CONFLICT", 409)


def same_parent(step, task, rid, runner, tool=None):
    check(task and len(step["deps"]) == 1 and not step["refs"] and step["allowUpload"],
          "请选择原任务内的一步已完成结果。", "AGENT_SCOPE", 403)
    parent = step_of(task, step["deps"][0], uid(rid))
    check(parent.get("state") == "done" and CATALOG[parent["tool"]]["runner"] == runner and
          (not tool or parent["tool"] == tool) and parent.get("model") == step["model"] and
          parent["source"] == step["source"], "原单与本次授权不符。", "AGENT_SCOPE", 403)
    return parent


def matches(step, data, path, headers, task=None):
    # Called after admission to the existing queue, before any existing generation route.
    runner = CATALOG[step["tool"]]["runner"]
    routes = {
        "chat": {"/api/chat/messages", "/api/chat/custom"},
        "image": {"/api/apimart-images/generations", "/api/buytoken-images/generations", "/api/generate", "/api/modify"},
        "video": {"/api/video/generations"},
        "music": {"/api/music/generations", "/api/music/operations/inspo", "/api/music/operations/upload_cover",
                  "/api/music/operations/flow_cover"},
        "audio": {"/api/seed-audio/generations"},
        "tts": {"/api/seed-audio/generations"},
    }
    if runner in ("ppt", "canvasAI"):
        try:
            from . import canvas_ai, chat_search
        except ImportError:
            import canvas_ai, chat_search
        paths = {"pptCoach": "chat", "pptOutline": "outline", "pptCompose": "generate",
                 "pptPage": "page", "pptMotion": "page", "pptRevise": "page", "pptEdit": "edit",
                 "canvasStory": "storyboard", "canvasPrompt": "prompt", "canvasAnalysis": "image-analysis"}
        action = paths[step["tool"]]
        routes[runner] = {("/api/ppt/" if runner == "ppt" else "/api/canvas-ai/") + action}
        if runner == "ppt":
            check(("motion_only" in data) == (step["tool"] == "pptMotion")
                  and ("original_edit" in data) == (step["tool"] == "pptRevise")
                  and not any(k in data for k in ("web_context", "regenerate", "history", "template_source", "template")),
                  "本次未允许额外页面、对话和联网资料。", "AGENT_SCOPE", 403)
            check(not any(chat_search.requested(data.get(k)) for k in ("topic", "message", "instruction")),
                  "如需联网，请单独确认检索词。", "AGENT_SCOPE", 403)
        else:
            check(bool(data.get("image")) == (step["tool"] == "canvasAnalysis"))
            check(not canvas_ai.wants_search(action, data), "如需联网，请单独确认检索词。", "AGENT_SCOPE", 403)
        check(step["source"] == "platform" and not data.get("billing_mode")
              and not headers.get("X-Billing-Mode"), "此操作只支持平台积分。")
        check(step["allowUpload"] or not any(data.get(k) for k in ("slide", "deck_title", "original_edit",
              "motion_only", "slide_titles", "slide_text", "outline", "context")), "请确认资料授权。", "AGENT_SCOPE", 403)
    check(path in routes.get(runner, set()), "提交接口与授权的工具不符。", "AGENT_SCOPE", 403)
    params = data.get("parameters") or {}
    check(isinstance(params, dict))
    mode = headers.get("X-Billing-Mode") or data.get("billing_mode", "platform")
    check(not data.get("billing_mode") or data["billing_mode"] == mode)
    check(not headers.get("X-Request-Id") or headers["X-Request-Id"] == step["rid"])
    name = step["tool"]
    uploads = ("images", "references", "files", "image", "mask", "reference_storage_paths",
               "mask_storage_path", "previous_image", "reference_b64", "reference_images_b64", "mask_b64",
               "audio_urls", "video_urls", "image_urls", "audio", "video", "link_url", "segment_receipt")
    studio_kind = {"sceneAI":"3d", "gameAI":"game", "pageAI":"game"}.get(name)
    if studio_kind:
        studio = data.get("studio")
        check(isinstance(studio, dict) and studio.get("kind") == studio_kind
              and not any(key in studio for key in ("continuation", "repair", "review", "demo", "tail_start"))
              and not data.get("images") and step["source"] == "platform",
              "本步仅允许指定的专业创作请求。", "AGENT_SCOPE", 403)
        check(step["allowUpload"] or not (set(studio) & {"base", "reference", "references", "reads"}),
              "未授权专业工程或参考图。", "AGENT_SCOPE", 403)
    check((studio_kind or not data.get("studio")) and not data.get("assistant")
          and not data.get("continuation") and not params.get("link_url"),
          "本次未允许额外工作区或网址。", "AGENT_SCOPE", 403)
    if not step["allowUpload"] or name in {"movie", "generate", "voice", "speech", "song", "search"}:
        check(not any(data.get(k) or params.get(k) for k in uploads),
              "未授权发送资料。", "AGENT_SCOPE", 403)
    if runner == "chat":
        mode = "own_key" if path.endswith("/custom") else "platform"
        check(data.get("auto_continue") is not True, "任务由 Agent 单次调度。")
        check((name == "search" and data.get("web_search") == "reference" and mode == "platform")
              or (name != "search" and "web_search" not in data), "联网范围与本步授权不一致。", "AGENT_SCOPE", 403)
        check(bool(data.get("images")) == (name == "describe"), "图片用途与授权不一致。", "AGENT_SCOPE", 403)
        if mode == "platform":
            try:
                value = data.get("persistent_budget", "")
                check(isinstance(value, str) and len(value) <= 10)
                cap = Decimal(value)
            except InvalidOperation:
                raise TaskError("缺少单次文本预算。") from None
            check(cap.is_finite() and Decimal("0.01") <= cap <= 100 and cap * 10000 <= step["limit"] and data.get("allow_stop") is True,
                  "文本预算超过本次授权。", "AGENT_BUDGET", 409)
    if runner == "image":
        model = data.get("platform_model") if mode == "platform" else headers.get("X-Provider-Model")
        check(not data.get("platform_model") or data["platform_model"] == model)
        check(not data.get("mask_b64") and not data.get("previous_image") and not data.get("reference_b64"))
        mask, region = bool(data.get("mask_storage_path")), data.get("operation") == "region_edit"
        check(not data.get("operation") or region)
        check(region == bool(data.get("segment_receipt")) == bool(data.get("selection_regions")))
        if name == "inpaint":
            if model == "grok-imagine-2.0-ext":
                check(region and not mask and not data.get("reference_storage_paths"))
            else:
                guided = model in ("seedream-5-5", "seedream-5-0-pro", "seedream-5-0-flash")
                check(not region and mask != guided and isinstance(data.get("reference_storage_paths"), list)
                      and len(data["reference_storage_paths"]) == 1)
                if guided:
                    check(str(data.get("prompt", "")).startswith("只修改原图中以下选区，保留其他区域。<bbox>"))
        else:
            check(not mask and not region)
        if name == "reference":
            check(data.get("reference_storage_paths"))
        action = {"mjVariation":"variation", "mjReroll":"reroll", "mjUpscale":"upscale", "mjCreative":"upscale_creative"}.get(name)
        if action:
            check(model in ("midjourney-v8.2", "midjourney-niji-8") or
                  (model == "midjourney-v9" and action in ("variation", "reroll")))
            check(data.get("mj_action") == action
                  and not data.get("reference_storage_paths") and data.get("count") == (1 if action.startswith("upscale") else 4))
            index = data.get("mj_index")
            check(index is None if action == "reroll" else type(index) is int and 1 <= index <= 4)
            same_parent(step, task, data.get("mj_parent_request_id"), "image")
        else:
            check(model != "midjourney-v9" or data.get("mj_action") != "edits")
            check(not data.get("mj_parent_request_id") and data.get("mj_action") in (None, "imagine", "edits"))
    elif runner in ("chat", "ppt"):
        model = data.get("model")
    elif runner == "canvasAI":
        model = canvas_ai.MODEL_ORDER[0]
        check("model" not in data or data["model"] == model)
    else:
        model = params.get("model")
    if runner == "video":
        check(not headers.get("X-Video-Model") or headers["X-Video-Model"] == model)
        refs = data.get("references", [])
        check(isinstance(refs, list) and all(isinstance(r, dict) for r in refs))
        if name == "ends":
            check([r.get("role") for r in refs] == ["first_frame", "last_frame"], "需要已确认的首尾两帧。")
        check(not params.get("tools") and not params.get("web_search"), "未授权视频模型额外联网。", "AGENT_SCOPE", 403)
        check(bool(params.get("draft_request_id")) == (name == "finalVideo")
              and bool(params.get("continue_request_id")) == (name == "continueVideo")
              and bool(params.get("draft")) == (name == "draft"),
              "制作方式与本步授权不符。", "AGENT_SCOPE", 403)
        if name in ("finalVideo", "continueVideo"):
            check(not refs)
            final = name == "finalVideo"
            same_parent(step, task, params.get("draft_request_id" if final else "continue_request_id"),
                        "video", "draft" if final else None)
        if name in ("animate", "videoReference", "videoEdit", "extend"):
            check(refs, "缺少视频创作所需的参考素材。")
        mode_name = params.get("omni_reference_task_type") or params.get("task")
        if model != "flux-3-video":
            expected = {"videoEdit": "edit", "extend": "extend", "continueVideo": "extend"}.get(name)
            check((mode_name if mode_name in ("edit", "extend") else None) == expected,
                  "此步未授权更换视频制作方式。", "AGENT_SCOPE", 403)
    check(mode == step["source"] and model == step["model"], "服务或模型已变更，请重新确认。", "AGENT_SCOPE", 403)
    if runner == "music":
        expected = {"inspo": ["inspo"], "adapt": ["upload_cover", "flow_cover"], "song": ["generations"]}
        check(path.rsplit("/", 1)[-1] in expected[step["tool"]])
    if runner == "audio":
        check(params.get("task_type", "generate") == {"dub":"dubbing", "separate":"separate"}.get(name, "generate"))
        check(all(isinstance(params.get(key, []), list) for key in ("audio_urls", "video_urls", "image_urls")))
        check(bool(params.get("video_urls")) == (name in {"dub", "sound"}))
        audio = params.get("audio_urls", [])
        check(bool(audio) == (name in ("separate", "personalVoice", "soundReference")))
        check(bool(params.get("image_urls")) == (name == "photoSound"))
        if name == "personalVoice":
            check(len(audio) == 1 and isinstance(audio[0], str)
                  and re.fullmatch("file://voice-[A-Za-z0-9_-]{1,160}", audio[0])
                  and hashlib.sha256(audio[0].encode()).hexdigest() == step.get("voiceGrant"),
                  "请核对个人音色及本次授权。", "AGENT_SCOPE", 403)
        else:
            check(not any(str(r).lower().startswith(("file:", "speaker:")) for r in audio),
                  "个人音色需要单独授权。", "AGENT_SCOPE", 403)



def install(server):
    bp = Blueprint("agent_tasks", __name__, url_prefix="/api/agent/tasks")
    app = server.app

    def store():
        return app.config.get("AGENT_TEST_STORE") if app.testing and app.config.get("AGENT_TEST_STORE") else AgentStore(server.SupabaseGateway())

    def owner():
        origin = request.headers.get("Origin")
        check(not origin or origin.rstrip("/") in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS},
              "请求来源不受支持。", "ORIGIN_FORBIDDEN", 403)
        user = server.require_authenticated_user()
        server.enforce_rate_limit("agent-checkpoint", user.id, 420, 60)
        return str(user.id)

    def reject(error):
        if isinstance(error, TaskError):
            return jsonify(success=False, code=error.code, error=str(error), submission="not_submitted"), error.status
        if isinstance(error, server.ProviderError):
            return server.provider_error_response(error)
        return jsonify(success=False, code="AGENT_STORAGE", error="任务同步暂不可用，已保留本机进度。"), 503

    for kind in (TaskError, server.ProviderError, SupabaseError):
        bp.register_error_handler(kind, reject)

    @bp.after_request
    def private(response):
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        return response

    @bp.get("")
    def recent():
        user = owner()
        return jsonify(success=True, tasks=store().recent(user))

    @bp.get("/<tid>/versions")
    def versions(tid):
        return jsonify(success=True, versions=store().versions(owner(), uid(tid)))

    @bp.get("/<tid>/versions/<int:number>")
    def version(tid, number):
        check(1 <= number <= 1000000)
        state = store().version(owner(), uid(tid), number)
        check(state, "找不到此账号的历史版本。", "AGENT_NOT_FOUND", 404)
        return jsonify(success=True, task=state)

    @bp.route("/<tid>", methods=["POST", "GET"])
    def task(tid):
        user = owner()
        uid(tid)
        db = store()
        if request.method == "GET":
            state = db.read(user, tid)
            check(state, "找不到此账号的任务。", "AGENT_NOT_FOUND", 404)
        else:
            check(request.content_length is None or request.content_length <= 384000)
            event = request.get_json(silent=True)
            check(isinstance(event, dict) and isinstance(event.get("plan", {}), dict))
            check(event.get("action") in ("authorize", "begin", "query", "complete", "receipt", "finish", "interrupt", "approve"))
            state = transition(db, user, tid, event)
        return jsonify(success=True, task=state)

    app.register_blueprint(bp)

    @app.before_request
    def agent_dispatch():
        if request.method != "POST" or not request.headers.get("X-PosterFlow-Agent"):
            return
        try:
            user = owner()
            tid = uid(request.headers["X-PosterFlow-Agent"])
            data = request.get_json(silent=True)
            check(isinstance(data, dict))
            number = request.headers.get("X-Agent-Version", "")
            check(number.isdecimal() and len(number) <= 7)
            event = {"action": "dispatch", "version": int(number), "id": uid(request.headers.get("X-Agent-Step")),
                     "rid": uid(data.get("request_id") or request.headers.get("X-Request-Id"))}
            db = store()
            transition(db, user, tid, event, lambda s, task: matches(s, data, request.path, request.headers, task))
            g.agent_dispatch = (db, user, tid, event)
        except (TaskError, server.ProviderError, SupabaseError) as error:
            return reject(error)

    @app.after_request
    def agent_refusal(response):
        context = g.get("agent_dispatch")
        if context and request.path == "/api/chat/custom" and response.status_code == 200 and response.is_json:
            db, user, tid, event = context
            try:
                result = response.get_json(silent=True) or {}
                db.external(user, tid, event["rid"], "failed" if result.get("status") == "failed" else "completed")
            except (TaskError, SupabaseError):
                pass
        if context and response.status_code >= 400:
            body = response.get_json(silent=True) if response.is_json else {}
            if isinstance(body, dict) and body.get("submission_unknown") is not True and (
                    body.get("submission") == "not_submitted" or body.get("generation_submitted") is False
                    or body.get("submission_phase") == "validation"
                    or body.get("code") in {"AI_CHAT_MODEL_UNAVAILABLE", "MODEL_PAUSED", "INSUFFICIENT_CREDITS",
                        "PPT_INPUT_INVALID", "PPT_PENDING_LIMIT", "PPT_MODEL_UNAVAILABLE",
                        "AI_CHAT_INPUT_INVALID", "AI_CHAT_IMAGE_UNSUPPORTED", "AI_CHAT_IMAGE_INVALID",
                        "AI_CHAT_CUSTOM_INVALID", "SEED_AUDIO_VOICE_NOT_FOUND", "SEED_AUDIO_QUOTE_CHANGED", "AGENT_BUDGET", "MODEL_RETIRED"}):
                db, user, tid, event = context
                try:
                    transition(db, user, tid, {**event, "action": "rejected"})
                except (TaskError, SupabaseError):
                    pass  # An uncertain refusal must never allow a second submission.
        return response
