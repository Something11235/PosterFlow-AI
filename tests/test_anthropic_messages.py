import json
import time
import unittest
from unittest.mock import Mock, patch

from backend import anthropic_messages as anthropic
from backend import chat_search, tavern_routes as api
from backend.tavern_pricing import CLAUDE_MODEL, quote_tavern_credits
from backend.token_meter import BudgetExhausted


USAGE = {"input_tokens": 3000, "output_tokens": 200, "cache_read_input_tokens": 5000,
         "cache_creation_input_tokens": 2000,
         "cache_creation": {"ephemeral_1h_input_tokens": 800, "ephemeral_5m_input_tokens": 1200}}
MESSAGE = {"type": "message", "stop_reason": "end_turn", "usage": USAGE,
           "content": [{"type": "thinking", "thinking": "private-thought", "signature": "private-signature"},
                       {"type": "text", "text": "完整回答"}]}
START = {"type": "message_start", "message": {"usage": {**USAGE, "output_tokens": 1}}}
END = {"type": "message_delta", "usage": {"output_tokens": 200}, "delta": {"stop_reason": "end_turn"}}
SOURCE = {"url": "https://example.org/articles/42", "title": "可信来源"}
SEARCH = [
    {"type": "server_tool_use", "name": "web_search", "id": "s1", "input": {}},
    {"type": "web_search_tool_result", "tool_use_id": "s1", "content": [
        {"type": "web_search_result", "url": "http://bad.invalid"},
        {"type": "web_search_result", "url": "https://example.org", "title": "参考来源"},
        {"type": "web_search_result", "encrypted_content": "private-content", **SOURCE}]},
]
CITATION = {"type": "web_search_result_location", "encrypted_index": "private-id", **SOURCE}


def block(index, content, *deltas):
    return [{"type": "content_block_start", "index": index, "content_block": content},
            *({"type": "content_block_delta", "index": index, "delta": d} for d in deltas),
            {"type": "content_block_stop", "index": index}]


def text_block(i, text):
    return block(i, {"type": "text", "text": ""}, {"type": "text_delta", "text": text})


class UsageTests(unittest.TestCase):
    def test_cached_ttls_are_counted_exactly_once(self):
        usage = anthropic.normalize_usage(USAGE)
        self.assertEqual(usage, {"status": "confirmed", "input_tokens": 10000, "cache_read_tokens": 5000,
                                 "cache_write_tokens": 2000, "cache_write_1h_tokens": 800,
                                 "cache_miss_tokens": 5000, "output_tokens": 200,
                                 "total_tokens": 10200, "reasoning_tokens": None})
        self.assertEqual(api.clean_usage(usage), usage)
        self.assertEqual(quote_tavern_credits(CLAUDE_MODEL, usage), "0.4410")
        self.assertEqual(anthropic.normalize_usage({k: v for k, v in USAGE.items() if k != "cache_creation_input_tokens"}),
                         usage)

    def test_bad_or_unfinished_counts_are_not_billable(self):
        for usage in (None, {}, {"input_tokens": 12}, {"output_tokens": 99}, {**USAGE, "input_tokens": True},
                      {**USAGE, "cache_creation_input_tokens": 1999}, {**USAGE, "cache_read_input_tokens": -1},
                      {**USAGE, "input_tokens": 2**53 - 1}, {**USAGE, "cache_creation": "invalid"},
                      {**USAGE, "output_tokens": 0.5}):
            self.assertIsNone(quote_tavern_credits(CLAUDE_MODEL, anthropic.normalize_usage(usage)))


class ClaudeTransportTests(unittest.TestCase):
    def setUp(self):
        self.endpoint = "https://relay.example/v1/chat/completions"
        self.body = {"model": CLAUDE_MODEL, "messages": [{"role": "system", "content": "身份"},
                                                        {"role": "user", "content": "private-input"}],
                     "stream": True, "max_completion_tokens": 128000, "temperature": 0.7,
                     "reasoning_effort": "high"}
        self.connection = Mock()
        self.response = self.connection.getresponse.return_value
        self.response.status, self.response.length = 200, None
        self.response.isclosed.return_value = False
        self.parts = []
        self.dns = self.mock(api, "resolve_public_host", return_value=["192.0.2.1"])
        self.pin = self.mock(api, "PinnedConnection", return_value=self.connection)
        self.timer = self.mock(anthropic.threading, "Timer").return_value

    def mock(self, obj, attr, **kwargs):
        patcher = patch.object(obj, attr, **kwargs)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def json(self, payload=MESSAGE):
        self.response.getheader.return_value = "application/json"
        self.response.read1.side_effect = [json.dumps(payload).encode(), b""]

    def stream(self, *frames):
        self.response.getheader.return_value = "text/event-stream; charset=UTF-8"
        wire = ": ping\r\n\r\n" + "".join("event: " + f["type"] + "\r\ndata: " + json.dumps(f, ensure_ascii=False)
                                          + "\r\n\r\n" for f in frames)
        data = wire.encode()
        self.response.read1.side_effect = [data[i:i+11] for i in range(0, len(data), 11)] + [b""]

    def call(self, **kwargs):
        self.parts = []
        work = api.provider_reply(self.endpoint, "private-key", self.body, time.monotonic() + 60,
                                  platform=True, **kwargs)
        try:
            while True:
                fragment = next(work)
                if fragment:
                    self.parts.append(fragment)
        except StopIteration as done:
            self.assertNotIn("private-", str(done.value) + str(self.parts))
            return done.value

    def failure(self, code, **kwargs):
        with self.assertRaises(api.TavernError) as caught:
            self.call(**kwargs)
        self.assertEqual(caught.exception.code, code)
        self.assertNotIn("private-", str(vars(caught.exception)))
        return caught.exception

    def test_platform_only_uses_messages_and_preserves_budget(self):
        self.json()
        self.body.update(stream=False, max_completion_tokens=47, cache_control={"type": "ephemeral"},
                         response_format={"type": "json_object"})
        answer = self.call()
        self.assertEqual((answer["content"], self.parts), ("完整回答", []))
        self.pin.assert_called_once_with("relay.example", "192.0.2.1", 8)
        args, kwargs = self.connection.request.call_args
        self.assertEqual(args, ("POST", "/v1/messages"))
        self.assertEqual(kwargs["headers"]["x-api-key"], "private-key")
        self.assertEqual(kwargs["headers"]["anthropic-version"], "2023-06-01")
        self.assertNotIn("Authorization", kwargs["headers"])
        payload = json.loads(kwargs["body"])
        self.assertIn("身份", payload["system"])
        self.assertIn("JSON", payload["system"])
        self.assertEqual(payload["messages"], self.body["messages"][1:])
        self.assertEqual(payload["thinking"], {"type": "adaptive"})
        self.assertEqual(payload["output_config"], {"effort": "high"})
        self.assertEqual(payload["max_tokens"], 47)
        for key in ("temperature", "response_format", "max_completion_tokens", "cache_control"):
            self.assertNotIn(key, payload)
        self.timer.cancel.assert_called_once()
        self.connection.close.assert_called_once()
        # A custom OpenAI-compatible endpoint may use the exact same model ID.
        self.json({"choices": [{"message": {"content": "兼容"}}]})
        self.assertEqual(api.run_without_deltas(api.provider_reply(
            self.endpoint, "private-key", self.body, time.monotonic() + 60))["content"], "兼容")
        self.assertEqual(self.connection.request.call_args.args[1], "/v1/chat/completions")

    def test_effort_and_images_allow_only_inline_images(self):
        self.endpoint = "https://relay.example/v1/messages"
        self.body["max_tokens"] = self.body.pop("max_completion_tokens")
        self.body["messages"][-1]["content"] = [
            {"type": "text", "text": "看图"}, {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,YWJj"}}]
        for effort in ("auto", "low", "medium", "high", "xhigh", "max"):
            self.json()
            self.body["reasoning_effort"] = effort
            self.call()
            payload = json.loads(self.connection.request.call_args.kwargs["body"])
            self.assertEqual(payload.get("output_config"), None if effort == "auto" else {"effort": effort})
            self.assertEqual(payload["messages"][0]["content"][1], {
                "type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": "YWJj"}})
        self.connection.reset_mock()
        self.body["messages"][-1]["content"][1]["image_url"]["url"] = "https://private.invalid/a.png"
        self.failure("TAVERN_INVALID_INPUT")
        self.connection.request.assert_not_called()

    def test_stream_counts_only_final_output_and_never_publishes_thinking(self):
        meter = Mock(ids={"p_scope": "ai_chat"})
        self.stream(START, *block(0, {"type": "thinking", "thinking": ""},
                                 {"type": "thinking_delta", "thinking": "private-thought"},
                                 {"type": "signature_delta", "signature": "private-signature"}),
                    *text_block(1, "回答"), END, {"type": "message_stop"})
        answer = self.call(meter=meter)
        meter.observe_reasoning.assert_called_once_with("private-thought")
        self.assertEqual((self.parts, answer["content"]), (["回答"], "回答"))
        self.assertEqual(answer["usage"], anthropic.normalize_usage(USAGE))
        self.stream(START, *text_block(0, "部分"), {**END, "usage": {}})
        self.assertEqual(self.call()["usage"]["status"], "partial")
        self.stream(START, *text_block(0, "部分"), {"type": "message_stop"})
        self.failure("TAVERN_RESULT_UNKNOWN")

    def test_reasoning_budget_interrupt_closes_transport(self):
        meter = Mock(ids={"p_scope": "ai_chat"})
        meter.observe_reasoning.side_effect = BudgetExhausted()
        self.stream(START, *block(0, {"type": "thinking", "thinking": "private-thought"}), END)
        with self.assertRaises(BudgetExhausted):
            self.call(meter=meter)
        self.assertFalse(self.parts)
        self.connection.close.assert_called_once()

    def test_explicit_length_and_refusal_never_turn_into_success(self):
        for reason in ("max_tokens", "model_context_window_exceeded"):
            self.stream(START, *text_block(0, "部分"), {**END, "delta": {"stop_reason": reason}})
            answer = self.call()
            self.assertEqual((answer["finish_reason"], answer["content"]), ("length", "部分"))
        self.json({**MESSAGE, "stop_reason": "refusal"})
        answer = self.call()
        self.assertEqual((answer["finish_reason"], answer["content"]), ("content_filter", ""))
        self.json({**MESSAGE, "stop_reason": "pause_turn"})
        self.assertEqual(self.failure("TAVERN_RESPONSE_INVALID").usage, anthropic.normalize_usage(USAGE))

    def test_verified_search_sources_match_chat_search_with_citations_first(self):
        self.body["messages"][-1]["content"] = [{"type": "text", "text": "帮我搜"},
                                                {"type": "image_url", "image_url": {"url": "data:image/png;base64,YQ=="}}]
        self.body = chat_search.options({**self.body, "web_search": "answer"}, None)
        self.stream(START, *text_block(0, "private-progress"),
                    *block(1, SEARCH[0], {"type": "input_json_delta", "partial_json": "private-query"}),
                    *block(2, SEARCH[1]), *block(3, {"type": "text", "text": ""},
                                               {"type": "text_delta", "text": "检索结果"},
                                               {"type": "citations_delta", "citation": CITATION}), END)
        result = self.call(responses_reader=chat_search.read_response)
        request = json.loads(self.connection.request.call_args.kwargs["body"])
        self.assertEqual(request["tools"], [{"type": "web_search_20250305", "name": "web_search", "max_uses": 1}])
        self.assertNotIn("tool_choice", request)
        self.assertEqual(request["messages"][0]["content"][1]["source"]["media_type"], "image/png")
        self.assertEqual(request["output_config"], {"effort": "high"})
        self.assertIn("web_search", request["system"])
        self.assertEqual(self.parts, ["检索结果"])
        self.assertEqual(result["content"], "检索结果")
        self.assertEqual(result["sources"], [{**SOURCE, "cited": True},
                                             {"url": "https://example.org", "title": "参考来源", "cited": False}])
        self.assertEqual(result["usage"], anthropic.normalize_usage(USAGE))
        self.json({**MESSAGE, "content": [*SEARCH, {"type": "text", "text": "检索结果", "citations": [CITATION]}]})
        self.assertEqual(self.call(), {**result, "streaming": False})

    def test_required_search_fails_closed_but_auto_allows_no_search(self):
        self.body["web_search"] = "answer"
        text = {"type": "text", "text": "普通回答", "citations": [CITATION]}
        failed = {"type": "web_search_tool_result", "content": {"type": "web_search_tool_result_error"}}
        for blocks in ([text], [SEARCH[0], failed, text]):
            self.json({**MESSAGE, "content": blocks})
            answer = self.call()
            self.assertEqual((answer["content"], answer["sources"]), ("", []))
        self.body["web_search"] = "auto"
        self.json()
        self.assertEqual(self.call()["content"], "完整回答")
        self.json({**MESSAGE, "content": [SEARCH[0], failed, text]})
        self.assertEqual(self.call()["content"], "")
        self.json({**MESSAGE, "stop_reason": "max_tokens", "content": [*SEARCH, text]})
        answer = self.call(responses_reader=chat_search.read_segment)
        self.assertEqual((answer["finish_reason"], answer["content"]), ("length", "普通回答"))

    def test_cancel_before_request_and_during_response_detaches_monitor(self):
        monitor = Mock(requested=True)
        self.failure("TAVERN_CANCELLED", stop_monitor=monitor)
        self.pin.assert_not_called()
        monitor.requested = False
        self.response.getheader.return_value = "text/event-stream"

        def stop(_size):
            monitor.requested = True
            monitor.bind.call_args.args[0]()
            raise ConnectionResetError("private-body")

        self.response.read1.side_effect = stop
        self.failure("TAVERN_CANCELLED", stop_monitor=monitor)
        self.connection.sock.shutdown.assert_called_once()
        monitor.bind.assert_called_with(None)
        self.connection.close.assert_called_once()

    def test_size_limits_reject_overflow_without_losing_final_bill(self):
        self.stream(START, *text_block(0, "超长"), END)
        error = self.failure("TAVERN_RESPONSE_INVALID", max_content_bytes=5)
        self.assertEqual(error.usage, anthropic.normalize_usage(USAGE))
        self.assertFalse(self.parts)
        self.stream(START, *text_block(0, "超长"), END)
        self.failure("TAVERN_EVENT_TOO_LARGE", max_response_bytes=64)
        self.json()
        self.failure("TAVERN_RESPONSE_INVALID", max_response_bytes=100)

    def test_bad_urls_and_redirects_are_never_followed(self):
        for url in ("http://relay.example/v1/messages", "https://user:private-key@relay.example/v1/messages",
                    "https://relay.example/v1/messages?token=private-key", "https://relay.example:8080/v1/messages"):
            self.endpoint = url
            self.failure("TAVERN_ENDPOINT_INVALID")
        self.dns.assert_not_called()
        self.endpoint = "https://relay.example/v1/messages"
        self.response.status = 307
        self.failure("TAVERN_REDIRECT_BLOCKED")
        self.connection.request.assert_called_once()

    def test_errors_are_sanitized_without_automatic_retries(self):
        self.response.status = 400
        self.response.read.return_value = b'{"error":{"message":"prompt is too long: private-input"}}'
        self.failure("TAVERN_MODEL_CONTEXT_EXCEEDED")
        self.response.status = 529
        self.response.read.return_value = b'{"error":{"type":"overloaded_error","message":"private-body"}}'
        self.failure("TAVERN_MODEL_UNAVAILABLE", model_fallback=True)
        self.response.status = 200
        self.stream(START, {"type": "error", "error": {"type": "api_error", "message": "private-body"}})
        self.failure("TAVERN_RESULT_UNKNOWN")
        self.assertEqual(self.connection.request.call_count, 3)

    def test_tavern_no_delivery_is_never_set_for_partial_output_or_real_usage(self):
        meter = Mock(ids={"p_scope": "tavern"})
        self.response.status = 502
        envelope = {"type": "error", "error": {"type": "api_error", "message": "private-body"}}
        self.response.read.return_value = json.dumps(envelope).encode()
        self.assertTrue(self.failure("TAVERN_UPSTREAM_HTTP_502", meter=meter).no_delivery)
        self.response.read.return_value = json.dumps({**envelope, "usage": USAGE}).encode()
        error = self.failure("TAVERN_UPSTREAM_HTTP_502", meter=meter)
        self.assertFalse(getattr(error, "no_delivery", False))
        self.assertEqual(error.usage, anthropic.normalize_usage(USAGE))
        self.response.status = 200
        self.stream(START, *text_block(0, "部分"))
        error = self.failure("TAVERN_UPSTREAM_STREAM_INVALID", meter=meter)
        self.assertFalse(getattr(error, "no_delivery", False))
        self.connection.getresponse.side_effect = TimeoutError("private-body")
        self.assertTrue(self.failure("TAVERN_UPSTREAM_NO_RESPONSE", meter=meter).no_delivery)
