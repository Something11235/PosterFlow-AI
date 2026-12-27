"""Anthropic Messages transport for the platform Claude model.

Only send typed user content and known server tools. Do not persist the
provider envelope, thinking blocks, signatures, or encrypted search documents.
"""
import http.client
import json
import re
import socket
import threading
import time

try:
    from backend import chat_search, tavern_routes as api
    from backend.tavern_stream import StreamEventTooLarge, sse_data
except ModuleNotFoundError:
    import chat_search
    import tavern_routes as api
    from tavern_stream import StreamEventTooLarge, sse_data


def normalize_usage(raw):
    """Anthropic excludes both kinds of cached input from input_tokens."""
    empty = dict.fromkeys(("input_tokens", "output_tokens", "total_tokens", "cache_read_tokens",
                           "cache_write_tokens", "cache_miss_tokens", "reasoning_tokens"))
    if raw is None:
        return {"status": "missing", **empty}
    if not isinstance(raw, dict):
        return {"status": "invalid", **empty}

    def count(source, name, default=None):
        if name not in source:
            return default
        n = source[name]
        if type(n) not in (int, float) or not 0 <= n <= api.MAX_SAFE_TOKENS or n != int(n):
            raise ValueError()
        return int(n)

    try:
        base = count(raw, "input_tokens")
        output = count(raw, "output_tokens")
        read = count(raw, "cache_read_input_tokens", 0)
        creation = raw.get("cache_creation")
        if creation is not None and not isinstance(creation, dict):
            raise ValueError()
        hour = count(creation or {}, "ephemeral_1h_input_tokens", 0)
        short = count(creation or {}, "ephemeral_5m_input_tokens")
        write = count(raw, "cache_creation_input_tokens", hour + (short or 0))
        if hour > write or (short is not None and hour + short != write):
            raise ValueError()
        incoming = None if base is None else base + read + write
        total = incoming + output if incoming is not None and output is not None else None
        if (base or 0) + read + write + (output or 0) > api.MAX_SAFE_TOKENS:
            raise ValueError()
    except ValueError:
        return {"status": "invalid", **empty}
    if base is None and output is None and not (read or write):
        return {"status": "missing", **empty}
    result = {"status": "confirmed" if total is not None else "partial",
              "input_tokens": incoming, "output_tokens": output, "total_tokens": total,
              "cache_read_tokens": read, "cache_write_tokens": write,
              "cache_miss_tokens": base + write if base is not None else None, "reasoning_tokens": None}
    if hour:
        result["cache_write_1h_tokens"] = hour
    return result


def _part(part):
    if part.get("type") in ("text", "input_text") and isinstance(part.get("text"), str):
        return {"type": "text", "text": part["text"]}
    if part.get("type") in ("input_image", "image_url"):
        image = part.get("image_url")
        url = image.get("url") if isinstance(image, dict) else image
        if isinstance(url, str):
            prefix, _, data = url.partition(",")
            match = re.fullmatch(r"data:(image/(?:png|jpeg|gif|webp));base64", prefix)
            if match and data:
                return {"type": "image", "source": {"type": "base64", "media_type": match[1], "data": data}}
    raise api.TavernError("TAVERN_INVALID_INPUT", "不支持的消息或图片格式。")


def _options(body):
    limit = next((body[k] for k in ("max_completion_tokens", "max_tokens", "max_output_tokens") if k in body), None)
    if type(limit) is not int or not 1 <= limit <= 128000:
        raise api.TavernError("TAVERN_INVALID_INPUT", "输出长度无效。")
    if body.get("web_search") and "messages" in body:
        body = chat_search.options({**body, "max_completion_tokens": limit}, None)
    system, messages = [], []
    if body.get("instructions"):
        system.append(body["instructions"])
    for turn in body.get("messages", body.get("input", [])):
        role, content = turn["role"], turn["content"]
        if role == "system" and isinstance(content, str):
            system.append(content)
            continue
        if role not in ("user", "assistant") or not isinstance(content, (str, list)):
            raise api.TavernError("TAVERN_INVALID_INPUT", "对话消息格式无效。")
        if isinstance(content, list):
            content = [_part(part) for part in content]
        messages.append({"role": role, "content": content})
    if body.get("response_format", {}).get("type") == "json_object":
        system.append("严格按要求只返回一个合法 JSON 对象，不要代码围栏、注释或解释。")
    options = {"model": body["model"], "stream": bool(body.get("stream")), "messages": messages,
               "max_tokens": limit, "thinking": {"type": "adaptive"}}
    if system:
        options["system"] = "\n".join(system)
    effort = body.get("reasoning_effort") or body.get("reasoning", {}).get("effort")
    if effort in ("low", "medium", "high", "xhigh", "max"):
        options["output_config"] = {"effort": effort}
    if any(tool.get("type") == "web_search" for tool in body.get("tools", [])):
        options["tools"] = [{"type": "web_search_20250305", "name": "web_search", "max_uses": 1}]
    # Forced tool_choice cannot be combined with adaptive thinking. The
    # original search reader requires a real, successful search before use.
    return options, body.get("tool_choice") == "required"


class _Reply:
    def __init__(self, reader, required, max_chars, max_content_bytes, meter):
        self.reader, self.required, self.meter = reader, required, meter
        self.byte_limit = max_content_bytes
        self.limit = max_chars if max_content_bytes is None else max_content_bytes
        self.size, self.text = 0, []
        self.attempted = False
        self.results, self.citations = [], []

    def hidden(self, value):
        if self.meter is not None and isinstance(value, str) and value:
            self.meter.observe_reasoning(value)

    def add_text(self, value):
        if not isinstance(value, str):
            raise ValueError()
        encoded = value.encode()
        self.size += len(value) if self.byte_limit is None else len(encoded)
        if not value:
            return None
        if self.size > self.limit or (self.required or self.attempted) and not self.results:
            self.hidden(value)
            return None
        self.text.append(value)
        return value

    def source(self, item):
        kind = item.get("type")
        cited = kind == "web_search_result_location"
        items = self.citations if cited else self.results
        url = item.get("url")
        if (self.reader and (cited or kind == "web_search_result") and isinstance(url, str)
                and len(url) <= 2048 and len(items) < 32):
            title = item.get("title")
            source = {"url": url, "title": title[:160] if isinstance(title, str) else ""}
            if cited:
                source["type"] = "url_citation"
            items.append(source)

    def block(self, block):
        kind = block.get("type")
        if kind == "text":
            for item in block.get("citations") or []:
                self.source(item)
            return self.add_text(block.get("text", ""))
        if kind == "thinking":
            self.hidden(block.get("thinking"))
        if kind in ("server_tool_use", "web_search_tool_result") and self.reader:
            self.attempted = True
            # Text preceding a tool can be a progress message, never include
            # it in the final answer or the source-verified project.
            self.text.clear()
            self.citations.clear()
            if kind == "web_search_tool_result" and isinstance(block.get("content"), list):
                for item in block["content"]:
                    self.source(item)
        return None

    def finish(self, reason, raw, streaming):
        usage = normalize_usage(raw)
        if reason in ("max_tokens", "model_context_window_exceeded"):
            reason = "length"
        elif reason == "refusal":
            reason = "content_filter"
        elif reason in ("end_turn", "stop_sequence"):
            reason = "stop"
        else:
            # In particular, pause_turn is not a completed answer. Never
            # silently initiate a second paid request or resend tool data.
            raise api.invalid_reply(usage)
        if self.size > self.limit:
            raise api.invalid_reply(usage)
        text = "".join(self.text)
        if reason == "content_filter":
            return {"content": "", "sources": [], "finish_reason": reason, "usage": usage, "streaming": streaming}
        if self.reader:
            output = []
            if self.attempted:
                output.append({"type": "web_search_call", "status": "completed" if self.results else "failed",
                               "action": {"type": "search", "sources": self.results}})
            output.append({"type": "message", "content": [
                {"type": "output_text", "text": text, "annotations": self.citations}]})
            envelope = {"status": "completed", "output": output}
            if reason == "length":
                envelope.update(status="incomplete", incomplete_details={"reason": "max_output_tokens"})
            result = self.reader(envelope, lambda _: usage, self.required)
            return {**result, "streaming": streaming}
        if reason != "length" and not text.strip():
            raise api.invalid_reply(usage)
        return {"content": text, "usage": usage, "streaming": streaming, "finish_reason": reason}

    def read_json(self, payload):
        if not isinstance(payload, dict) or payload.get("error") is not None:
            raise ValueError()
        for block in payload.get("content", []):
            self.block(block)
        return self.finish(payload.get("stop_reason"), payload.get("usage"), False)

    def read_stream(self, events):
        usage = None
        block_type, block_index = None, None
        for event in events:
            if not event:
                yield None
                continue
            frame = json.loads(event)
            kind = frame["type"]
            if kind == "error" or frame.get("error") is not None or kind == "message_stop":
                raise ValueError()
            if kind == "message_start":
                if usage is not None:
                    raise ValueError()
                usage = dict(frame["message"].get("usage") or {})
                # message_start output_tokens is only an initial estimate.
                usage.pop("output_tokens", None)
            elif kind != "ping" and usage is None:
                raise ValueError()
            elif kind == "content_block_start":
                block_type, block_index = frame["content_block"]["type"], frame["index"]
                yield self.block(frame["content_block"])
                continue
            elif kind == "content_block_delta":
                if frame["index"] != block_index or not block_type:
                    raise ValueError()
                delta = frame["delta"]
                if block_type == "text" and delta["type"] == "text_delta":
                    yield self.add_text(delta["text"])
                    continue
                if block_type == "text" and delta["type"] == "citations_delta":
                    self.source(delta["citation"])
                elif delta["type"] in ("thinking_delta", "input_json_delta"):
                    self.hidden(delta.get("thinking") or delta.get("partial_json"))
            elif kind == "content_block_stop":
                block_type, block_index = None, None
            elif kind == "message_delta":
                if frame.get("usage") is not None:
                    usage.update(frame["usage"])
                reason = frame["delta"].get("stop_reason")
                if reason:
                    # This record contains the final cumulative bill. A relay
                    # may close before the content-free message_stop event.
                    if not frame.get("usage") or "output_tokens" not in frame["usage"]:
                        usage.pop("output_tokens", None)
                    return self.finish(reason, usage, True)
            yield None
        raise ValueError()


def _http_error(response, metered_tavern, fallback):
    # The upstream error often echoes user input or credentials. Never
    # interpolate it in an exception, response or log.
    status = response.status
    payload, empty, limit = {}, False, 16384
    try:
        raw = response.read(limit + 1)
        if len(raw) <= limit and not getattr(response, "length", 0):
            empty = raw.strip().lower() in (b"", b"bad gateway", b"service unavailable", b"gateway timeout")
            if not empty:
                data = json.loads(raw)
                if isinstance(data, dict):
                    payload = data
    except (OSError, http.client.HTTPException, ValueError, TypeError, RecursionError):
        pass
    detail = payload.get("error")
    detail = detail if isinstance(detail, dict) else {}
    raw_usage = payload.get("usage", detail.get("usage"))
    usage = normalize_usage(raw_usage) if raw_usage is not None else None
    if metered_tavern and status in (502, 503, 504):
        error = api.TavernError(f"TAVERN_UPSTREAM_HTTP_{status}", "上游服务暂时不可用。", 502, True, usage=usage)
        if empty or (detail and payload.keys() <= {"type", "error", "request_id"}
                     and payload.get("type", "error") == "error" and isinstance(payload.get("request_id", ""), str)
                     and detail.keys() <= {"type", "code", "message", "param", "status"}
                     and all(v is None or isinstance(v, (str, int)) for v in detail.values())):
            error.no_delivery = True
        return error
    message = detail.get("message")
    if status in (400, 413, 422) and (detail.get("code") in ("context_length_exceeded", "prompt_too_long")
                                     or isinstance(message, str) and re.search(
                                         r"prompt is too long|context (?:window|length)|too many input tokens",
                                         message, re.I)):
        return api.TavernError("TAVERN_MODEL_CONTEXT_EXCEEDED", "对话内容超过模型的上下文限制。", 400, usage=usage)
    if status == 413:
        return api.TavernError("TAVERN_PROVIDER_REQUEST_TOO_LARGE", "请求体过大，请缩短输入。", 413, usage=usage)
    reason = api.model_service_diagnostic(detail, status)
    if fallback and reason != "rejected" and not usage:
        if reason == "timeout" or status in (408, 504):
            return api.TavernError("TAVERN_MODEL_TIMEOUT", "上游模型响应超时。", 504, True)
        if reason == "model_unavailable" or status in (500, 502, 503, 529):
            return api.TavernError("TAVERN_MODEL_UNAVAILABLE", "上游模型暂时不可用。", 503)
    if reason == "rejected" or status in (400, 401, 403, 404, 422, 429):
        return api.TavernError("TAVERN_REQUEST_REJECTED", "对话服务未接受请求，请检查权限和参数。", 502, usage=usage)
    return api.TavernError("TAVERN_RESULT_UNKNOWN", "对话结果尚未确认，请核对服务记录。", 502, True, usage=usage)


def anthropic_reply(endpoint, key, body, deadline, *, max_chars=65536, max_response_bytes=2097152,
                    max_content_bytes=None, meter=None, stop_monitor=None, **kwargs):
    """Make exactly one POST to a pinned public HTTPS address. Never redirect."""
    if isinstance(endpoint, str) and endpoint.endswith("/messages"):
        endpoint = endpoint.removesuffix("/messages") + "/chat/completions"
    parsed = api.validate_endpoint(endpoint)
    path = parsed.path.removesuffix("/chat/completions") + "/messages"
    options, required = _options(body)
    reader = (kwargs.get("responses_reader") or chat_search.read_response) if "tools" in options else None
    reply = _Reply(reader, required, max_chars, max_content_bytes, meter)
    metered_tavern = getattr(meter, "ids", {}).get("p_scope") == "tavern"
    fallback = kwargs.get("model_fallback", False)

    def remaining():
        seconds = deadline - time.monotonic()
        if seconds <= 0:
            raise TimeoutError()
        return seconds

    def cancelled():
        return stop_monitor is not None and stop_monitor.requested

    if cancelled():
        raise api.TavernError("TAVERN_CANCELLED", "已停止生成。", 409)
    try:
        host = parsed.hostname.encode("idna").decode("ascii")
        addresses = api.resolve_public_host(host, timeout=min(8, remaining()))
    except (socket.gaierror, TimeoutError, UnicodeError, ValueError):
        raise api.TavernError("TAVERN_DNS_UNAVAILABLE", "暂时无法解析对话服务域名，本次尚未提交。", 502) from None

    connection, watchdog, started, sse = None, None, False, False
    try:
        payload = json.dumps(options, ensure_ascii=False).encode("utf-8")
        connection = api.PinnedConnection(host, addresses[0], min(8, remaining() / 2))
        connection.connect()
        transport = connection.sock

        def abort():
            try:
                transport.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass

        watchdog = threading.Timer(remaining(), abort)
        watchdog.daemon = True
        watchdog.start()
        if stop_monitor is not None:
            stop_monitor.bind(abort)
            if cancelled():
                raise api.TavernError("TAVERN_CANCELLED", "已停止生成。", 409)
        transport.settimeout(remaining())
        started = True
        connection.request("POST", path, body=payload, headers={
            "x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json",
            "Accept": "text/event-stream, application/json" if options["stream"] else "application/json",
            "Accept-Encoding": "identity"})
        transport.settimeout(remaining())
        try:
            response = connection.getresponse()
        except (TimeoutError, ConnectionResetError):
            if not metered_tavern or cancelled():
                raise
            error = api.TavernError("TAVERN_UPSTREAM_NO_RESPONSE", "上游服务未返回响应。", 502, True)
            error.no_delivery = True
            raise error from None
        if 300 <= response.status < 400:
            raise api.TavernError("TAVERN_REDIRECT_BLOCKED", "对话服务返回跳转，已停止本次请求。", 502, True)
        if response.status >= 400:
            raise _http_error(response, metered_tavern, fallback)
        sse = response.getheader("Content-Type", "").partition(";")[0].strip().lower() == "text/event-stream"

        def chunks():
            size = 0
            while not response.isclosed() and not cancelled():
                transport.settimeout(remaining())
                chunk = response.read1(min(65536, max_response_bytes + 1 - size))
                if cancelled() or not chunk:
                    break
                if not sse:
                    size += len(chunk)
                    if size > max_response_bytes:
                        raise api.invalid_reply(None)
                yield chunk
            remaining()
            if cancelled():
                raise api.TavernError("TAVERN_CANCELLED", "已停止生成。", 409, True)

        if sse:
            return (yield from reply.read_stream(sse_data(chunks(), max_event_bytes=max_response_bytes)))
        return reply.read_json(json.loads(b"".join(chunks())))
    except api.TavernError:
        raise
    except StreamEventTooLarge:
        raise api.TavernError("TAVERN_EVENT_TOO_LARGE", "服务返回的单个数据包过大。", 502, True) from None
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError, AttributeError, RecursionError) as exc:
        if cancelled():
            raise api.TavernError("TAVERN_CANCELLED", "已停止生成。", 409, started) from None
        timeout = isinstance(exc, TimeoutError) or time.monotonic() >= deadline
        if metered_tavern and started:
            if timeout:
                code = "TAVERN_UPSTREAM_TIMEOUT"
            elif isinstance(exc, (OSError, http.client.HTTPException)):
                code = "TAVERN_UPSTREAM_INTERRUPTED"
            else:
                code = "TAVERN_UPSTREAM_STREAM_INVALID" if sse else "TAVERN_UPSTREAM_INVALID_RESPONSE"
            raise api.TavernError(code, "上游响应中断或格式异常，结果待核对。", 502, True) from None
        if timeout and fallback:
            raise api.TavernError("TAVERN_MODEL_TIMEOUT", "等待上游模型响应超时。", 504, started) from None
        if not started:
            raise api.TavernError("TAVERN_CONNECTION_FAILED", "暂时无法连接对话服务，本次尚未提交。", 502) from None
        raise api.TavernError("TAVERN_RESULT_UNKNOWN", "响应中断或格式异常，请先核对服务记录。", 502, True) from None
    finally:
        if stop_monitor is not None:
            stop_monitor.bind(None)
        if watchdog:
            watchdog.cancel()
        if connection:
            connection.close()
