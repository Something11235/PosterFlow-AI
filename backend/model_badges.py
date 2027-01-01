"""Public display metadata with administrator-only, revision-checked writes."""
from flask import Blueprint, jsonify, request
try:
    from backend.apimart_image_provider import ACTIVE_MODELS as MODELS, MIDJOURNEY_MODELS, MIDJOURNEY_V9
    from backend.seed_tts import MODEL as SEED_TTS_MODEL
    from backend.supabase_service import SupabaseGateway, SupabaseError, is_supabase_configured
    from backend.ppt_routes import MODELS as TEXT_MODELS
    from backend.video_provider import MUSE_VIDEO, KLING45, HAPPYWAN_MODELS, SEEDANCE25_FLASH_MODEL, SEEDANCE26_MODELS
except ModuleNotFoundError:
    from apimart_image_provider import ACTIVE_MODELS as MODELS, MIDJOURNEY_MODELS, MIDJOURNEY_V9
    from seed_tts import MODEL as SEED_TTS_MODEL
    from supabase_service import SupabaseGateway, SupabaseError, is_supabase_configured
    from ppt_routes import MODELS as TEXT_MODELS
    from video_provider import MUSE_VIDEO, KLING45, HAPPYWAN_MODELS, SEEDANCE25_FLASH_MODEL, SEEDANCE26_MODELS

SEEDANCE26_MODEL, SEEDANCE26_FLASH_MODEL = SEEDANCE26_MODELS
MIDJOURNEY_IDS = tuple(MIDJOURNEY_MODELS)
IMAGE_MODEL_IDS = ("gpt-image-2.6-flare", "gpt-image-2.6-sunburst", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst",
                   *(model for model in MODELS if not model.startswith("gpt-image-2.6-")))
MUSIC_MODEL_IDS = ("suno", "flowmusic")
VIDEO_MODEL_IDS = (*SEEDANCE26_MODELS, MUSE_VIDEO, KLING45, *HAPPYWAN_MODELS, "seedance-2.5", SEEDANCE25_FLASH_MODEL, "seedance-2.0", "seedance-2.0-fast", "seedance-2.0-mini", "gemini-omni-1.1-flash", "MiniMax-H3", "MiniMax-H3-Max", "wan3.0-video", "flux-3-video")
AUDIO_MODEL_IDS = (SEED_TTS_MODEL, "seed-audio-1.5")
MODEL_GROUPS = {"image": IMAGE_MODEL_IDS, "music": MUSIC_MODEL_IDS, "video": VIDEO_MODEL_IDS,
                "audio": AUDIO_MODEL_IDS, "text": tuple(TEXT_MODELS)}
MEDIA_MODEL_IDS = (*IMAGE_MODEL_IDS, *MUSIC_MODEL_IDS, *VIDEO_MODEL_IDS, *AUDIO_MODEL_IDS)
MODEL_IDS = (*MEDIA_MODEL_IDS, *TEXT_MODELS)
HEALTH_MODEL_IDS = MODEL_IDS
BADGE_VALUES = {"", "new", "hot", "healthy", "down", "unavailable"}
DEFAULTS = {model: "hot" if model.startswith("gpt-image-2.6-") else "new" if model.startswith("seedream-") else "" for model in MODEL_IDS}
DEFAULTS.update(dict.fromkeys(SEEDANCE26_MODELS, "new"))
DEFAULTS[MUSE_VIDEO] = "new"
DEFAULTS[KLING45] = "new"
DEFAULTS[SEEDANCE25_FLASH_MODEL] = "hot"
DEFAULTS.update(dict.fromkeys(HAPPYWAN_MODELS, "new"))
DEFAULTS[MIDJOURNEY_V9] = "new"
NANO_BANANA_3 = "gemini-nano-banana-3"
DEFAULTS[NANO_BANANA_3] = "new"
DEFAULTS.update(dict.fromkeys(AUDIO_MODEL_IDS, "new"))
DEFAULTS["claude-opus-5-6"] = "new"
PRE_MUSE_IDS = set(MEDIA_MODEL_IDS) - {MUSE_VIDEO}
PRE_KLING_IDS = PRE_MUSE_IDS - {KLING45}
PRE_AUDIO_IDS = PRE_KLING_IDS - set(AUDIO_MODEL_IDS)
PRE_NANO_3_IDS = PRE_AUDIO_IDS - {NANO_BANANA_3}
PRE_HAPPYWAN_IDS = PRE_NANO_3_IDS - set(HAPPYWAN_MODELS)
SUPPORTED_KEY_SETS = (set(MODEL_IDS), set(MEDIA_MODEL_IDS), set(MODEL_IDS) - {MUSE_VIDEO}, PRE_MUSE_IDS,
                      PRE_KLING_IDS, PRE_AUDIO_IDS, PRE_NANO_3_IDS, PRE_HAPPYWAN_IDS, PRE_HAPPYWAN_IDS - {SEEDANCE25_FLASH_MODEL},
                      set(IMAGE_MODEL_IDS), set(IMAGE_MODEL_IDS) - {NANO_BANANA_3})
# Older admin pages still send their original complete badge lists.
SUPPORTED_KEY_SETS += tuple(keys.difference(missing) for keys in SUPPORTED_KEY_SETS
                            for missing in (SEEDANCE26_MODELS, (SEEDANCE26_FLASH_MODEL,)))
SUPPORTED_KEY_SETS += tuple(keys.difference(missing) for keys in SUPPORTED_KEY_SETS
                            for missing in (MIDJOURNEY_IDS, (SEED_TTS_MODEL,), (*MIDJOURNEY_IDS, SEED_TTS_MODEL)))
SUPPORTED_KEY_SETS += tuple(keys - {MIDJOURNEY_V9} for keys in SUPPORTED_KEY_SETS if MIDJOURNEY_V9 in keys)
SUPPORTED_KEY_SETS += tuple(keys - {"claude-opus-5-6"} for keys in SUPPORTED_KEY_SETS if "claude-opus-5-6" in keys)


def model_order(stored, *, strict=False):
    """Validate writes. On reads, keep surviving IDs in their saved order."""
    if not isinstance(stored, dict) or not stored.keys() <= MODEL_GROUPS.keys():
        if strict:
            raise ValueError()
        if not isinstance(stored, dict):
            return {}
    order = {}
    for group, defaults in MODEL_GROUPS.items():
        if group not in stored:
            continue
        values = stored[group]
        if not isinstance(values, list):
            if strict:
                raise ValueError()
            continue
        known = dict.fromkeys(model for model in values if isinstance(model, str) and model in defaults)
        if strict and (len(known) != len(values) or len(known) != len(defaults)):
            raise ValueError()
        arranged = list(known)
        if group == "image" and MIDJOURNEY_V9 not in known:
            first = next((i for i, model in enumerate(arranged) if model in MIDJOURNEY_IDS), None)
            if first is not None:
                arranged.insert(first, MIDJOURNEY_V9)
        if group == "text" and "claude-opus-5-6" not in known and "deepseek-v4.1-flash" in known:
            arranged.insert(arranged.index("deepseek-v4.1-flash"), "claude-opus-5-6")
        if group == "video":
            # Only fill missing entries. A manual order containing both wins.
            if SEEDANCE26_MODEL not in known:
                arranged.insert(0, SEEDANCE26_MODEL)
            if SEEDANCE26_FLASH_MODEL not in known:
                arranged.insert(arranged.index(SEEDANCE26_MODEL) + 1, SEEDANCE26_FLASH_MODEL)
        arranged.extend(model for model in defaults if model not in arranged)
        if arranged != list(defaults):
            order[group] = arranged
    return order


def validate_badges(data):
    if not isinstance(data, dict) or set(data) not in ({"revision", "badges"}, {"revision", "badges", "order"}) or type(data["revision"]) is not int or not 1 <= data["revision"] < 2**53:
        raise ValueError()
    badges = data["badges"]
    if not isinstance(badges, dict) or set(badges) not in SUPPORTED_KEY_SETS or any(type(value) is not str or value not in BADGE_VALUES for value in badges.values()):
        raise ValueError()
    return badges


def create_model_badge_blueprint(server):
    bp = Blueprint("model_badges", __name__)

    @bp.errorhandler(SupabaseError)
    def unavailable(_error):
        return jsonify(success=False, code="MODEL_BADGES_UNAVAILABLE", error="模型角标配置暂时不可用，请稍后重新加载。"), 503

    @bp.errorhandler(Exception)
    def unexpected(error):
        if isinstance(error, server.ProviderError):
            return server.provider_error_response(error)
        return unavailable(error)

    @bp.after_request
    def headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Cache-Control"] = "public, max-age=300" if request.path == "/api/model-badges" and response.status_code == 200 else "private, no-store"
        return response

    def read(gateway, *, include_health=False):
        result = gateway.rpc("get_model_badges", {})
        if not isinstance(result, dict) or not isinstance(result.get("badges"), dict) or type(result.get("revision")) is not int or not 1 <= result["revision"] < 2**53:
            raise ValueError()
        # During rollout the database may still return retired badges. Preserve
        # explicit blanks instead of falling back to the model's default tag.
        badges = {}
        for key in MODEL_IDS:
            value = result["badges"].get(key, DEFAULTS[key])
            old_new = MIDJOURNEY_V9 not in result["badges"] and key in MIDJOURNEY_IDS and key != MIDJOURNEY_V9 and value == "new"
            badges[key] = "" if old_new or value in ("unstable", "insufficient") else value
        validate_badges({"revision": result["revision"], "badges": badges})
        public = {"success": True, "revision": result["revision"], "badges": badges, "order": model_order(result.get("order"))}
        health = result.get("health")
        if include_health and isinstance(health, dict):
            public["health"] = {model: health[model] for model in HEALTH_MODEL_IDS
                                if health.get(model) == "paused"}
        return public

    @bp.get("/api/model-badges")
    def public():
        if not is_supabase_configured():
            return jsonify(success=True, revision=0, badges=DEFAULTS, order={})
        return jsonify(read(SupabaseGateway(), include_health=True))

    @bp.route("/api/admin/model-badges", methods=["GET", "POST"])
    def admin():
        user, gateway = server.require_admin_user()
        if request.method == "GET":
            return jsonify(read(gateway))
        origin = request.headers.get("Origin")
        if origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}:
            return jsonify(success=False, error="请求来源不受支持。", code="ORIGIN_FORBIDDEN"), 403
        server.enforce_rate_limit("model-badges-update", user.id, 10, 60)
        if request.content_length and request.content_length > 8192:
            return jsonify(success=False, error="角标配置过长。", code="MODEL_BADGES_INVALID"), 400
        data = request.get_json(silent=True)
        try:
            badges = validate_badges(data)
            if "order" in data:
                if set(badges) != set(MODEL_IDS):
                    raise ValueError()
                order = model_order(data["order"], strict=True)
        except ValueError:
            return jsonify(success=False, error="请重新加载模型列表，检查角标和排序后再保存。", code="MODEL_BADGES_INVALID"), 400
        if set(badges) != set(MODEL_IDS):
            # Preserve badges that an older open admin page could not edit.
            current = read(gateway)
            if current["revision"] != data["revision"]:
                return jsonify(success=False, code="MODEL_BADGES_CONFLICT", error="配置已被其他管理员更新，请重新加载后再保存。"), 409
            badges = {**current["badges"], **badges}
        params = {"p_admin": user.id, "p_revision": data["revision"], "p_badges": badges}
        if "order" in data:
            result = gateway.rpc("update_model_display", {**params, "p_order": order})
        else:
            # Omission preserves the current order. An explicit {} resets all groups.
            result = gateway.rpc("update_model_badges", params)
        if not isinstance(result, dict) or not result.get("ok"):
            code = result.get("code") if isinstance(result, dict) else None
            if code == "MODEL_BADGES_CONFLICT":
                return jsonify(success=False, code=code, error="配置已被其他管理员更新，请重新加载后再保存。"), 409
            if code == "ADMIN_REQUIRED":
                return jsonify(success=False, code=code, error="当前账户不可执行此操作。"), 403
            return unavailable(None)
        validate_badges({"revision": result.get("revision"), "badges": result.get("badges")})
        return jsonify(success=True, revision=result["revision"], order=model_order(result.get("order")),
                       badges={key: result["badges"].get(key, DEFAULTS[key]) for key in MODEL_IDS})

    return bp
