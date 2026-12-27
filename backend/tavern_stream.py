"""Wire framing for incremental tavern replies; never forward raw provider events."""
import codecs
import http.client
import io
import json

from flask import Response, jsonify


class IncompleteStream(ValueError):
    """The provider didn't deliver a complete chat completion."""


class StreamEventTooLarge(ValueError):
    """One provider event exceeded the parser's working buffer."""


def sse_data(chunks, *, max_event_bytes=None):
    # UTF-8 characters, CRLF pairs, and event boundaries can all span reads.
    decoder = io.IncrementalNewlineDecoder(codecs.getincrementaldecoder("utf-8-sig")(), translate=True)
    line_parts, fields = [], []

    def lines():
        # Limit one event before buffering it, even with no newline or with
        # multiple data: lines. A blank line releases the previous event.
        event_bytes = 0
        for chunk in chunks:
            for i, segment in enumerate(decoder.decode(chunk).split("\n")):
                if i:
                    line = "".join(line_parts)
                    line_parts.clear()
                    event_bytes = event_bytes + 1 if line else 0
                    yield line
                if max_event_bytes is not None:
                    event_bytes += len(segment.encode("utf-8"))
                    if event_bytes > max_event_bytes:
                        raise StreamEventTooLarge()
                line_parts.append(segment)
        tail = decoder.decode(b"", final=True)
        if tail.endswith("\n"):
            yield "".join(line_parts) + tail[:-1]

    for line in lines():
        if not line:
            if fields:
                yield "\n".join(fields)
                fields.clear()
        elif line.startswith("data:"):
            fields.append(line[5:].removeprefix(" "))
        elif line.startswith(":"):
            yield None  # a content-free keepalive


def completion_deltas(chunks, normalize_usage, max_chars, invalid_content, *, structured=False,
                      max_event_bytes=None, meter=None, max_content_bytes=None, metered_tavern=False):
    text, size = [], 0
    limit = max_chars if max_content_bytes is None else max_content_bytes
    final_usage = None
    finished_choice = False
    finish_reason = None
    refused = False
    preserve_length = structured or meter is not None

    def records():
        try:
            yield from sse_data(chunks, max_event_bytes=max_event_bytes)
        except (OSError, http.client.HTTPException):
            # A relay may reset the connection instead of sending [DONE].
            # Only a finished choice with verified counts qualifies as EOF.
            if not (metered_tavern and finished_choice and normalize_usage(final_usage)["status"] == "confirmed"):
                raise

    for event in records():
        if event is None:
            yield None
            continue
        if event == "[DONE]":
            break
        frame = json.loads(event)
        if not isinstance(frame, dict) or frame.get("error") is not None:
            raise IncompleteStream()
        choices = frame.get("choices")
        # Compatible relays sometimes omit the empty choices array from the
        # trailing usage record. Never accept a mixed or interim event here.
        if (metered_tavern and finished_choice and "usage" in frame
                and frame.keys() <= {"usage", "id", "object", "created", "model", "system_fingerprint", "service_tier"}
                and normalize_usage(frame["usage"])["status"] == "confirmed"):
            final_usage = frame["usage"]
            break
        if not isinstance(choices, list):
            raise IncompleteStream()
        for choice in choices:
            if not isinstance(choice, dict):
                raise IncompleteStream()
            if choice.get("index", 0) != 0:
                continue
            delta = choice.get("delta")
            if delta is None and choice.get("finish_reason") is not None:
                delta = {}
            if not isinstance(delta, dict):
                raise IncompleteStream()
            if structured and (delta.get("refusal") or choice.get("finish_reason") == "content_filter"):
                refused = True
            # Some providers report reasoning separately, but bill it as output.
            # Count it for the budget without retaining or publishing the text.
            reasoning = delta.get("reasoning_content") or delta.get("reasoning")
            if meter is not None and isinstance(reasoning, str) and reasoning:
                final_usage = None
                finished_choice = False
                meter.observe_reasoning(reasoning)
            fragment = delta.get("content")
            if fragment is not None and not isinstance(fragment, str):
                raise IncompleteStream()
            if fragment:
                encoded = fragment.encode("utf-8")
                # A counter received before further output is not a final bill.
                final_usage = None
                finished_choice = False
                size += len(fragment) if max_content_bytes is None else len(encoded)
                if size <= limit and not refused:
                    text.append(fragment)
                    yield fragment
                elif meter is not None:
                    # Suppressed output still consumes the provider budget.
                    meter.observe_reasoning(fragment)
            if choice.get("finish_reason") is not None:
                finished_choice = True
                finish_reason = choice["finish_reason"]
                if frame.get("usage") is not None:
                    final_usage = frame["usage"]
        # include_usage sends the aggregate after the last choice, before DONE.
        if not choices and frame.get("usage") is not None and (finished_choice or not metered_tavern):
            final_usage = frame["usage"]
            # This is the protocol's final accounting record, sent after the
            # assistant choice has finished. Losing the following DONE marker
            # must not discard a complete reply and its actual bill.
            if finished_choice and normalize_usage(final_usage)["status"] == "confirmed":
                break
    else:
        # Some compatible providers attach the final counts to the terminal
        # choice itself and cleanly close without a separate DONE message.
        explicit_stop = refused or (preserve_length and finish_reason == "length")
        if not finished_choice or (not explicit_stop and normalize_usage(final_usage)["status"] != "confirmed"):
            raise IncompleteStream()
    content = "".join(text)
    usage = normalize_usage(final_usage)
    if max_content_bytes is not None and size > limit:
        raise invalid_content(usage)
    if refused or (preserve_length and finish_reason == "length"):
        return {"content": content if not refused and size <= limit else "", "usage": usage, "streaming": True,
                "finish_reason": "content_filter" if refused else "length"}
    if not content.strip() or size > limit:
        raise invalid_content(usage)
    return {"content": content, "usage": usage, "streaming": True}


def map_deltas(work, transform=None):
    """Keep the final record and publish only events allowed by the downstream API."""
    try:
        while True:
            try:
                fragment = next(work)
            except StopIteration as completed:
                return completed.value
            if transform is not None:
                yield from transform(fragment)
    finally:
        work.close()


def run_without_deltas(work):
    try:
        next(work)
    except StopIteration as completed:
        return completed.value
    finally:
        work.close()
    raise RuntimeError("unexpected delta in a non-streaming request")


def tavern_json(data):
    # Preserve UTF-8 instead of doubling long Chinese replies with ASCII escapes.
    return Response(json.dumps(data, ensure_ascii=False, separators=(",", ":")), mimetype="application/json")


def stream_response(work, error_payload, finish_on_disconnect, *, delta_packet=None, result_packet=None, json_response=jsonify):
    # Start the upstream while Flask still handles HTTP errors normally. A
    # provider returning ordinary JSON (or an idempotent replay) needs no stream.
    try:
        first = next(work)
    except StopIteration as completed:
        return json_response(completed.value)

    def encode(packet):
        return (json.dumps(packet, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")

    closed = False
    def close():
        nonlocal closed
        if closed:
            return
        closed = True
        try:
            if finish_on_disconnect:
                # The upstream POST has already happened. Drain that exact
                # response, including usage, within its original deadline so
                # settlement/recovery do not depend on an open browser tab.
                for _ in work:
                    pass
        except Exception:
            # The billing path has already recorded/attempted the same outcome
            # it would have delivered in an error frame to a connected client.
            pass
        finally:
            work.close()

    def events():
        try:
            delta = first
            while True:
                yield b"\n" if delta is None else encode(
                    delta_packet(delta) if delta_packet else {"type": "delta", "text": delta})
                try:
                    delta = next(work)
                except StopIteration as completed:
                    yield encode(result_packet(completed.value) if result_packet else {"type": "done", **completed.value})
                    return
                except Exception as error:
                    yield encode({"type": "error", **error_payload(error)})
                    return
        finally:
            # Some WSGI servers discard their iterable on a broken socket
            # before they reach Response.close(). Finalize here as well.
            close()

    response = Response(events(), mimetype="application/x-ndjson",
                        headers={"X-Accel-Buffering": "no", "Vary": "Accept"})
    response.call_on_close(close)
    return response
