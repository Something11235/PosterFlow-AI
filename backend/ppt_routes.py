"""Authenticated BuyToken presentation generation, editing, chat and recovery."""
import hashlib
import json
import logging
import os
import time
import uuid
from decimal import Decimal

from flask import Blueprint, Response, jsonify, request

try:
    from backend import chat_search
    from backend.context_tokens import count_tokens
    from backend.supplier_prices import supplier_prices
    from backend.ppt_document import MAX_PAGES, MAX_REPLY_BYTES, InvalidDocument, compact, output_limit, prepare, result_document
    from backend.ppt_preview import PptPreview
    from backend.supabase_service import SupabaseError, SupabaseGateway
    from backend.tavern_platform import DEFAULT_ENDPOINT
    from backend.tavern_pricing import CLAUDE_CONTEXT_LIMIT, CLAUDE_MODEL
    from backend.tavern_routes import TavernError, normalize_usage, provider_reply, stream_with_fallback, validate_endpoint
    from backend.tavern_stream import map_deltas, run_without_deltas, stream_response
    from backend.token_meter import BudgetExhausted, BudgetUnavailable, TokenMeter
except ModuleNotFoundError:
    import chat_search
    from context_tokens import count_tokens
    from supplier_prices import supplier_prices
    from ppt_document import MAX_PAGES, MAX_REPLY_BYTES, InvalidDocument, compact, output_limit, prepare, result_document
    from ppt_preview import PptPreview
    from supabase_service import SupabaseError, SupabaseGateway
    from tavern_platform import DEFAULT_ENDPOINT
    from tavern_pricing import CLAUDE_CONTEXT_LIMIT, CLAUDE_MODEL
    from tavern_routes import TavernError, normalize_usage, provider_reply, stream_with_fallback, validate_endpoint
    from tavern_stream import map_deltas, run_without_deltas, stream_response
    from token_meter import BudgetExhausted, BudgetUnavailable, TokenMeter


DEFAULT_MODEL = "gpt-6.3-astra"
# One deadline per step including protocol negotiation. Keep time for
# settlement within the 12-minute queue lease and function duration.
PPT_DEADLINE_SECONDS = 600
MAX_PROVIDER_BYTES = 8 * 1024 * 1024  # Per upstream SSE event or JSON response.
MAX_REQUEST_BYTES = 512_000
CLAUDE_REQUEST_BYTES = 4_300_000
SYSTEM_RESERVE = 128
MESSAGE_TOKENS = 8
# Supplier RMB per million: ordinary input, output, read, 5-minute and 1-hour writes.
MODELS = {
    DEFAULT_MODEL: ("GPT-6.3 Astra", "1.6", "8", "0.08", "2"),
    "gpt-6.2-sol": ("GPT-6.2 Sol", "0.8", "4", "0.04", "1"),
    CLAUDE_MODEL: ("Claude Opus 5.6", "4", "20", "0.2", "5", "8"),
    "deepseek-v4.1-flash": ("DeepSeek 4.1 Flash", "0.8", "3.2", "0.016"),
}
MESSAGES = {
    "INSUFFICIENT_CREDITS": (409, "积分不足，无法开始本次 PPT 任务。"),
    "PPT_BALANCE_EXHAUSTED": (200, "积分不足，已停止生成 PPT，本步未扣费。"),
    "PPT_BUDGET_UNAVAILABLE": (200, "暂时无法核对账户积分，已停止生成 PPT，本步未扣费。"),
    "ACCOUNT_FROZEN": (403, "当前账户不可用。"),
    "EMAIL_UNVERIFIED": (403, "请先完成邮箱验证。"),
    "PPT_NOT_FOUND": (404, "未找到本账户的这项 PPT 任务。"),
    "PPT_REQUEST_CONFLICT": (409, "这个编号已用于另一项 PPT 请求，请查看原任务。"),
    "PPT_INPUT_INVALID": (400, "请求参数无效，请检查模型、主题或选区。"),
    "PPT_PENDING_LIMIT": (429, "已有三项 PPT 任务处理中，请稍后查看结果。"),
    "PPT_MODEL_UNAVAILABLE": (503, "此 PPT 模型暂未配置，请联系站主开通。"),
    "PPT_DATABASE_UNAVAILABLE": (503, "暂时无法确认 PPT 任务状态，请保留当前任务并查询原编号。"),
    "PPT_RESULT_INVALID": (200, "模型未返回可用结果，本步未扣费。"),
    "PPT_PROVIDER_REJECTED": (200, "模型服务商未接受本次请求，本步未扣费。"),
    "PPT_PROVIDER_UNREACHABLE": (200, "暂时无法连接模型服务商，本步未扣费。"),
    "PPT_PROVIDER_TIMEOUT": (200, "本次模型请求超时，本步未扣费。"),
    "PPT_PROVIDER_UNAVAILABLE": (200, "模型服务商暂时无法提供该模型，本步未扣费。"),
    "PPT_RESULT_UNAVAILABLE": (200, "未收到可交付的模型结果，本步未扣费。"),
    "PPT_RESULT_EXPIRED": (200, "原任务超时，本步未扣费。"),
    "PPT_USAGE_UNCONFIRMED": (200, "服务商用量未能核实，本步未扣费。"),
}


class PptError(Exception):
    def __init__(self, code, message=None, status=None):
        default_status, default_message = MESSAGES[code]
        self.code = code
        self.status = status or default_status
        self.message = message or default_message
        super().__init__(self.message)


def model_settings(model):
    group_key = "PLATFORM_PPT_DEEPSEEK_API_KEY" if model == "deepseek-v4.1-flash" else "PLATFORM_PPT_GPT_API_KEY"
    key = os.getenv("PLATFORM_PPT_API_KEY", "").strip() or os.getenv(group_key, "").strip()
    endpoint = os.getenv("PLATFORM_PPT_API_ENDPOINT", "").strip() or DEFAULT_ENDPOINT
    if not key or len(key) > 4096 or not all(33 <= ord(c) <= 126 for c in key):
        raise PptError("PPT_MODEL_UNAVAILABLE")
    try:
        validate_endpoint(endpoint)
    except TavernError:
        raise PptError("PPT_MODEL_UNAVAILABLE") from None
    return endpoint, key


def catalog(scope="ppt"):
    models = []
    prices = supplier_prices().get(scope, {})
    for model, (label, *rates) in MODELS.items():
        costs = dict(zip(("input", "output", "cache_read", "cache_write", "cache_write_1h"), map(Decimal, rates)))
        if model in prices:
            costs = {k: Decimal(str(v)) / 15 for k, v in prices[model].items()}
        models.append({"id": model, "label": label,
                       "cost_rmb_per_million": {k: float(v) for k, v in costs.items()},
                       "credits_per_million": {k: float(v*15) for k, v in costs.items()}})
        if scope == "ppt":
            models[-1]["output_limit"] = output_limit(model)
            if model == CLAUDE_MODEL:
                models[-1]["input_limit"] = CLAUDE_CONTEXT_LIMIT
    return {"default_model": DEFAULT_MODEL, "models": models, "max_pages": MAX_PAGES, "pricing_version": 1}


def request_id(value):
    try:
        if isinstance(value, str):
            return str(uuid.UUID(value))
    except ValueError:
        pass
    raise PptError("PPT_INPUT_INVALID", "任务编号无效。")


def rpc(name, params):
    try:
        result = SupabaseGateway().rpc(name, params)
    except SupabaseError:
        raise PptError("PPT_DATABASE_UNAVAILABLE") from None
    if not isinstance(result, dict) or result.get("ok") is not True or not isinstance(result.get("request"), dict):
        code = result.get("code") if isinstance(result, dict) else None
        raise PptError(code if isinstance(code, str) and code in MESSAGES else "PPT_DATABASE_UNAVAILABLE")
    return result


def public_record(record):
    payload = dict(record)
    code = payload.pop("error_code", None)
    if code in MESSAGES:
        field = "note" if payload.get("status") == "succeeded" else "error"
        payload[field] = {"code": code, "message": MESSAGES[code][1]}
    return payload


def public_result(record):
    return json_record(public_record(record))


def json_record(record):
    # Avoid re-escaping multibyte text on non-streaming responses and recovery.
    return Response(compact(record), status=202 if record.get("status") == "processing" else 200,
                    mimetype="application/json")


def ppt_usage(raw):
    usage = normalize_usage(raw)
    details = raw.get("prompt_tokens_details") if isinstance(raw, dict) else None
    if not isinstance(details, dict) or details.get("cache_write_tokens") is None:
        return usage
    written = details["cache_write_tokens"]
    incoming, cached = usage["input_tokens"], usage["cache_read_tokens"]
    if type(written) is not int or incoming is None or written < 0 or written > incoming - (cached or 0):
        usage["status"] = "invalid"
    else:
        usage["cache_write_tokens"] = written
    return usage


def provider_events(endpoint, key, body, deadline, streaming, kind, meter=None, input_tokens=None):
    search = bool(body.get("web_search"))
    if search:
        body = chat_search.options(body, None)
    if meter is not None:
        body = meter.start(body["model"], body, input_tokens=input_tokens)

    def invoke(options):
        protocol = ({"responses_reader": chat_search.read_response} if search else
                    {"model_fallback": True, "structured": kind != "chat"})
        return provider_reply(endpoint, key, options, deadline, usage_reader=ppt_usage, meter=meter, platform=True,
                              incremental_chat=True, max_chars=MAX_REPLY_BYTES,
                              max_response_bytes=MAX_PROVIDER_BYTES, **protocol)

    if not streaming and meter is None:
        return (yield from invoke(body))
    stream = stream_with_fallback(invoke, body, responses=search)
    if meter is not None:
        stream = meter.watch(stream)
    # Tool progress can include unverified text. Wait for the final record
    # with verified sources before exposing any search-assisted output.
    preview = PptPreview(kind) if streaming and kind in ("outline", "page", "original_edit") and not search else None
    last_heartbeat = time.monotonic()

    def events(fragment):
        nonlocal last_heartbeat
        if fragment is None or time.monotonic() - last_heartbeat >= 10:
            last_heartbeat = time.monotonic()
            yield {"type": "heartbeat"}
        if fragment and preview is not None:
            yield from preview.feed(fragment)

    return (yield from map_deltas(stream, events if streaming else None))


def input_estimates(model, messages, search):
    """Return the context bound and optional prompt estimate for the balance check."""
    if model == CLAUDE_MODEL:
        # Unused room for system messages and search is not prompt content.
        # Counting it against the balance would block short, affordable tasks.
        prompt = sum(count_tokens(model, m["content"]) + MESSAGE_TOKENS for m in messages)
        bound = prompt + SYSTEM_RESERVE + (chat_search.SEARCH_BOUND if search else 0)
        if bound > CLAUDE_CONTEXT_LIMIT:
            note = f"（含联网搜索预留的 {chat_search.SEARCH_BOUND:,} Token）" if search else ""
            raise InvalidDocument(f"PPT 输入预计 {bound:,} Token{note}，超过 {CLAUDE_CONTEXT_LIMIT:,} Token 上限，请减少资料或缩短对话。")
        return bound, prompt
    bound = 1024 + sum(len(m["content"].encode()) + len(m["role"]) + 64 for m in messages)
    return (min(bound + chat_search.SEARCH_BOUND, 250000) if search else bound), None


def run_request(kind, user_id, payload, streaming=False):
    rid = request_id(payload.get("request_id"))
    model = payload.get("model", DEFAULT_MODEL)
    if not isinstance(model, str) or model not in MODELS:
        raise PptError("PPT_INPUT_INVALID", "请选择可用的 PPT 模型。")
    try:
        messages, output_bound, original, selected = prepare(kind, payload)
        field = {"chat": "message", "edit": "instruction", "outline": "topic", "generate": "topic"}.get(kind)
        search = model in (DEFAULT_MODEL, "gpt-6.2-sol", CLAUDE_MODEL) and field and chat_search.requested(payload.get(field))
        input_bound, input_tokens = input_estimates(model, messages, search)
        # Hash the client operation, not deploy-specific prompts, so a retry across
        # releases still recovers the first recorded request.
        fingerprint = hashlib.sha256(compact(payload).encode("utf-8")).hexdigest()
    except (InvalidDocument, ValueError, RecursionError, UnicodeError) as error:
        raise PptError("PPT_INPUT_INVALID", str(error) if isinstance(error, InvalidDocument) else None) from None
    endpoint, key = model_settings(model)
    ids = {"p_user_id": str(user_id), "p_request_id": rid}
    reply = rpc("begin_ppt_request", {**ids, "p_kind": kind, "p_model": model, "p_fingerprint": fingerprint,
                                       "p_input_bound": input_bound, "p_output_bound": output_bound})
    if reply.get("leader") is not True:
        return public_result(reply["request"])
    body = {"model": model, "messages": messages, "stream": False,
            "max_tokens" if model == "deepseek-v4.1-flash" else "max_completion_tokens": output_bound}
    if search:
        body.update(web_search="answer", reasoning_effort="low")
    if kind != "chat":
        body["response_format"] = {"type": "json_object"}
    work = finish_request(ids, kind, payload, original, selected, endpoint, key, body, streaming, reply.get("meter"),
                          input_tokens=input_tokens)
    if streaming:
        def stream_error(error):
            error = error if isinstance(error, PptError) else PptError("PPT_DATABASE_UNAVAILABLE")
            return {"error": {"code": error.code, "message": error.message}, "status": error.status}
        return stream_response(work, stream_error, finish_on_disconnect=True,
                               delta_packet=lambda event: event, result_packet=lambda record: {"type": "result", "data": record})
    return json_record(run_without_deltas(work))


def finish_request(ids, kind, payload, original, selected, endpoint, key, body, streaming, meter_data=None, input_tokens=None):
    deadline = time.monotonic() + PPT_DEADLINE_SECONDS
    if streaming:
        yield {"type": "start"}
    usage, document, error_code = None, None, None
    diagnostic = None
    try:
        preview_kind = kind
        if kind == "page" and "motion_only" in payload:
            preview_kind = "motion_only"
        elif kind == "page" and "original_edit" in payload:
            preview_kind = "original_edit"
        meter = TokenMeter("ppt", ids["p_user_id"], ids["p_request_id"], meter_data) if meter_data is not None else None
        answer = yield from provider_events(endpoint, key, body, deadline, streaming, preview_kind, meter, input_tokens)
        usage = answer["usage"]
        if meter is not None and meter.limited and answer.get("finish_reason") == "length":
            raise BudgetExhausted(usage)
        if kind == "chat" and answer.get("sources") and answer.get("content"):
            answer["content"] += "\n\n联网来源\n" + "\n".join(s["url"] for s in answer["sources"][:3])
        if answer.get("finish_reason") == "content_filter":
            raise InvalidDocument("服务商明确拒绝输出本次内容，未能交付演示稿结果。")
        try:
            document = result_document(kind, answer["content"], payload.get("page_count", 6), original, selected)
        except (ValueError, TypeError, KeyError, RecursionError):
            if answer.get("finish_reason") == "length":
                raise InvalidDocument("模型达到输出 Token 上限，返回内容未通过演示稿校验。") from None
            raise
    except BudgetExhausted as error:
        usage = error.usage
        error_code = "PPT_BALANCE_EXHAUSTED"
    except BudgetUnavailable:
        error_code = "PPT_BUDGET_UNAVAILABLE"
    except TavernError as error:
        usage = error.usage
        if error.code in ("TAVERN_RESPONSE_INVALID", "TAVERN_EVENT_TOO_LARGE"):
            error_code = "PPT_RESULT_INVALID"
            diagnostic = "服务商响应未通过读取或有效文字校验。"
        elif error.code == "TAVERN_MODEL_TIMEOUT" or time.monotonic() >= deadline:
            error_code = "PPT_PROVIDER_TIMEOUT"
        elif error.code == "TAVERN_MODEL_UNAVAILABLE":
            error_code = "PPT_PROVIDER_UNAVAILABLE"
        elif error.code in ("TAVERN_DNS_BUSY", "TAVERN_DNS_UNAVAILABLE", "TAVERN_CONNECTION_FAILED"):
            error_code = "PPT_PROVIDER_UNREACHABLE"
        else:
            error_code = "PPT_RESULT_UNAVAILABLE" if error.uncertain else "PPT_PROVIDER_REJECTED"
    except InvalidDocument as error:
        error_code = "PPT_RESULT_INVALID"
        # The document validators construct these messages from rule labels and counts only.
        diagnostic = str(error)
    except json.JSONDecodeError as error:
        error_code = "PPT_RESULT_INVALID"
        diagnostic = f"JSON 解析失败，第 {error.lineno} 行、第 {error.colno} 列。"
    except (ValueError, RecursionError, TypeError, KeyError) as error:
        error_code = "PPT_RESULT_INVALID"
        diagnostic = f"处理模型结果时出现未分类的 {type(error).__name__}。"
    finish = {**ids, "p_result": document, "p_usage": usage, "p_error_code": error_code}
    if diagnostic:
        finish["p_diagnostic"] = diagnostic
        logging.getLogger(__name__).warning("PPT result invalid request=%s kind=%s detail=%s",
                                            ids["p_request_id"], kind, diagnostic)
    try:
        settled = rpc("finish_ppt_request", finish)
    except PptError as error:
        if error.code != "PPT_DATABASE_UNAVAILABLE":
            raise
        # A lost DB response is safe to retry, unlike the paid model request.
        settled = rpc("finish_ppt_request", finish)
    return public_record(settled["request"])


def create_ppt_blueprint(server):
    bp = Blueprint("ppt", __name__, url_prefix="/api/ppt")

    @bp.after_request
    def private_response(response):
        cache = "private, no-store"
        response.headers["Cache-Control"] = cache + ", no-transform" if response.mimetype == "application/x-ndjson" else cache
        return response

    @bp.errorhandler(PptError)
    @bp.errorhandler(server.ProviderError)
    def error_response(error):
        return jsonify(error={"code": error.code, "message": error.message},
                       code=error.code, message=error.message), error.status

    @bp.get("/config")
    def configure():
        return jsonify(catalog())

    @bp.get("/requests/<rid>")
    def recover(rid):
        user = server.require_authenticated_user()
        reply = rpc("read_ppt_request", {"p_user_id": str(user.id), "p_request_id": request_id(rid)})
        return public_result(reply["request"])

    def submit(kind):
        origin = request.headers.get("Origin")
        if (origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}
                or request.headers.get("Sec-Fetch-Site") == "cross-site"):
            raise PptError("PPT_INPUT_INVALID", "请求来源不受支持。", 403)
        user = server.require_authenticated_user()
        server.enforce_rate_limit("ppt-submit", str(user.id), 30, 60)
        body_size = request.content_length if request.content_length is not None else len(request.get_data())
        if body_size > CLAUDE_REQUEST_BYTES:
            raise PptError("PPT_INPUT_INVALID", "PPT 请求超过 4.3 MB，请减少参考资料或对话历史。", 413)
        try:
            data = request.get_json(silent=True)
        except (RecursionError, ValueError):
            data = None
        if body_size > MAX_REQUEST_BYTES and (not isinstance(data, dict) or data.get("model") != CLAUDE_MODEL):
            raise PptError("PPT_INPUT_INVALID", "请求过大，请减少参考资料。", 413)
        if not isinstance(data, dict):
            raise PptError("PPT_INPUT_INVALID")
        streaming = request.accept_mimetypes["application/x-ndjson"] > 0 and (
            "application/x-ndjson" in request.headers.get("Accept", "").lower())
        return run_request(kind, user.id, data, streaming=streaming)

    @bp.post("/outline")
    def outline():
        return submit("outline")

    @bp.post("/page")
    def page():
        return submit("page")

    @bp.post("/generate")
    def generate():
        return submit("generate")

    @bp.post("/edit")
    def edit():
        return submit("edit")

    @bp.post("/chat")
    def chat():
        return submit("chat")

    return bp
