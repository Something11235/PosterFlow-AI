"""Account favorite markers. No prompts, API configuration, cards or files."""

import re

from flask import Blueprint, jsonify, request

try:
    from backend.model_badges import MODEL_IDS
    from backend.supabase_service import SupabaseError
except ModuleNotFoundError:
    from model_badges import MODEL_IDS
    from supabase_service import SupabaseError


MODEL_SCOPES = {"models-platform", "models-own_key"}
UUID = r"[a-fA-F0-9]{8}-(?:[a-fA-F0-9]{4}-){3}[a-fA-F0-9]{12}"
PATTERNS = {
    "chat": re.compile(UUID),
    "tavern": re.compile(r"[a-zA-Z0-9_-]{1,100}"),
    "works": re.compile(
        rf"file:(?:image|audio|video):{UUID}:[1-9][0-9]*"
        rf"|(?:history:(?:image|music|video)|audio|3d|game|canvas|motion|agent):{UUID}"
        rf"|ppt:(?:guest-original-)?{UUID}", re.ASCII | re.IGNORECASE,
    ),
}
MAX_BATCH = 300


def valid_id(scope, value):
    if not isinstance(value, str) or len(value) > 100:
        return False
    if scope in MODEL_SCOPES:
        return value in MODEL_IDS
    return bool(PATTERNS[scope].fullmatch(value))


def create_favorites_blueprint(server):
    bp = Blueprint("favorites", __name__)

    @bp.after_request
    def private(response):
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        return response

    def error(code, message, status):
        return jsonify(success=False, code=code, error=message), status

    def invalid():
        return error("FAVORITES_INVALID", "请检查收藏类别、编号和操作数量。", 400)

    @bp.errorhandler(413)
    def too_large(_exc):
        return error("FAVORITES_INVALID", "收藏请求过大，请减少操作数量。", 413)

    def unavailable():
        return error("FAVORITES_UNAVAILABLE", "收藏暂时无法同步，请稍后重试。", 503)

    @bp.route("/api/favorites/<scope>", methods=["GET", "POST"])
    def favorites(scope):
        if scope not in MODEL_SCOPES and scope not in PATTERNS:
            return invalid()
        origin = request.headers.get("Origin")
        if request.method == "POST" and origin and origin.rstrip("/") not in {
            request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS,
        }:
            return error("ORIGIN_FORBIDDEN", "请求来源不受支持。", 403)
        try:
            user = server.require_authenticated_user()
            server.enforce_rate_limit("account-favorites", user.id, 240, 60)
        except (server.ProviderError, SupabaseError) as exc:
            if exc.status in (401, 403):
                return error(exc.code, "请登录可用账号后同步收藏。", exc.status)
            if exc.status == 429:
                return error(exc.code, "操作过于频繁，请稍后重试。", 429)
            return unavailable()

        request.max_content_length = 64 * 1024
        data = request.get_json(silent=True) if request.method == "POST" else {}
        if not isinstance(data, dict) or set(data) - {"add", "remove"}:
            return invalid()
        add, remove = data.get("add", []), data.get("remove", [])
        if (not isinstance(add, list) or not isinstance(remove, list)
                or len(add) + len(remove) > MAX_BATCH
                or not all(valid_id(scope, item) for item in add + remove)
                or set(add).intersection(remove)):
            return invalid()
        try:
            result = server.SupabaseGateway().rpc("sync_account_favorites", {
                "p_user_id": user.id, "p_scope": scope,
                "p_add": list(dict.fromkeys(add)), "p_remove": list(dict.fromkeys(remove)),
            })
        except SupabaseError:
            return unavailable()
        if not isinstance(result, dict):
            return unavailable()
        if result.get("code") == "ACCOUNT_UNAVAILABLE":
            return error("ACCOUNT_UNAVAILABLE", "当前账户不可用。", 403)
        if result.get("code") == "FAVORITES_LIMIT":
            return error("FAVORITES_LIMIT", "该类收藏已达 2000 条上限，请先取消部分收藏。", 409)
        if result.get("code") == "FAVORITES_INVALID":
            return invalid()
        ids = result.get("ids")
        if result.get("code") or not isinstance(ids, list) or not all(isinstance(item, str) for item in ids):
            return unavailable()
        # Retired catalog entries stay private and never reach the selector.
        if scope in MODEL_SCOPES:
            ids = [item for item in ids if item in MODEL_IDS]
        elif not all(valid_id(scope, item) for item in ids):
            return unavailable()
        return jsonify(success=True, ids=ids)

    return bp
