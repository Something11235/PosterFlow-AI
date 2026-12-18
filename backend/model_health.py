"""Model health reports. Only aggregate, allowlisted fields cross the admin API."""
import math
import re
from datetime import datetime

from flask import Blueprint, jsonify, request

try:
    from backend.model_badges import HEALTH_MODEL_IDS
    from backend.routing_query import application_query
    from backend.supabase_service import SupabaseError
except ModuleNotFoundError:
    from model_badges import HEALTH_MODEL_IDS
    from routing_query import application_query
    from supabase_service import SupabaseError


FAILURES = ("upstream", "network", "content", "invalid", "platform", "custom", "unknown")
STATES = {"insufficient", "healthy", "unstable", "down"}
WINDOWS = {"1", "6", "24", "168"}


def _number(value, default=None):
    return value if type(value) in (float, int) and math.isfinite(value) and value >= 0 else default


def _timestamp(value):
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).isoformat()
        except ValueError:
            pass
    return None


def _identifier(value):
    # Never reflect an arbitrary custom endpoint, user-provided label or key.
    return (isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,99}", value)
            and not value.lower().startswith(("sk-", "sb_secret_", "bearer")))


def _row(source, now):
    model = source["model"]
    platform = source["source"] == "platform"
    row = {"model": model, "source": source["source"],
           "can_pause": platform and model in HEALTH_MODEL_IDS,
           "paused": platform and source.get("paused") is True,
           "last_at": _timestamp(source.get("last_at")), "updated_at": now}
    for key in ("calls", "users", "pending", "success", "timed"):
        row[key] = _number(source.get(key), 0)
    for key in ("avg_ms", "max_ms"):
        row[key] = _number(source.get(key)) if row["timed"] else None
    # Do not pass provider-specific fields or diagnostics through to the chart.
    buckets = source.get("buckets")
    if isinstance(buckets, list) and len(buckets) in (12, 18, 24, 21):
        row["buckets"] = [
            {"calls": _number(slot.get("calls"), 0), "success": _number(slot.get("success"), 0),
             "valid": _number(slot.get("valid"), 0) if platform else 0}
            if isinstance(slot, dict) else None for slot in buckets
        ]
    counts = source.get("failures", {})
    row["failures"] = {k: _number(counts.get(k), 0) for k in FAILURES}
    for prefix in ("", "live_"):
        valid = _number(source.get(prefix + "valid"), 0) if platform else 0
        row[prefix + "valid"] = valid
        row[prefix + "success_rate"] = _number(source.get(prefix + "success_rate")) if valid else None
    status = source.get("status")
    row["status"] = status if platform and status in STATES else "insufficient"
    if not platform:
        reason = "自定义服务只统计使用情况，不参与平台评级。"
    elif row["status"] == "insufficient":
        reason = f"近期仅有 {row['live_valid']} 个有效样本，暂不判断服务状态。"
    else:
        rate = row["live_success_rate"]
        reason = f"最近 {row['live_valid']} 个有效样本中，成功率为 {rate:g}%。"
    row["reason"] = reason
    return row


def report(data):
    now = _timestamp(data["updated_at"])
    rows = [_row(item, now) for item in data["rows"]
            if _identifier(item.get("model")) and item.get("source") in ("platform", "custom")]
    # A model with zero recent tasks must still be available for manual recovery.
    known = {row["model"] for row in rows if row["source"] == "platform"}
    rows.extend(_row({"model": model, "source": "platform"}, now)
                for model in HEALTH_MODEL_IDS if model not in known)
    alerts = [{"model": item["model"], "at": _timestamp(item.get("at")), "status": item["status"],
               "previous_status": item.get("previous_status") if item.get("previous_status") in STATES else None}
              for item in data.get("alerts", []) if _identifier(item.get("model")) and item.get("status") in STATES]
    return {"updated_at": now, "period_end": _timestamp(data.get("period_end")), "rows": rows, "alerts": alerts,
            "live_hours": data["live_hours"], "min_samples": data["min_samples"]}


def create_health_blueprint(server):
    bp = Blueprint("model_health", __name__)

    @bp.after_request
    def private(response):
        response.headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
        return response

    @bp.errorhandler(server.ProviderError)
    def denied(error):
        return server.provider_error_response(error)

    def unavailable():
        return jsonify(error="模型健康数据暂时无法确认，请重新加载后核对。"), 503

    @bp.route("/api/admin/model-health", methods=["GET", "POST"])
    def health():
        try:
            admin, gateway = server.require_admin_user()
            args = application_query()
            if request.method == "POST":
                origin = request.headers.get("Origin")
                if (request.headers.get("Sec-Fetch-Site") == "cross-site" or
                        origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}):
                    return jsonify(error="请求来源不受支持。"), 403
                if args or (request.content_length or 0) > 1024:
                    return jsonify(error="无效的请求。"), 400
                body = request.get_json(silent=True)
                if (not isinstance(body, dict) or set(body) != {"model", "paused"}
                        or body["model"] not in HEALTH_MODEL_IDS or type(body["paused"]) is not bool):
                    return jsonify(error="请指定一个在用的平台模型和暂停状态。"), 400
                server.enforce_rate_limit("model-health-pause", admin.id, 20, 60)
                data = gateway.rpc("set_model_pause", {"p_actor_id": admin.id, "p_model": body["model"],
                                                       "p_paused": body["paused"]})
            else:
                if set(args) - {"hours"} or len(args.getlist("hours")) > 1 or args.get("hours", "24") not in WINDOWS:
                    return jsonify(error="请选择近 1 小时、6 小时、24 小时或 7 天。"), 400
                data = gateway.rpc("get_admin_model_health",
                                   {"p_actor_id": admin.id, "p_hours": int(args.get("hours", "24"))})
            if not isinstance(data, dict) or data.get("ok") is not True:
                if isinstance(data, dict) and data.get("code") == "ADMIN_REQUIRED":
                    return jsonify(error="仅管理员可访问。"), 403
                return unavailable()
            if request.method == "POST":
                if (data.get("model") != body["model"] or data.get("paused") is not body["paused"]
                        or data.get("status") not in STATES):
                    return unavailable()
                return jsonify(**body, status=data["status"])
            return jsonify(report(data))
        except (SupabaseError, ValueError, TypeError, KeyError, AttributeError, OverflowError):
            return unavailable()

    return bp
