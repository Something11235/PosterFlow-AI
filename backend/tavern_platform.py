"""Server-owned tavern billing with temporary current-input and reply retention."""
import hashlib
import json
import os
import uuid
from datetime import datetime, timedelta, timezone

from flask import jsonify, request
try:
    from backend.routing_query import application_query
except ModuleNotFoundError:
    from routing_query import application_query

try:
    from backend.credits import credit_amount
    from backend.supabase_service import ModelPaused, SupabaseError, SupabaseGateway, is_supabase_configured
    from backend.tavern_stream import map_deltas, run_without_deltas, tavern_json
    from backend.token_meter import BudgetExhausted, BudgetUnavailable, TokenMeter
    from backend.tavern_pricing import (CLAUDE_CONTEXT_LIMIT, CLAUDE_MODEL, PRICING_MODEL, PRICING_VERSION,
                                        TAVERN_MODELS, quote_tavern_credits, tavern_bounds)
    from backend.context_tokens import count_tokens
except ModuleNotFoundError:
    from credits import credit_amount
    from supabase_service import ModelPaused, SupabaseError, SupabaseGateway, is_supabase_configured
    from tavern_stream import map_deltas, run_without_deltas, tavern_json
    from token_meter import BudgetExhausted, BudgetUnavailable, TokenMeter
    from tavern_pricing import (CLAUDE_CONTEXT_LIMIT, CLAUDE_MODEL, PRICING_MODEL, PRICING_VERSION,
                                 TAVERN_MODELS, quote_tavern_credits, tavern_bounds)
    from context_tokens import count_tokens


DEFAULT_ENDPOINT = "https://api.buytoken.work/v1/chat/completions"
MAX_REPLY_BYTES = 3 * 1024 * 1024
LIST_REPLY_BYTES = 32 * 1024
RESPONSE_RETENTION = timedelta(hours=72)
BILLING_STATUSES = {"held", "settled", "refunded", "awaiting_review"}
BUDGET_ERRORS = {
    "TAVERN_BALANCE_EXHAUSTED": (409, "积分不足，已停止本次生成。"),
    "TAVERN_BUDGET_UNAVAILABLE": (503, "暂时无法核对账户积分，已停止本次生成。"),
}
USAGE_FIELDS = ("input_tokens", "output_tokens", "total_tokens", "cache_read_tokens", "cache_miss_tokens", "reasoning_tokens")


class TavernPlatformError(Exception):
    def __init__(self, code, message, status=503, uncertain=False, billing=None, *, usage=None):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status
        self.uncertain, self.billing = uncertain, billing
        self.usage = clean_usage(usage)


def normalize_request_id(value):
    try:
        if not isinstance(value, str):
            raise ValueError()
        return str(uuid.UUID(value))
    except (ValueError, TypeError, AttributeError):
        raise TavernPlatformError("TAVERN_INVALID_REQUEST_ID", "请提供有效的对话请求编号。", 400) from None


def platform_settings(validate_endpoint, selected=PRICING_MODEL):
    """Fail closed; public config never returns credentials or endpoint."""
    if os.getenv("PLATFORM_TAVERN_ENABLED", "").strip().lower() != "true":
        return None
    key = os.getenv("PLATFORM_TAVERN_API_KEY", "").strip()
    model = os.getenv("PLATFORM_TAVERN_MODEL", PRICING_MODEL).strip()
    endpoint = os.getenv("PLATFORM_TAVERN_API_ENDPOINT", DEFAULT_ENDPOINT).strip()
    if (not key or len(key) > 4096 or any(ord(char) < 33 or ord(char) > 126 for char in key)
            or model != PRICING_MODEL or not is_supabase_configured()):
        return None
    try:
        validate_endpoint(endpoint)
    except Exception:
        return None
    if selected != PRICING_MODEL:
        if not isinstance(selected, str) or selected not in TAVERN_MODELS:
            return None
        # Same server-controlled credential and endpoint as AI chat. Never
        # send one service's key to the other's configured endpoint.
        try:
            from backend.ppt_routes import model_settings, PptError
        except ModuleNotFoundError:
            from ppt_routes import model_settings, PptError
        try:
            endpoint, key = model_settings(selected)
        except PptError:
            return None
    return {"key": key, "model": selected, "endpoint": endpoint}


def clean_usage(value):
    """Whitelist already-normalized usage without inventing missing counts."""
    if not isinstance(value, dict):
        return None
    status = value.get("status")
    if not isinstance(status, str) or status not in {"confirmed", "partial", "missing", "invalid"}:
        return None
    result = {"status": status}
    bad = False
    # Historical receipts may include independently billed writes.
    fields = USAGE_FIELDS + tuple(k for k in ("cache_write_tokens", "cache_write_1h_tokens")
                                 if value.get(k) is not None)
    for field in fields:
        count = value.get(field)
        valid = type(count) is int and 0 <= count <= 2 ** 53 - 1
        result[field] = count if valid else None
        bad = bad or (count is not None and not valid)
    if bad:
        result["status"] = "partial" if any(result[key] is not None for key in USAGE_FIELDS) else "invalid"
    return result


def _credit(value):
    try:
        return format(credit_amount(value), ".4f") if value is not None else None
    except (ValueError, TypeError):
        return None


def billing_fields(record):
    status = record.get("billing_status")
    if status not in BILLING_STATUSES:
        status = "awaiting_review"
    return {"request_id": record.get("request_id"), "status": status,
            "reserved_credits": _credit(record.get("reserved_credits")),
            "charged_credits": _credit(record.get("charged_credits")) if status in {"settled", "refunded"} else None}


def public_request(record, admin=False, *, reply_limit=MAX_REPLY_BYTES):
    billing = billing_fields(record)
    result = {**billing, "billing": billing, "request_status": record.get("status"),
              "model": record.get("model"), "kind": record.get("kind"),
              "usage": clean_usage(record.get("usage")), "created_at": record.get("created_at"),
              "error_code": record.get("error_code"), "content": None}
    # Defense in depth: SQL also expires the response. Never expose chat inputs.
    try:
        created = datetime.fromisoformat(str(record.get("created_at", "")).replace("Z", "+00:00"))
        expires_raw = record.get("response_expires_at")
        expires = datetime.fromisoformat(str(expires_raw).replace("Z", "+00:00")) if expires_raw else created + RESPONSE_RETENTION
        now = datetime.now(timezone.utc)
        if not admin and created.tzinfo and expires.tzinfo and created <= now < expires <= now + RESPONSE_RETENTION:
            content = record.get("response_text")
            if isinstance(content, str) and content.strip() and len(content.encode("utf-8")) <= reply_limit:
                result["content"] = content
    except (ValueError, TypeError, OverflowError):
        pass
    if admin:
        result["user_id"] = record.get("user_id")
    return result


class TavernStore:
    def __init__(self):
        self.gateway = SupabaseGateway()

    def rpc(self, name, body):
        result = self.gateway.rpc(name, body)
        if not isinstance(result, dict) or result.get("ok") is not True:
            code = result.get("code") if isinstance(result, dict) else None
            messages = {
                "INSUFFICIENT_CREDITS": "积分不足，暂时无法开始本次对话。",
                "EMAIL_UNVERIFIED": "请先完成邮箱验证。", "ACCOUNT_FROZEN": "当前账户不可用。",
                "TAVERN_REQUEST_CONFLICT": "该请求编号对应的参数不同，请查询原请求，不要重复提交。",
                "TAVERN_NOT_FOUND": "未找到本人的对话请求。", "ADMIN_REQUIRED": "没有管理员权限。",
                "TAVERN_INVALID_USAGE": "真实用量不完整或不一致，无法结算。",
                "TAVERN_ALREADY_RESOLVED": "该请求已经处理，请刷新账单。",
                "TAVERN_REVIEW_REQUIRED": "存在待核对的对话账单，请先完成核对后再使用平台积分。",
                "TAVERN_PENDING_LIMIT": "已有三笔待确认请求，请先查询账单，不要重复发送。",
                "TAVERN_USAGE_UNSETTLEABLE": "实际用量暂时无法结算，请先核实账单。",
                "TAVERN_REQUEST_AMBIGUOUS": "请求编号对应多个账户，请明确选择目标账户。",
                "TAVERN_REVIEW_NOT_READY": "该请求可能仍在生成，请稍后查询后再核对。",
                "TAVERN_INPUT_INVALID": "账务请求参数无效。",
                "TAVERN_EVENT_INVALID": "账务请求状态无效，请保留原请求编号。",
                "TAVERN_REVIEW_INVALID": "管理员核对参数无效。",
            }
            known = code in messages
            status = 404 if code == "TAVERN_NOT_FOUND" else 403 if code in {"EMAIL_UNVERIFIED", "ACCOUNT_FROZEN", "ADMIN_REQUIRED"} else 409 if known else 503
            raise TavernPlatformError(code if known else "TAVERN_DATABASE_UNAVAILABLE",
                                      messages.get(code, "对话账务服务暂不可用，请保留请求编号后查询。"), status)
        return result

    def ready(self):
        try:
            value = self.gateway.rpc("tavern_billing_ready", {})
            return (isinstance(value, dict) and value.get("ok") is True and value.get("ready") is True
                    and value.get("version") == 1 and value.get("pricing_version") == PRICING_VERSION
                    and value.get("precision") == "0.0001")
        except Exception:
            return False

    def begin(self, user_id, request_id, kind, body, endpoint, *, input_tokens=None):
        fingerprint = hashlib.sha256(json.dumps({"body": body, "kind": kind, "endpoint": endpoint,
                                                "pricing_version": PRICING_VERSION}, sort_keys=True,
                                               ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()
        # The validated request ends with this turn's user message. Retain only
        # that input, not the system prompt or previously supplied history.
        # PostgreSQL text rejects NUL; leave the provider request and its
        # fingerprint untouched while making the retained copy representable.
        input_text = body["messages"][-1]["content"].replace("\x00", "\ufffd")
        incoming, outgoing = tavern_bounds(body) if input_tokens is None else (input_tokens, body["max_tokens"])
        return self.rpc("begin_tavern_request_with_bounds", {"p_user_id": user_id, "p_request_id": request_id,
                        "p_fingerprint": fingerprint, "p_model": body["model"], "p_kind": kind,
                        "p_input_bound": incoming, "p_output_bound": outgoing, "p_input_text": input_text})

    def apply(self, user_id, request_id, outcome, usage=None, content=None, error_code=None):
        # PostgreSQL text cannot represent NUL. Preserve real usage for billing
        # even when this one reply cannot be retained for later recovery.
        stored_content = None if isinstance(content, str) and "\x00" in content else content
        args = {"p_user_id": user_id, "p_request_id": request_id, "p_outcome": outcome,
                "p_usage": clean_usage(usage), "p_response_text": stored_content, "p_error_code": error_code}
        try:
            return self.rpc("apply_tavern_request", args)
        except SupabaseError as error:
            if error.code not in {"SUPABASE_UNAVAILABLE", "SUPABASE_BAD_RESPONSE", "40001", "40P01"}:
                raise
            # Retry only the idempotent settlement, with the original request ID.
            return self.rpc("apply_tavern_request", args)

    def get(self, user_id, request_id=None):
        return self.rpc("get_tavern_requests", {"p_user_id": user_id, "p_request_id": request_id})


def platform_available(validate_endpoint):
    # Configuration is public metadata. Check the ledger on the authenticated
    # submit path before reserving funds or contacting the provider.
    return platform_settings(validate_endpoint) is not None


def _authenticated(server, admin=False):
    try:
        value = server.require_admin_user() if admin else server.require_authenticated_user()
        return value[0] if admin else value
    except Exception as error:
        code = getattr(error, "code", "AUTH_REQUIRED")
        status = getattr(error, "status", 401)
        if code not in {"AUTH_REQUIRED", "AUTH_SESSION_EXPIRED", "AUTH_TOKEN_INVALID", "AUTH_VERIFY_UNAVAILABLE", "ADMIN_REQUIRED"}:
            code, status = "AUTH_VERIFY_UNAVAILABLE", 503
        raise TavernPlatformError(code, "没有管理员权限。" if code == "ADMIN_REQUIRED" else "请先登录，或刷新后重试身份验证。", status) from None


def _rate(server, scope, identity, count=12):
    try:
        server.enforce_rate_limit(scope, identity, count, 60)
    except server.ProviderError:
        raise TavernPlatformError("TAVERN_RATE_LIMITED", "操作过于频繁，请稍后再试。", 429) from None


def _unknown(request_id, reserved=None, status="awaiting_review"):
    return {"request_id": request_id, "status": status, "reserved_credits": reserved, "charged_credits": None}


def platform_chat(data, server, submit_chat, build_chat_request, validate_endpoint, *, stream_submit, streaming):
    model = data.get("model", PRICING_MODEL)
    if not isinstance(model, str) or model not in TAVERN_MODELS:
        raise TavernPlatformError("TAVERN_INVALID_MODEL", "请选择可用的酒馆模型。", 400)
    settings = platform_settings(validate_endpoint, model)
    if not settings:
        raise TavernPlatformError("TAVERN_PLATFORM_UNAVAILABLE", "平台对话服务尚未启用，请使用自带 API Key 模式。", 503)
    if request.headers.get("X-Tavern-Api-Key") or request.headers.get("X-Tavern-Endpoint"):
        raise TavernPlatformError("TAVERN_PLATFORM_OVERRIDE", "平台模式不能覆盖服务 Key 或接口。", 400)
    request_id = normalize_request_id(data.get("request_id"))
    kind = data.get("kind", "chat")
    if not isinstance(kind, str) or kind not in {"chat", "summary", "assist"}:
        raise TavernPlatformError("TAVERN_INVALID_INPUT", "对话请求类型无效。", 400)
    params = {key: value for key, value in data.items() if key not in {"request_id", "kind"}}
    if kind != "chat":
        params.setdefault("max_tokens", 1024)
    body = build_chat_request(params)
    body["model"] = settings["model"]
    if model != PRICING_MODEL:
        body.pop("temperature", None)
    user = _authenticated(server)
    _rate(server, "tavern-platform-ip", request.remote_addr or "unknown", 20)
    _rate(server, "tavern-platform-user", user.id)
    try:
        store = TavernStore()
    except SupabaseError:
        raise TavernPlatformError("TAVERN_PLATFORM_UNAVAILABLE", "平台对话账务服务尚未就绪。", 503) from None
    if not store.ready():
        raise TavernPlatformError("TAVERN_PLATFORM_UNAVAILABLE", "平台对话账务服务尚未就绪。", 503)
    estimates = {}
    if model == CLAUDE_MODEL:
        # Reuse the same estimate for the initial hold and incremental guard.
        # Final settlement always uses the provider's own usage report.
        if len(request.get_data()) > 4_300_000:
            raise TavernPlatformError("TAVERN_REQUEST_TOO_LARGE", "对话超过传输上限，请先整理记忆。", 413)
        incoming = 128 + sum(8 + count_tokens(model, m["content"]) for m in body["messages"])
        if incoming > CLAUDE_CONTEXT_LIMIT:
            raise TavernPlatformError("TAVERN_REQUEST_TOO_LARGE", "对话超过 Claude 上下文，请先整理记忆。", 413)
        estimates["input_tokens"] = incoming
    try:
        begun = store.begin(user.id, request_id, kind, body, settings["endpoint"], **estimates)
    except TavernPlatformError as error:
        if error.status < 500:
            raise
        raise TavernPlatformError("TAVERN_DATABASE_UNKNOWN", "账务状态暂未确认，本次不会继续提交模型，请保留请求编号查询。", 503, True,
                                  _unknown(request_id)) from None
    except ModelPaused:
        raise
    except Exception:
        # A transaction may have committed despite a lost HTTP response.
        raise TavernPlatformError("TAVERN_DATABASE_UNKNOWN", "账务状态暂未确认，本次不会继续提交模型，请保留请求编号查询。", 503, True,
                                  _unknown(request_id)) from None
    record = begun.get("request")
    if not isinstance(record, dict) or record.get("request_id") != request_id:
        raise TavernPlatformError("TAVERN_DATABASE_UNKNOWN", "账务响应无效，请保留请求编号查询。", 503, True, _unknown(request_id))
    if begun.get("leader") is not True:
        saved = public_request(record)
        code = saved["error_code"]
        if saved["status"] in {"settled", "refunded"} and code in BUDGET_ERRORS:
            status, message = BUDGET_ERRORS[code]
            raise TavernPlatformError(code, message, status, billing=saved["billing"], usage=saved["usage"])
        if saved["content"] is not None and saved["request_status"] == "completed":
            return {"success": True, "content": saved["content"], "usage": saved["usage"], "billing": saved["billing"],
                    "request_id": request_id, "billing_mode": "platform", "streaming": False,
                    "charged_credits": saved["charged_credits"], "credit_balance": begun.get("balance"), "idempotent": True}
        uncertain = saved["status"] in {"held", "awaiting_review"}
        raise TavernPlatformError("TAVERN_REQUEST_PENDING" if uncertain else "TAVERN_REQUEST_FINISHED",
                                  "该请求已存在，请查询账单；原请求不会再次提交模型。", 409, uncertain, saved["billing"], usage=saved["usage"])
    reserved = _credit(record.get("reserved_credits"))
    if record.get("billing_status") != "held" or record.get("status") != "reserved" or reserved is None:
        raise TavernPlatformError("TAVERN_DATABASE_UNKNOWN", "账务状态无效，请保留请求编号查询。", 503, True, billing_fields(record))
    work = _fulfill_chat(store, user, request_id, settings, reserved, body, submit_chat, stream_submit,
                         streaming, begun.get("meter"), **estimates)
    return work if streaming else run_without_deltas(work)


def _fulfill_chat(store, user, request_id, settings, reserved, body, submit_chat, stream_submit, streaming, meter_data,
                  *, input_tokens=None):
    delivered = []

    def visible(fragment):
        if fragment:
            delivered.append(fragment)
        yield fragment

    try:
        if meter_data is not None:
            meter = TokenMeter("tavern", user.id, request_id, meter_data)
            body = meter.start(settings["model"], body, input_tokens=input_tokens)
            work = stream_submit(settings["endpoint"], settings["key"], body, meter=meter)
            result = yield from map_deltas(meter.watch(work), visible if streaming else None)
            if meter.limited and result.get("finish_reason") == "length":
                raise BudgetExhausted(result["usage"])
        else:
            # Legacy snapshots without a meter still use the selected model's transport.
            options = {"platform": True} if settings["model"] != PRICING_MODEL else {}
            if streaming:
                result = yield from stream_submit(settings["endpoint"], settings["key"], body, **options)
            else:
                result = submit_chat(settings["endpoint"], settings["key"], body, **options)
    except (BudgetExhausted, BudgetUnavailable) as error:
        code = "TAVERN_BALANCE_EXHAUSTED" if isinstance(error, BudgetExhausted) else "TAVERN_BUDGET_UNAVAILABLE"
        status, message = BUDGET_ERRORS[code]
        usage = clean_usage(getattr(error, "usage", None))
        partial = "".join(delivered)
        # An interrupted stream normally has no final usage. Never bill the
        # meter estimate, nor text buffered privately for a single JSON reply.
        chargeable = partial.strip() and quote_tavern_credits(settings["model"], usage) is not None
        try:
            if chargeable:
                applied = store.apply(user.id, request_id, "completed", usage, partial, error_code=code)
            else:
                applied = store.apply(user.id, request_id, "rejected", usage=usage, error_code=code)
            billing = billing_fields(applied["request"])
        except Exception:
            raise TavernPlatformError("TAVERN_DATABASE_UNKNOWN", "生成已停止，账务状态暂未确认，请保留请求编号查询。",
                                      503, True, _unknown(request_id, reserved), usage=usage) from None
        raise TavernPlatformError(code, message, status,
                                  billing["status"] not in {"settled", "refunded"}, billing, usage=usage) from None
    except Exception as error:
        explicit = hasattr(error, "uncertain") and hasattr(error, "code")
        uncertain = not explicit or error.uncertain
        code = error.code if explicit else "TAVERN_RESULT_UNKNOWN"
        usage = clean_usage(getattr(error, "usage", None)) if (
            code == "TAVERN_RESPONSE_INVALID" or code.startswith("TAVERN_UPSTREAM_HTTP_")) else None
        # No output and no supplier usage. Absorb any unverified relay cost
        # only on a positively identified gateway failure before delivery.
        no_delivery = (meter_data is not None and not delivered and getattr(error, "no_delivery", False)
                       and code in {"TAVERN_UPSTREAM_NO_RESPONSE", "TAVERN_UPSTREAM_HTTP_502",
                                    "TAVERN_UPSTREAM_HTTP_503", "TAVERN_UPSTREAM_HTTP_504"}
                       and getattr(error, "usage", None) is None)
        # A missing reply is not missing accounting evidence. The same existing
        # SQL quote/hold checks decide whether actual counts can settle; no
        # guessed tokens, extra debit, model retry or invented reply is allowed.
        has_actual_usage = quote_tavern_credits(settings["model"], usage) is not None
        rejected = code in {"TAVERN_REQUEST_REJECTED", "TAVERN_MODEL_CONTEXT_EXCEEDED", "TAVERN_PROVIDER_REQUEST_TOO_LARGE"}
        event = "completed" if has_actual_usage else "unknown" if uncertain else "rejected" if rejected else "not_submitted"
        if no_delivery:
            event = "rejected"
        try:
            applied = store.apply(user.id, request_id, event, **({"usage": usage, "content": None} if has_actual_usage else {}), error_code=code)
            billing = billing_fields(applied["request"])
        except Exception:
            raise TavernPlatformError("TAVERN_DATABASE_UNKNOWN", "请求或退款结果暂未确认，请保留请求编号查询，不要重复发送。", 503, True,
                                      _unknown(request_id, reserved), usage=usage) from None
        message = getattr(error, "message", "对话结果暂未确认，请查询请求记录。")
        if no_delivery:
            uncertain = billing["status"] != "refunded"
            message = ("未收到模型回复，账单状态待确认，请查询原请求。" if uncertain
                       else "未收到模型回复，预留积分已退回。请稍后再试。")
        if has_actual_usage:
            uncertain = billing["status"] not in {"settled", "refunded"}
            message = ("对话服务未返回有效文字，已按实际 Token 用量自动结算，无需手动核对账单。" if billing["status"] == "settled"
                       else "对话服务未返回有效文字；原请求积分已退回，可查看账单明细。" if billing["status"] == "refunded"
                       else "对话服务未返回有效文字，实际用量已保留；账单暂未确认，请查询原请求，不要重复发送。")
        raise TavernPlatformError(code, message, getattr(error, "status", 502), uncertain, billing, usage=usage) from None
    try:
        applied = store.apply(user.id, request_id, "completed", result["usage"], result["content"])
        billing = billing_fields(applied["request"])
        balance = applied.get("balance")
    except Exception:
        # Keep the already received reply; a failed settlement is never a refund.
        billing, balance = _unknown(request_id, reserved), None
    return {"success": True, "content": result["content"], "usage": clean_usage(result["usage"]),
            "billing": billing, "request_id": request_id, "billing_mode": "platform",
            "streaming": streaming and result.get("streaming", False),
            "charged_credits": billing["charged_credits"], "credit_balance": balance}


def register_platform_routes(bp, server):
    def check_origin():
        origin = request.headers.get("Origin")
        if (origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}
                or request.headers.get("Sec-Fetch-Site") == "cross-site"):
            raise TavernPlatformError("TAVERN_ORIGIN_FORBIDDEN", "请求来源不受支持。", 403)

    @bp.get("/requests")
    @bp.get("/requests/<request_id>")
    def requests_list(request_id=None):
        check_origin()
        user = _authenticated(server)
        _rate(server, "tavern-request-query", user.id, 60)
        value = TavernStore().get(user.id, normalize_request_id(request_id) if request_id else None)
        records = [public_request(row, reply_limit=MAX_REPLY_BYTES if request_id else LIST_REPLY_BYTES)
                   for row in value.get("requests", [])[:50]]
        if request_id and not records:
            raise TavernPlatformError("TAVERN_NOT_FOUND", "未找到本人的对话请求。", 404)
        # A detail response has both aliases for legacy clients. Keep long
        # replies only on the detail to avoid doubling the response size.
        detail = records[0] if request_id else None
        if detail and len((detail["content"] or "").encode("utf-8")) > LIST_REPLY_BYTES:
            records = [{**detail, "content": None}]
        return tavern_json({"success": True, "request": detail, "requests": records,
                            "credit_balance": value.get("balance")})

    @bp.get("/admin/overview")
    def admin_overview():
        check_origin()
        actor = _authenticated(server, admin=True)
        if request.args.get("scope") == "all":
            if any(key != "scope" for key in application_query()):
                raise TavernPlatformError("TAVERN_INVALID_INPUT", "累计统计不接受日期或用户筛选。", 400)
            _rate(server, "tavern-admin-overview", actor.id, 30)
            value = TavernStore().rpc("admin_tavern_totals", {"p_actor_id": actor.id})
            stats = value.get("stats", {})
            fields = ("requests", "users", "chat", "summary", "assist", "credits_spent")
            return jsonify(success=True, scope="all", stats={key: stats.get(key) for key in fields})
        days = request.args.get("days", "30")
        if days not in {"7", "30", "90"}:
            raise TavernPlatformError("TAVERN_INVALID_INPUT", "请选择近7、30或90天。", 400)
        _rate(server, "tavern-admin-overview", actor.id, 30)
        value = TavernStore().rpc("admin_tavern_overview", {"p_actor_id": actor.id, "p_days": int(days)})
        return jsonify(success=True, days=value.get("days"), since=value.get("since"), stats=value.get("stats", {}),
                       requests=[public_request(row, admin=True) for row in value.get("requests", [])[:50]])

    @bp.get("/admin/requests")
    def admin_requests():
        check_origin()
        actor = _authenticated(server, admin=True)
        _rate(server, "tavern-admin-query", actor.id, 60)
        value = TavernStore().rpc("list_tavern_billing_reviews", {"p_actor_id": actor.id})
        return jsonify(success=True, requests=[public_request(row, admin=True) for row in value.get("requests", [])[:50]])

    @bp.post("/admin/requests/<request_id>/resolve")
    def admin_resolve(request_id):
        check_origin()
        actor = _authenticated(server, admin=True)
        _rate(server, "tavern-admin-resolve", actor.id, 20)
        if request.content_length and request.content_length > 8192:
            raise TavernPlatformError("TAVERN_INVALID_INPUT", "核对数据过大。", 413)
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or set(data) - {"user_id", "action", "usage", "reason"}:
            raise TavernPlatformError("TAVERN_INVALID_INPUT", "核对参数无效。", 400)
        reason = data.get("reason")
        action = data.get("action")
        if (not isinstance(reason, str) or not 5 <= len(reason.strip()) <= 500
                or any(ord(char) < 32 and char not in "\n\r\t" or ord(char) == 127 for char in reason)
                or not isinstance(action, str) or action not in {"refund", "settle"}):
            raise TavernPlatformError("TAVERN_INVALID_INPUT", "请填写5–500字的核对原因，并选择退款或结算。", 400)
        usage = clean_usage(data.get("usage")) if action == "settle" else None
        # SQL looks up the original model and price snapshot under lock.
        if action == "settle" and not any(quote_tavern_credits(model, usage) is not None for model in TAVERN_MODELS):
            raise TavernPlatformError("TAVERN_INVALID_USAGE", "请填写可信且完整一致的实际输入、输出、总计和缓存用量。", 400)
        value = TavernStore().rpc("resolve_tavern_request", {
            "p_actor_id": actor.id, "p_user_id": normalize_request_id(data.get("user_id")),
            "p_request_id": normalize_request_id(request_id), "p_action": action,
            "p_usage": usage, "p_reason": reason.strip(),
        })
        return jsonify(success=True, request=public_request(value["request"], admin=True), credit_balance=value.get("balance"))
