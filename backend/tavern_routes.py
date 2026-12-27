"""Role chat with isolated own-key transport and durable platform billing."""
import hashlib
import http.client
import ipaddress
import json
import math
import re
import socket
import ssl
import threading
import time
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from urllib.parse import quote, unquote, urlsplit

from flask import Blueprint, Response, jsonify, request
from werkzeug.exceptions import RequestEntityTooLarge

try:
    from backend.music_provider import safe_media_url
    from backend.tavern_pricing import CLAUDE_CONTEXT_LIMIT, CLAUDE_MODEL, get_tavern_pricing, TAVERN_MODELS
    from backend import chat_search
    from backend.tavern_stream import StreamEventTooLarge, completion_deltas, run_without_deltas, sse_data, stream_response, tavern_json
    from backend.tavern_platform import (MAX_REPLY_BYTES, TavernPlatformError, clean_usage, platform_available, platform_chat, platform_settings,
                                         register_platform_routes)
    from backend.supabase_service import SupabaseError
except ModuleNotFoundError:
    from music_provider import safe_media_url
    from tavern_pricing import CLAUDE_CONTEXT_LIMIT, CLAUDE_MODEL, get_tavern_pricing, TAVERN_MODELS
    import chat_search
    from tavern_stream import StreamEventTooLarge, completion_deltas, run_without_deltas, sse_data, stream_response, tavern_json
    from tavern_platform import (MAX_REPLY_BYTES, TavernPlatformError, clean_usage, platform_available, platform_chat, platform_settings,
                                 register_platform_routes)
    from supabase_service import SupabaseError


DEFAULT_MODEL = "deepseek-v4.1-flash"
DEFAULT_ENDPOINT = "https://api.buytoken.work/v1/chat/completions"
REQUEST_SECONDS = 600
OUTPUT_LIMIT = 393216
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
TAVERN_MAX_RESPONSE_BYTES = 8 * 1024 * 1024
# These options apply only to tavern calls. Canvas and PPT share the transport.
TAVERN_LIMITS = dict(max_content_bytes=MAX_REPLY_BYTES, max_response_bytes=TAVERN_MAX_RESPONSE_BYTES, incremental_chat=True)
MAX_SAFE_TOKENS = 2 ** 53 - 1
IMPORT_JSON_BYTES = 1024 * 1024
IMPORT_PNG_BYTES = 8 * 1024 * 1024
IMPORT_SECONDS = 45
PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
CHUB_HOSTS = frozenset(("chub.ai", "www.chub.ai", "characterhub.org", "www.characterhub.org"))
_DNS_WORKERS = ThreadPoolExecutor(max_workers=4, thread_name_prefix="tavern-dns")
_DNS_SLOTS = threading.BoundedSemaphore(4)


class TavernError(Exception):
    def __init__(self, code, message, status=400, uncertain=False, *, usage=None):
        super().__init__(message)
        self.code, self.message, self.status, self.uncertain = code, message, status, uncertain
        self.usage = clean_usage(usage)


def normalize_usage(raw):
    """Keep only actual, consistent provider counts. Never estimate from text."""
    result = dict.fromkeys(("input_tokens", "output_tokens", "total_tokens", "cache_read_tokens",
                            "cache_miss_tokens", "reasoning_tokens"))
    if raw is None:
        return {"status": "missing", **result}
    if not isinstance(raw, dict):
        return {"status": "invalid", **result}
    invalid = False

    def count(source, name):
        nonlocal invalid
        value = source.get(name)
        if value is None:
            return None
        # JSON numbers may spell integral values as 12.0; bool is never a count.
        if type(value) in (int, float) and 0 <= value <= MAX_SAFE_TOKENS and value == int(value):
            return int(value)
        invalid = True
        return None

    def details(name):
        nonlocal invalid
        value = raw.get(name)
        if value is None:
            return {}
        if isinstance(value, dict):
            return value
        invalid = True
        return {}

    result["input_tokens"] = count(raw, "prompt_tokens")
    result["output_tokens"] = count(raw, "completion_tokens")
    result["total_tokens"] = count(raw, "total_tokens")
    deepseek_cache = count(raw, "prompt_cache_hit_tokens")
    openai_cache = count(details("prompt_tokens_details"), "cached_tokens")
    if deepseek_cache is not None and openai_cache is not None and deepseek_cache != openai_cache:
        invalid = True
    else:
        result["cache_read_tokens"] = deepseek_cache if deepseek_cache is not None else openai_cache
    result["cache_miss_tokens"] = count(raw, "prompt_cache_miss_tokens")
    result["reasoning_tokens"] = count(details("completion_tokens_details"), "reasoning_tokens")

    incoming, outgoing, total = result["input_tokens"], result["output_tokens"], result["total_tokens"]
    if incoming is not None and outgoing is not None:
        combined = incoming + outgoing
        if combined > MAX_SAFE_TOKENS:
            result["total_tokens"] = None
            invalid = True
        elif raw.get("total_tokens") is None:
            result["total_tokens"] = combined
        elif total is not None and total != combined:
            result["total_tokens"] = None
            invalid = True
    elif total is not None and any(value is not None and value > total for value in (incoming, outgoing)):
        result["total_tokens"] = None
        invalid = True

    if incoming is not None:
        for field in ("cache_read_tokens", "cache_miss_tokens"):
            if result[field] is not None and result[field] > incoming:
                result[field] = None
                invalid = True
        cached, missed = result["cache_read_tokens"], result["cache_miss_tokens"]
        if cached is not None and missed is not None and cached + missed != incoming:
            result["cache_read_tokens"] = result["cache_miss_tokens"] = None
            invalid = True
    if outgoing is not None and result["reasoning_tokens"] is not None and result["reasoning_tokens"] > outgoing:
        result["reasoning_tokens"] = None
        invalid = True

    known = any(value is not None for value in result.values())
    complete = all(result[name] is not None for name in ("input_tokens", "output_tokens", "total_tokens"))
    status = ("confirmed" if complete and not invalid else "partial") if known else ("invalid" if invalid else "missing")
    return {"status": status, **result}


def build_chat_request(data):
    if not isinstance(data, dict):
        raise TavernError("TAVERN_INVALID_INPUT", "对话请求格式无效。")
    if set(data) - {"billing_mode", "model", "messages", "temperature", "max_tokens"}:
        raise TavernError("TAVERN_INVALID_INPUT", "对话请求包含不支持的参数。")
    model = data.get("model", DEFAULT_MODEL)
    if not isinstance(model, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}", model):
        raise TavernError("TAVERN_INVALID_MODEL", "请填写有效的对话模型标识。")
    messages = data.get("messages")
    if not isinstance(messages, list) or not messages:
        raise TavernError("TAVERN_INVALID_INPUT", "请至少发送一条消息。")
    for index, message in enumerate(messages):
        if not isinstance(message, dict) or set(message) != {"role", "content"}:
            raise TavernError("TAVERN_INVALID_INPUT", "消息须仅包含角色和文字内容。")
        role, content = message["role"], message["content"]
        if role not in ("system", "user", "assistant") or role == "system" and index != 0:
            raise TavernError("TAVERN_INVALID_INPUT", "消息角色或排列无效。")
        if not isinstance(content, str) or not content.strip():
            raise TavernError("TAVERN_INVALID_INPUT", "每条消息都需要非空的文字内容。")
        try:
            content.encode("utf-8")
        except UnicodeError:
            raise TavernError("TAVERN_INVALID_INPUT", "消息包含无效的文字编码。") from None
    if messages[-1]["role"] != "user":
        raise TavernError("TAVERN_INVALID_INPUT", "最后一条消息必须是本轮用户输入。")
    temperature = data.get("temperature", 0.8)
    if type(temperature) not in (int, float) or not 0 <= temperature <= 2 or not math.isfinite(temperature):
        raise TavernError("TAVERN_INVALID_INPUT", "温度须在 0–2 之间。")
    limit = TAVERN_MODELS[model][1] if model in TAVERN_MODELS else OUTPUT_LIMIT
    maximum = data.get("max_tokens", 1024 if data.get("billing_mode") == "own_key" else limit)
    if type(maximum) is not int or not 64 <= maximum <= limit:
        raise TavernError("TAVERN_INVALID_INPUT", f"回复上限须为 64–{limit} 的整数。")
    return {"model": model, "messages": messages, "temperature": temperature,
            "max_tokens": maximum, "stream": False}


def validate_endpoint(value):
    if (not isinstance(value, str) or not value or len(value) > 2048
            or any(char.isspace() or ord(char) < 32 for char in value)
            or "\\" in value or not safe_media_url(value)):
        raise TavernError("TAVERN_ENDPOINT_INVALID", "请填写公网 HTTPS 对话接口完整地址。")
    parsed = urlsplit(value)
    if parsed.query or parsed.fragment or not parsed.path.endswith("/chat/completions"):
        raise TavernError("TAVERN_ENDPOINT_INVALID", "接口须以 /chat/completions 结尾，不能含查询参数或凭据。")
    return parsed


class PinnedConnection(http.client.HTTPSConnection):
    """Connect to the validated IP, while TLS verifies the original hostname."""
    def __init__(self, host, address, timeout):
        super().__init__(host, port=443, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        raw = socket.create_connection((self.address, 443), self.timeout)
        try:
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except Exception:
            raw.close()
            raise


def resolve_public_host(host, timeout=8):
    # Bound resolver waiting as well as its concurrency. A stalled system DNS
    # call may finish later, but it never has credentials or submits a request.
    if not _DNS_SLOTS.acquire(blocking=False):
        raise TavernError("TAVERN_DNS_BUSY", "域名解析暂时繁忙，本次尚未提交，请稍后再试。", 503)
    try:
        future = _DNS_WORKERS.submit(socket.getaddrinfo, host, 443, type=socket.SOCK_STREAM)
    except Exception:
        _DNS_SLOTS.release()
        raise TavernError("TAVERN_DNS_UNAVAILABLE", "暂时无法解析对话服务域名，本次尚未提交。", 502) from None
    future.add_done_callback(lambda _future: _DNS_SLOTS.release())
    try:
        addresses = sorted({item[4][0] for item in future.result(timeout=timeout)})
        if not addresses or any(not ipaddress.ip_address(address).is_global
                                or ipaddress.ip_address(address).is_multicast for address in addresses):
            raise TavernError("TAVERN_ENDPOINT_PRIVATE", "对话接口须指向可公开访问的服务器。")
        return addresses
    except (FutureTimeout, OSError, ValueError):
        future.cancel()
        raise TavernError("TAVERN_DNS_UNAVAILABLE", "暂时无法解析对话服务域名，本次尚未提交。", 502) from None


def model_service_diagnostic(error, status):
    kinds = {error[field].lower() for field in ("code", "type") if isinstance(error.get(field), str)}
    if status == 401 or any(
        word in kind for kind in kinds for word in
        ("policy", "moderation", "safety", "content_filter", "content_block", "authentication", "api_key",
         "permission_denied", "permission_error", "insufficient_permission", "quota", "billing", "balance")
    ):
        return "rejected"
    if kinds & {"model_not_found", "model_unavailable", "model_not_available", "model_not_enabled",
                "model_disabled", "no_available_channel"}:
        return "model_unavailable"
    if status == 403:
        return "rejected"
    if kinds & {"model_timeout", "upstream_timeout", "gateway_timeout", "request_timeout"}:
        return "timeout"
    if kinds & {"model_overloaded", "model_capacity_exceeded", "overloaded_error", "overload",
                "rate_limit_exceeded", "model_rate_limit_exceeded"}:
        return "model_unavailable"
    if status in (408, 500, 502, 503, 504) and kinds and not kinds.issubset({
        "server_error", "internal_server_error", "service_unavailable", "bad_gateway", "gateway_error", "upstream_error",
    }):
        return "rejected"
    return None


def provider_rejection(response, *, model_fallback=False):
    # Error bodies can echo private messages. Inspect a bounded structured
    # diagnostic locally; never send its text to the caller or logs.
    limit = 16 * 1024
    try:
        raw = response.read(limit + 1)
        if not raw or len(raw) > limit:
            return None
        payload = json.loads(raw)
    except (OSError, http.client.HTTPException, ValueError, TypeError, RecursionError):
        return None
    if not isinstance(payload, dict):
        return None
    error = payload.get("error", payload)
    if not isinstance(error, dict):
        return None
    codes = ("context_length_exceeded", "context_window_exceeded", "max_context_length_exceeded",
             "context_limit_exceeded", "prompt_too_long", "input_too_long")
    if any(isinstance(error.get(field), str) and error[field].lower() in codes for field in ("code", "type")):
        return "context"
    message = error.get("message") if isinstance(error.get("message"), str) else ""
    if re.search(
        r"maximum context length (?:is|of)|context (?:window|length) (?:is )?exceeded"
        r"|exceeds? (?:the |this model.s |its )?(?:maximum |model.s )?context (?:window|length)"
        r"|上下文(?:长度|窗口)?(?:已超出|超出限制|超过限制|过长)", message, re.I):
        return "context"
    stream_field = r"""['"`]?(?:stream_options(?:\.include_usage)?|stream)['"`]?"""
    if ((error.get("param") in ("stream", "stream_options", "stream_options.include_usage")
         and error.get("code") in ("unsupported_parameter", "unknown_parameter", "unsupported_value"))
            or re.match(r"^(?:unsupported|unknown|unrecognized|unexpected) (?:request )?(?:argument|parameter|field)\s*:?\s*" + stream_field + r"(?:[\s.:]|$)", message, re.I)
            or re.match("^" + stream_field + r" (?:is not supported|is unsupported|is not allowed)\b", message, re.I)):
        return "stream"
    return model_service_diagnostic(error, response.status) if model_fallback else None


def invalid_reply(usage):
    return TavernError("TAVERN_RESPONSE_INVALID", "对话服务未返回有效文字，请核对服务记录，不要重复发送。", 502, True, usage=usage)


def _transport_limits(body, platform):
    if platform and body.get("model") != DEFAULT_MODEL:
        try:
            from backend.ppt_routes import ppt_usage
        except ModuleNotFoundError:
            from ppt_routes import ppt_usage
        return {**TAVERN_LIMITS, "usage_reader": ppt_usage, "platform": True}
    return TAVERN_LIMITS


def submit_chat(endpoint, key, body, *, platform=False):
    limits = _transport_limits(body, platform)
    return run_without_deltas(provider_reply(endpoint, key, body, time.monotonic() + REQUEST_SECONDS, **limits))


def stream_with_fallback(invoke, body, *, responses=False):
    streaming_body = {**body, "stream": True}
    if not responses:
        streaming_body["stream_options"] = {"include_usage": True}
    try:
        return (yield from invoke(streaming_body))
    except TavernError as error:
        if error.code != "TAVERN_STREAM_UNSUPPORTED":
            raise
    # Only a structured HTTP 400/422 rejection of a streaming parameter gets
    # this compatibility path, under the same reservation and wall-clock limit.
    return (yield from invoke(body))


def stream_chat(endpoint, key, body, *, meter=None, platform=False):
    deadline = time.monotonic() + REQUEST_SECONDS
    limits = _transport_limits(body, platform or meter is not None)
    return stream_with_fallback(lambda options: provider_reply(endpoint, key, options, deadline, meter=meter, **limits), body)


def provider_reply(endpoint, key, body, deadline, *, usage_reader=None, model_fallback=False, structured=False,
                   incremental_chat=False, responses_reader=None, max_chars=65536, meter=None,
                   max_response_bytes=MAX_RESPONSE_BYTES, max_content_bytes=None, stop_monitor=None, platform=False):
    # Never reinterpret an arbitrary user endpoint just because its model
    # label happens to match the platform catalog.
    if platform and body.get("model") == CLAUDE_MODEL:
        try:
            from backend.anthropic_messages import anthropic_reply
        except ModuleNotFoundError:
            from anthropic_messages import anthropic_reply
        return (yield from anthropic_reply(
            endpoint, key, body, deadline, model_fallback=model_fallback, structured=structured,
            responses_reader=responses_reader, max_chars=max_chars, meter=meter,
            max_response_bytes=max_response_bytes, max_content_bytes=max_content_bytes, stop_monitor=stop_monitor))
    read_usage = usage_reader or normalize_usage
    metered_tavern = getattr(meter, "ids", {}).get("p_scope") == "tavern"
    sse = False
    parsed = validate_endpoint(endpoint)
    if responses_reader:
        parsed = parsed._replace(path=parsed.path.removesuffix("/chat/completions") + "/responses")
    def remaining():
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError()
        return seconds

    def gateway_error(response, transport):
        # Never log/forward the body. Unknown or incomplete envelopes can
        # contain a result or billing data, so keep them pending for review.
        error = TavernError(f"TAVERN_UPSTREAM_HTTP_{response.status}", "上游服务暂时不可用。", 502, True)
        limit = 16 * 1024
        try:
            transport.settimeout(min(5, remaining()))
            raw = response.read(limit + 1)
            unread = getattr(response, "length", None)
            if len(raw) > limit or (isinstance(unread, int) and unread > 0):
                return error
            if raw.strip().lower() in (b"", b"bad gateway", b"service unavailable", b"gateway timeout"):
                error.no_delivery = True
                return error
            envelope = json.loads(raw)
        except (OSError, http.client.HTTPException, ValueError, TypeError, RecursionError):
            return error
        if not isinstance(envelope, dict):
            return error
        detail = envelope.get("error")
        if "usage" in envelope:
            error.usage = read_usage(envelope["usage"])
        elif isinstance(detail, dict) and "usage" in detail:
            error.usage = read_usage(detail["usage"])
        elif detail and envelope.keys() <= {"error", "request_id"} and isinstance(envelope.get("request_id", ""), str):
            fields = {"code", "type", "status", "param", "message", "request_id"}
            if isinstance(detail, str) or (isinstance(detail, dict) and detail.keys() <= fields
                                           and all(v is None or isinstance(v, (str, int)) for v in detail.values())):
                error.no_delivery = True
        return error

    try:
        host = parsed.hostname.encode("idna").decode("ascii")
        addresses = resolve_public_host(host, timeout=min(8, remaining()))
    except (socket.gaierror, TimeoutError, UnicodeError, ValueError):
        raise TavernError("TAVERN_DNS_UNAVAILABLE", "暂时无法解析对话服务域名，本次尚未提交。", 502) from None

    connection, watchdog, started = None, None, False
    try:
        # TCP and the TLS handshake each use this timeout before the watchdog starts.
        connection = PinnedConnection(host, addresses[0], min(8, remaining() / 2))
        connection.connect()
        transport = connection.sock
        # read timeout alone can be defeated by slow HTTP headers/chunk framing.
        # Shutdown interrupts the underlying socket even while http.client is
        # inside a buffered read; this timer does no business work after return.
        def close_at_deadline():
            try:
                transport.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        watchdog = threading.Timer(remaining(), close_at_deadline)
        watchdog.daemon = True
        watchdog.start()
        if stop_monitor:
            stop_monitor.bind(close_at_deadline)
            if stop_monitor.requested:
                raise TavernError("TAVERN_CANCELLED", "已停止生成。", 409)
        transport.settimeout(remaining())
        started = True
        connection.request("POST", parsed.path, body=json.dumps(body, ensure_ascii=False).encode("utf-8"),
                           headers={"Authorization": "Bearer " + key, "Content-Type": "application/json",
                                    "Accept": "text/event-stream, application/json" if body["stream"] else "application/json",
                                    "Accept-Encoding": "identity"})
        transport.settimeout(remaining())
        try:
            response = connection.getresponse()
        except (TimeoutError, ConnectionResetError):
            if not metered_tavern:
                raise
            # No response headers reached us. This does not prove that the
            # provider never received the POST; never retry the model here.
            error = TavernError("TAVERN_UPSTREAM_NO_RESPONSE", "上游服务未返回响应。", 502, True)
            error.no_delivery = True
            raise error from None
        # This client never follows redirects or retries a paid request.
        if 300 <= response.status < 400:
            raise TavernError("TAVERN_REDIRECT_BLOCKED", "对话服务返回了跳转，已停止本次请求；请核对服务记录后再操作。", 502, True)
        if response.status >= 400:
            if metered_tavern and response.status in (502, 503, 504):
                raise gateway_error(response, transport)
            reason = None
            if model_fallback or response.status in (400, 413, 422):
                reason = provider_rejection(response, model_fallback=model_fallback)
            if reason == "context":
                raise TavernError("TAVERN_MODEL_CONTEXT_EXCEEDED", "当前模型的上下文容纳不下这次对话。可压缩剧情记忆，或换用上下文更长的模型。", 400)
            if reason == "stream" and body["stream"] and response.status in (400, 422):
                raise TavernError("TAVERN_STREAM_UNSUPPORTED", "此接口不支持流式参数。", 400)
            if response.status == 413:
                raise TavernError("TAVERN_PROVIDER_REQUEST_TOO_LARGE", "对话服务商拒绝了过大的请求体，请缩短本次发送的内容后再试。", 413)
            if model_fallback and response.status != 401 and reason != "rejected":
                if reason == "timeout" or response.status in (408, 504):
                    raise TavernError("TAVERN_MODEL_TIMEOUT", "上游模型响应超时。", 504, True)
                if reason == "model_unavailable" or response.status in (500, 502, 503):
                    raise TavernError("TAVERN_MODEL_UNAVAILABLE", "上游模型暂时不可用。", 503)
            rejected = reason == "rejected" or response.status in (400, 401, 403, 404, 422, 429)
            message = "对话服务未接受请求，请检查 Key、模型权限和参数。" if rejected else "对话服务结果暂未确认，请核对服务记录，不要重复发送。"
            raise TavernError("TAVERN_REQUEST_REJECTED" if rejected else "TAVERN_RESULT_UNKNOWN", message, 502, not rejected)

        sse = body["stream"] and response.getheader("Content-Type", "").partition(";")[0].strip().lower() == "text/event-stream"
        # AI chat can have thousands of small events, each repeating metadata.
        # Only parsed SSE may discard earlier bytes. JSON still buffers the whole response.
        per_event = sse and (incremental_chat or meter is not None)

        def chunks():
            length = 0
            while not response.isclosed() and not (stop_monitor and stop_monitor.requested):
                transport.settimeout(remaining())
                chunk = response.read1(65536 if per_event else min(65536, max_response_bytes + 1 - length))
                if not chunk:
                    break
                if not per_event:
                    length += len(chunk)
                    if length > max_response_bytes:
                        raise TavernError("TAVERN_RESPONSE_INVALID", "对话响应超过读取上限，请核对服务记录，不要重复发送。", 502, True)
                yield chunk
            remaining()

        if sse and responses_reader:
            return (yield from chat_search.stream_result(
                sse_data(chunks(), max_event_bytes=max_response_bytes),
                lambda data: responses_reader(data, read_usage, body["tool_choice"] == "required"), meter=meter))
        if sse:
            return (yield from completion_deltas(
                chunks(), read_usage, max_chars, invalid_reply, structured=structured,
                max_event_bytes=max_response_bytes if per_event else None, meter=meter,
                max_content_bytes=max_content_bytes, metered_tavern=metered_tavern,
            ))
        payload = json.loads(b"".join(chunks()))
        if responses_reader:
            return responses_reader(payload, read_usage, body["tool_choice"] == "required")
        # Usage is independent of a displayable reply. Providers can consume
        # tokens yet return empty content (for example, an exhausted output
        # budget). Preserve only normalized counts, never reasoning or raw JSON.
        usage = read_usage(payload.get("usage")) if isinstance(payload, dict) else None
        choices = payload.get("choices") if isinstance(payload, dict) else None
        choice = choices[0] if isinstance(choices, list) and choices and isinstance(choices[0], dict) else {}
        message = choice.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if max_content_bytes is not None:
            max_chars = max_content_bytes
            if isinstance(content, str) and len(content.encode("utf-8")) > max_content_bytes:
                raise invalid_reply(usage)
        if structured and (choice.get("finish_reason") == "content_filter" or
                           (isinstance(message, dict) and message.get("refusal"))):
            return {"content": "", "usage": usage, "finish_reason": "content_filter"}
        if choice.get("finish_reason") == "length" and (structured or meter is not None):
            if not isinstance(content, str) or len(content) > max_chars:
                content = ""
            try:
                content.encode("utf-8")
            except UnicodeEncodeError:
                content = ""
            return {"content": content, "usage": usage, "finish_reason": "length"}
        if model_fallback and isinstance(message, dict) and (
            choices[0].get("finish_reason") == "content_filter" or message.get("refusal")
        ):
            raise TavernError("TAVERN_REQUEST_REJECTED", "模型未接受本次内容。", 502, usage=usage)
        if not isinstance(content, str) or not content.strip() or len(content) > max_chars:
            raise invalid_reply(usage)
        content.encode("utf-8")
        return {"content": content, "usage": usage}
    except TavernError:
        raise
    except StreamEventTooLarge:
        raise TavernError("TAVERN_EVENT_TOO_LARGE", "服务返回的单个数据包过大，请核对服务记录。", 502, True) from None
    except (OSError, http.client.HTTPException, ValueError, TypeError, RecursionError) as exc:
        if metered_tavern and started:
            if isinstance(exc, TimeoutError) or time.monotonic() >= deadline:
                code = "TAVERN_UPSTREAM_TIMEOUT"
            elif isinstance(exc, (OSError, http.client.HTTPException)):
                code = "TAVERN_UPSTREAM_INTERRUPTED"
            else:
                code = "TAVERN_UPSTREAM_STREAM_INVALID" if sse else "TAVERN_UPSTREAM_INVALID_RESPONSE"
            raise TavernError(code, "上游响应中断或格式异常，结果待核对，请勿重复发送。", 502, True) from None
        if model_fallback and (isinstance(exc, TimeoutError) or (
            isinstance(exc, (OSError, http.client.HTTPException)) and time.monotonic() >= deadline
        )):
            raise TavernError("TAVERN_MODEL_TIMEOUT", "等待上游模型响应超时。", 504, started) from None
        raise TavernError("TAVERN_RESULT_UNKNOWN" if started else "TAVERN_CONNECTION_FAILED",
                          "连接中断或响应无效，结果暂未确认；请核对服务记录，不要重复发送。" if started else "暂时无法连接对话服务，本次尚未提交。",
                          502, started) from None
    finally:
        if stop_monitor:
            stop_monitor.bind(None)
        if watchdog:
            watchdog.cancel()
        if connection:
            connection.close()


def validate_import_url(value):
    if (not isinstance(value, str) or not value or len(value) > 4096
            or any(char.isspace() or ord(char) < 32 for char in value)
            or "\\" in value or not safe_media_url(value)):
        raise TavernError("TAVERN_IMPORT_URL_INVALID", "请填写公开文件的 HTTPS 下载链接。")
    parsed = urlsplit(value)
    if parsed.username is not None or parsed.password is not None or parsed.fragment:
        raise TavernError("TAVERN_IMPORT_URL_INVALID", "下载链接不能包含登录凭据或页面片段。")
    if parsed.path.rstrip("/").lower() in ("", "/search", "/explore", "/browse", "/characters", "/lorebooks"):
        raise TavernError("TAVERN_IMPORT_PAGE_URL", "主页或列表不能导入，请使用下载链接或下载文件导入。")
    return parsed


def import_json(content):
    if len(content) > IMPORT_JSON_BYTES:
        raise TavernError("TAVERN_IMPORT_TOO_LARGE", "JSON 文件最多 1 MB，请下载较小的文件后导入。", 413)
    try:
        value = json.loads(content.decode("utf-8-sig"))
        if not isinstance(value, dict):
            raise ValueError()
        return value
    except (ValueError, UnicodeError, RecursionError):
        raise TavernError("TAVERN_IMPORT_FORMAT", "链接未返回有效的 JSON 资料，请使用下载链接或下载文件导入。") from None


def fetch_import_bytes(url, maximum, deadline):
    """A bounded public GET. Incoming cookies/auth/provider keys never enter it."""
    parsed = validate_import_url(url)
    connection = watchdog = None
    def remaining():
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError()
        return seconds
    try:
        host = parsed.hostname.encode("idna").decode("ascii")
        addresses = resolve_public_host(host, timeout=min(8, remaining()))
        # TCP connect and TLS handshake each use the socket timeout.
        connection = PinnedConnection(host, addresses[0], min(8, remaining() / 2))
        connection.connect()
        transport = connection.sock
        def close_at_deadline():
            try:
                transport.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
        watchdog = threading.Timer(remaining(), close_at_deadline)
        watchdog.daemon = True
        watchdog.start()
        transport.settimeout(remaining())
        target = quote(parsed.path, safe="/%:@!$&'()*+,;=-._~")
        if parsed.query:
            target += "?" + quote(parsed.query, safe="=&%/:?@!$'()*+,;~-._")
        connection.request("GET", target, headers={"Accept": "application/json, image/png;q=0.9",
                                                   "Accept-Encoding": "identity", "User-Agent": "PosterFlow-Resource-Import/1.0"})
        transport.settimeout(remaining())
        response = connection.getresponse()
        if 300 <= response.status < 400:
            raise TavernError("TAVERN_IMPORT_REDIRECT", "链接返回了跳转，请复制最终下载链接或下载文件导入。")
        if response.status != 200:
            raise TavernError("TAVERN_IMPORT_UNAVAILABLE", "未能取得公开文件；请确认链接有效且无需登录，或下载文件导入。", 502)
        declared = response.getheader("Content-Length", "")
        if declared and (not declared.isdigit() or int(declared) > maximum):
            raise TavernError("TAVERN_IMPORT_TOO_LARGE", "文件过大：PNG 最多 8 MB，JSON 最多 1 MB。", 413)
        declared_size = int(declared) if declared else 0
        chunks, length, prefix, actual_limit = [], 0, b"", maximum
        while not response.isclosed():
            transport.settimeout(remaining())
            chunk = response.read1(min(65536, actual_limit + 1 - length))
            if not chunk:
                break
            length += len(chunk)
            prefix = (prefix + chunk)[:512]
            stripped = prefix.removeprefix(b"\xef\xbb\xbf").lstrip()
            if stripped.startswith(b"<"):
                raise TavernError("TAVERN_IMPORT_HTML", "该链接返回的是网页，请使用下载链接或下载文件导入。")
            if len(prefix) >= 8 and not prefix.startswith(PNG_SIGNATURE):
                actual_limit = min(actual_limit, IMPORT_JSON_BYTES)
            if length > actual_limit or declared_size > actual_limit:
                raise TavernError("TAVERN_IMPORT_TOO_LARGE", "文件过大：PNG 最多 8 MB，JSON 最多 1 MB。", 413)
            chunks.append(chunk)
        remaining()
        content = b"".join(chunks)
        if not content or declared_size and len(content) != declared_size:
            raise TavernError("TAVERN_IMPORT_INCOMPLETE", "文件下载不完整，请重新取得下载链接或下载文件导入。", 502)
        return content
    except TavernError as error:
        if error.code.startswith("TAVERN_IMPORT_"):
            raise
        raise TavernError("TAVERN_IMPORT_SOURCE_UNAVAILABLE", "无法访问该公开文件，请检查链接或下载文件导入。", 502) from None
    except (OSError, http.client.HTTPException, ValueError, TypeError, RecursionError):
        raise TavernError("TAVERN_IMPORT_DOWNLOAD_FAILED", "文件下载失败或超时，请检查链接或下载文件导入。", 502) from None
    finally:
        if watchdog:
            watchdog.cancel()
        if connection:
            connection.close()


def chub_detail(parsed, kind):
    """Recognize exact detail paths, never a host substring or a user profile."""
    if parsed.hostname.lower() not in CHUB_HOSTS:
        return None
    segments = parsed.path.strip("/").split("/")
    expected = "characters" if kind == "character" else "lorebooks"
    if len(segments) != 3 or segments[0] != expected:
        raise TavernError("TAVERN_IMPORT_PAGE_URL", "请使用对应类型的 Chub 详情页或文件下载链接，主页和列表不能导入。")
    names = [unquote(part) for part in segments[1:]]
    if any(not name or len(name) > 200 or name in (".", "..") or any(char in name for char in "/\\?#")
           or any(ord(char) < 32 for char in name) for name in names):
        raise TavernError("TAVERN_IMPORT_URL_INVALID", "Chub 详情页地址格式无效，请复制完整的角色或世界书详情链接。")
    return tuple(quote(name, safe="") for name in names)


def download_tavern_resource(url, kind):
    if kind not in ("character", "lorebook"):
        raise TavernError("TAVERN_IMPORT_KIND", "请选择角色卡或世界书。")
    parsed = validate_import_url(url)
    detail = chub_detail(parsed, kind)
    deadline = time.monotonic() + IMPORT_SECONDS
    if detail:
        author, name = detail
        # Interoperability paths checked against SillyTavern's content-manager:
        # metadata GETs and the public lorebook repository file GET, no login.
        category = "characters" if kind == "character" else "lorebooks"
        metadata_url = f"https://api.chub.ai/api/{category}/{author}/{name}" + ("?full=true" if kind == "character" else "")
        metadata = import_json(fetch_import_bytes(metadata_url, IMPORT_JSON_BYTES, deadline))
        node = metadata.get("node")
        if not isinstance(node, dict):
            raise TavernError("TAVERN_IMPORT_CHUB_FORMAT", "Chub 未返回可导入的公开资料，请下载 JSON/PNG 文件后导入。")
        if kind == "character":
            definition = node.get("definition")
            if not isinstance(definition, dict) or not isinstance(definition.get("name"), str) or not definition["name"].strip():
                raise TavernError("TAVERN_IMPORT_CHUB_FORMAT", "Chub 角色资料格式暂不支持，请下载角色卡文件后导入。")
            fields = {"name": "name", "description": "personality", "personality": "tavern_personality",
                      "scenario": "scenario", "first_mes": "first_message", "mes_example": "example_dialogs"}
            data = {target: definition.get(source, "") for target, source in fields.items()}
            if isinstance(node.get("topics"), list):
                data["tags"] = node["topics"]
            if isinstance(definition.get("embedded_lorebook"), dict):
                data["character_book"] = definition["embedded_lorebook"]
            # Avatars and extensions are deliberately not fetched or executed.
            content = json.dumps({"spec": "chara_card_v2", "spec_version": "2.0", "data": data}, ensure_ascii=False).encode("utf-8")
        else:
            project_id = node.get("id")
            if isinstance(project_id, bool) or not re.fullmatch(r"[1-9][0-9]{0,17}", str(project_id)):
                raise TavernError("TAVERN_IMPORT_CHUB_FORMAT", "Chub 世界书编号无效，请下载世界书文件后导入。")
            target = f"https://api.chub.ai/api/v4/projects/{project_id}/repository/files/raw%252Fsillytavern_raw.json/raw"
            content = fetch_import_bytes(target, IMPORT_JSON_BYTES, deadline)
    else:
        content = fetch_import_bytes(url, IMPORT_PNG_BYTES, deadline)
    if content.startswith(PNG_SIGNATURE):
        if len(content) > IMPORT_PNG_BYTES:
            raise TavernError("TAVERN_IMPORT_TOO_LARGE", "PNG 角色卡最多 8 MB。", 413)
        return content, "image/png", "character.png" if kind == "character" else "lorebook.png"
    import_json(content)
    return content, "application/json", "character.json" if kind == "character" else "lorebook.json"


def create_tavern_blueprint(server):
    bp = Blueprint("tavern", __name__, url_prefix="/api/tavern")

    @bp.after_request
    def private_response(response):
        response.headers["Cache-Control"] = "private, no-store, no-transform" if response.mimetype == "application/x-ndjson" else "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def error_payload(error):
        if not isinstance(error, (TavernError, TavernPlatformError)):
            return {"success": False, "error": "对话结果暂未确认，请查询原请求。", "code": "TAVERN_RESULT_UNKNOWN",
                    "submission_unknown": True, "charged_credits": None}
        billing = getattr(error, "billing", None)
        payload = {"success": False, "error": error.message, "code": error.code,
                   "submission_unknown": error.uncertain,
                   "charged_credits": billing.get("charged_credits") if billing else 0}
        if billing:
            payload.update(billing=billing, request_id=billing["request_id"], billing_mode="platform")
        if error.usage is not None:
            payload["usage"] = error.usage
        return payload

    @bp.errorhandler(TavernError)
    @bp.errorhandler(TavernPlatformError)
    def error_response(error):
        return jsonify(error_payload(error)), error.status

    @bp.errorhandler(SupabaseError)
    def platform_database_error(_error):
        return jsonify(success=False, error="对话账务服务暂不可用，请保留请求编号后查询。",
                       code="TAVERN_DATABASE_UNAVAILABLE", submission_unknown=True, charged_credits=None), 503

    @bp.get("/config")
    def config():
        enabled = platform_available(validate_endpoint)
        models = [
            dict(id=model, label=label, output_limit=limit, supports_temperature=model == DEFAULT_MODEL,
                 pricing=get_tavern_pricing(enabled, model),
                 **({"input_token_limit": CLAUDE_CONTEXT_LIMIT} if model == CLAUDE_MODEL else {}))
            for model, (label, limit) in TAVERN_MODELS.items()
            if model == DEFAULT_MODEL or (enabled and platform_settings(validate_endpoint, model))
        ]
        default = next(item for item in models if item["id"] == DEFAULT_MODEL)
        return jsonify(platform_configured=enabled, own_key_supported=True, model=DEFAULT_MODEL, output_limit=OUTPUT_LIMIT,
                       streaming=True, pricing=default["pricing"], models=models)

    @bp.post("/import")
    def import_resource():
        origin = request.headers.get("Origin")
        if (origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}
                or request.headers.get("Sec-Fetch-Site") == "cross-site"):
            raise TavernError("TAVERN_ORIGIN_FORBIDDEN", "请求来源不受支持。", 403)
        if request.content_length and request.content_length > 8192:
            raise TavernError("TAVERN_IMPORT_INVALID", "导入请求过大，请只填写一个下载链接。", 413)
        try:
            data = request.get_json(silent=True)
        except (ValueError, RecursionError):
            data = None
        if not isinstance(data, dict) or set(data) != {"url", "kind"}:
            raise TavernError("TAVERN_IMPORT_INVALID", "请填写资源链接并选择导入类型。")
        try:
            server.enforce_rate_limit("tavern-import-ip", request.remote_addr or "unknown", 12, 60)
        except server.ProviderError:
            raise TavernError("TAVERN_IMPORT_RATE_LIMITED", "导入过于频繁，请稍后再试。", 429) from None
        content, mime, filename = download_tavern_resource(data["url"], data["kind"])
        return Response(content, mimetype=mime, headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @bp.post("/chat")
    def chat():
        origin = request.headers.get("Origin")
        if (origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}
                or request.headers.get("Sec-Fetch-Site") == "cross-site"):
            raise TavernError("TAVERN_ORIGIN_FORBIDDEN", "请求来源不受支持。", 403)
        try:
            data = request.get_json(silent=True)
        except RequestEntityTooLarge:
            raise TavernError("TAVERN_REQUEST_TOO_LARGE", "请求体超过当前服务器的传输上限，请缩短本次发送的内容后再试。", 413) from None
        except (ValueError, RecursionError):
            raise TavernError("TAVERN_INVALID_INPUT", "对话请求格式无效。") from None
        if not isinstance(data, dict):
            raise TavernError("TAVERN_INVALID_INPUT", "对话请求格式无效。")
        mode = data.get("billing_mode", "platform")
        # Only explicitly opted-in chat clients receive a stream. Workflow
        # helpers (assist/summary) retain their existing single JSON contract.
        streaming = (data.get("kind", "chat") == "chat"
                     and any(mime == "application/x-ndjson" and quality > 0
                             for mime, quality in request.accept_mimetypes))
        if mode == "platform":
            result = platform_chat(data, server, submit_chat, build_chat_request, validate_endpoint,
                                   stream_submit=stream_chat, streaming=streaming)
            if isinstance(result, dict):
                return tavern_json(result)
            return stream_response(result, error_payload, finish_on_disconnect=True, json_response=tavern_json)
        if mode != "own_key":
            raise TavernError("TAVERN_INVALID_INPUT", "请选择平台积分或自带 API Key 模式。")
        body = build_chat_request(data)
        key = request.headers.get("X-Tavern-Api-Key", "").strip()
        if not key or len(key) > 4096 or any(ord(char) < 33 or ord(char) > 126 for char in key):
            raise TavernError("TAVERN_KEY_REQUIRED", "请在对话服务设置中填写有效的 API Key。")
        endpoint = request.headers.get("X-Tavern-Endpoint", "").strip() or DEFAULT_ENDPOINT
        validate_endpoint(endpoint)
        try:
            server.enforce_rate_limit("tavern-chat-ip", request.remote_addr or "unknown", 20, 60)
            server.enforce_rate_limit("tavern-chat-key", hashlib.sha256(key.encode()).hexdigest(), 12, 60)
        except server.ProviderError:
            raise TavernError("TAVERN_RATE_LIMITED", "发送过于频繁，请稍后再试。", 429) from None
        def own_key_result(result):
            return {"success": True, "content": result["content"], "usage": result["usage"],
                    "streaming": result.get("streaming", False), "billing_mode": "own_key", "charged_credits": 0}

        if streaming:
            def own_key_stream():
                return own_key_result((yield from stream_chat(endpoint, key, body)))
            return stream_response(own_key_stream(), error_payload, finish_on_disconnect=False, json_response=tavern_json)
        return tavern_json(own_key_result(submit_chat(endpoint, key, body)))

    register_platform_routes(bp, server)
    return bp
