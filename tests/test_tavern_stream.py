import http.client
import json
import time
import unittest
from unittest.mock import Mock, patch

from backend import tavern_routes as tavern
from backend.tavern_stream import IncompleteStream, completion_deltas


class StreamAccountingTests(unittest.TestCase):
    usage = {"prompt_tokens": 9, "completion_tokens": 2, "total_tokens": 11}

    def read(self, frames):
        chunks = [("data: " + (frame if isinstance(frame, str) else json.dumps(frame)) + "\n\n").encode()
                  for frame in frames]
        work = completion_deltas(chunks, tavern.normalize_usage, 65536, tavern.invalid_reply)
        output = []
        try:
            while True:
                delta = next(work)
                if delta is not None:
                    output.append(delta)
        except StopIteration as completed:
            return "".join(output), completed.value

    def test_terminal_choice_and_final_usage_survive_missing_done(self):
        choice = {"choices": [{"delta": {"content": "完成"}, "finish_reason": "stop"}]}
        for frames in ([choice, {"choices": [], "usage": self.usage}], [{**choice, "usage": self.usage}]):
            text, result = self.read(frames)
            self.assertEqual(text, result["content"])
            self.assertEqual(result["usage"]["total_tokens"], 11)
        with self.assertRaises(IncompleteStream):
            self.read([{"choices": [{"delta": {"content": "部分"}}]}, {"choices": [], "usage": self.usage}])

    def test_utf8_limit_rejects_excess_without_losing_real_usage_or_publishing_overflow(self):
        frames = [{"choices": [{"delta": {"content": "字"}}]},
                  {"choices": [{"delta": {"content": "续"}, "finish_reason": "length"}]},
                  {"choices": [], "usage": self.usage}]
        work = completion_deltas([("data: " + json.dumps(frame) + "\n\n").encode() for frame in frames],
                                 tavern.normalize_usage, 65536, tavern.invalid_reply,
                                 max_content_bytes=5, structured=True)
        self.assertEqual(next(work), "字")
        with self.assertRaises(tavern.TavernError) as caught:
            next(work)
        self.assertEqual(caught.exception.usage["total_tokens"], 11)

    def test_interim_usage_is_never_charged_and_missing_reply_keeps_final_usage(self):
        text, result = self.read([
            {"choices": [{"delta": {"content": "a"}}], "usage": self.usage},
            {"choices": [], "usage": self.usage},
            {"choices": [{"delta": {"content": "b"}, "finish_reason": "stop"}]},
            "[DONE]",
        ])
        self.assertEqual(text, "ab")
        self.assertEqual(result["usage"]["status"], "missing")
        with self.assertRaises(tavern.TavernError) as caught:
            self.read([{"choices": [{"delta": {"reasoning_content": "private"}, "finish_reason": "length"}]},
                       {"choices": [], "usage": self.usage}, "[DONE]"])
        self.assertEqual(caught.exception.code, "TAVERN_RESPONSE_INVALID")
        self.assertEqual(caught.exception.usage["total_tokens"], 11)


class TavernTransportTests(unittest.TestCase):
    usage = {"prompt_tokens": 7, "completion_tokens": 2, "total_tokens": 9}
    choice = {"choices": [{"delta": {"content": "完成"}, "finish_reason": "stop"}]}

    def setUp(self):
        self.connection = Mock()
        self.response = self.connection.getresponse.return_value
        self.response.status = 200
        self.response.getheader.return_value = "text/event-stream"
        self.response.isclosed.return_value = False
        self.output = []

    def run_request(self, scope="tavern"):
        meter = Mock(ids={"p_scope": scope}) if scope else None
        body = {"stream": True, "messages": [{"role": "user", "content": "private-input"}]}
        with patch.object(tavern, "resolve_public_host", return_value=["192.0.2.1"]), \
                patch.object(tavern, "PinnedConnection", return_value=self.connection), \
                patch.object(tavern.threading, "Timer"):
            work = tavern.provider_reply(tavern.DEFAULT_ENDPOINT, "private-api-key", body,
                                         time.monotonic() + 60, meter=meter)
            try:
                while True:
                    self.output.append(next(work))
            except StopIteration as done:
                return done.value

    def failure(self, scope="tavern"):
        self.connection.reset_mock()
        with self.assertRaises(tavern.TavernError) as caught:
            self.run_request(scope)
        self.connection.request.assert_called_once()
        self.connection.close.assert_called_once()
        error = caught.exception
        self.assertNotIn("private-", str(vars(error)))
        self.assertTrue(error.uncertain)
        return error

    def stream(self, *frames):
        self.response.read1.side_effect = [
            frame if isinstance(frame, Exception) else ("data: " + json.dumps(frame) + "\n\n").encode()
            for frame in frames
        ] + [b""]

    def test_complete_usage_frame_may_omit_choices_only_after_terminal_choice(self):
        self.stream(self.choice, {"id": "private-id", "usage": self.usage})
        result = self.run_request()
        self.assertEqual(self.output, ["完成"])
        self.assertEqual(result["usage"], tavern.normalize_usage(self.usage))
        self.assertNotIn("private-", str(result))
        for frames in [
            [{"usage": self.usage}],
            [self.choice, {"usage": {"completion_tokens": 2}}],
            [self.choice, {"usage": self.usage, "error": {"message": "private-body"}}],
            [self.choice, {"usage": self.usage, "delta": {"content": "private-body"}}],
            [{"choices": [], "usage": self.usage}, self.choice],
        ]:
            with self.subTest(frames=frames):
                self.stream(*frames)
                error = self.failure()
                self.assertEqual(error.code, "TAVERN_UPSTREAM_STREAM_INVALID")
                self.assertFalse(getattr(error, "no_delivery", False))

    def test_only_confirmed_final_usage_survives_a_reset(self):
        for failure in (ConnectionResetError(), http.client.IncompleteRead(b"private-tail"), TimeoutError()):
            self.stream({**self.choice, "usage": self.usage}, failure)
            result = self.run_request()
            self.assertEqual((result["content"], result["usage"]["total_tokens"]), ("完成", 9))
        for frame in [self.choice,
                      {**self.choice, "usage": {**self.usage, "total_tokens": 10}},
                      {"choices": [{"delta": {"content": "部分"}}], "usage": self.usage}]:
            self.stream(frame, ConnectionResetError("private-body"))
            error = self.failure()
            self.assertEqual(error.code, "TAVERN_UPSTREAM_INTERRUPTED")
            self.assertFalse(getattr(error, "no_delivery", False))

    def test_no_response_flag_is_limited_to_getresponse_timeout_or_reset(self):
        for exc in (TimeoutError(), ConnectionResetError(), http.client.RemoteDisconnected()):
            self.connection.getresponse.side_effect = exc
            error = self.failure()
            self.assertEqual(error.code, "TAVERN_UPSTREAM_NO_RESPONSE")
            self.assertTrue(error.no_delivery)
            self.assertIsNone(error.usage)
        self.connection.getresponse.side_effect = None
        self.connection.request.side_effect = TimeoutError("private-url")
        self.assertFalse(getattr(self.failure(), "no_delivery", False))
        self.connection.request.side_effect = None
        self.stream(TimeoutError("private-url"))
        self.assertFalse(getattr(self.failure(), "no_delivery", False))

    def test_gateway_failure_needs_complete_error_only_body(self):
        for status in (502, 503, 504):
            self.response.status = status
            for raw in (b"", b"Bad Gateway", b'{"error":{"message":"private-input","code":"unavailable"}}'):
                self.response.read.return_value = raw
                error = self.failure()
                self.assertEqual(error.code, f"TAVERN_UPSTREAM_HTTP_{status}")
                self.assertTrue(error.no_delivery)
                self.assertIsNone(error.usage)
        for body in [{"error": "private-body", "usage": self.usage},
                     {"error": {"message": "private-body", "usage": self.usage}}]:
            self.response.read.return_value = json.dumps(body).encode()
            error = self.failure()
            self.assertEqual(error.usage, tavern.normalize_usage(self.usage))
            self.assertFalse(getattr(error, "no_delivery", False))
        for raw in (b'{"error":"bad","usage":null}', b'{"error":"bad","choices":[]}',
                    b'{"error":{"message":"bad","result":"private-body"}}', b"invalid",
                    b" " * 16385, b'{"error":'):
            self.response.read.return_value = raw
            self.assertFalse(getattr(self.failure(), "no_delivery", False))
        self.response.read.return_value = b""
        self.response.length = 2
        self.assertFalse(getattr(self.failure(), "no_delivery", False))
        self.response.read.side_effect = TimeoutError("private-body")
        self.assertFalse(getattr(self.failure(), "no_delivery", False))

    def test_shared_transport_keeps_original_handling_outside_metered_tavern(self):
        for scope in (None, "ai_chat", "ppt", "canvas"):
            with self.subTest(scope=scope):
                self.response.status = 502
                self.response.read.return_value = b""
                error = self.failure(scope)
                self.assertEqual(error.code, "TAVERN_RESULT_UNKNOWN")
                self.assertFalse(getattr(error, "no_delivery", False))
                self.response.status = 200
                self.connection.getresponse.side_effect = ConnectionResetError()
                self.assertEqual(self.failure(scope).code, "TAVERN_RESULT_UNKNOWN")
                self.connection.getresponse.side_effect = None
                self.stream(self.choice, {"usage": self.usage})
                self.assertEqual(self.failure(scope).code, "TAVERN_RESULT_UNKNOWN")
                self.stream({**self.choice, "usage": self.usage}, TimeoutError())
                self.assertEqual(self.failure(scope).code, "TAVERN_RESULT_UNKNOWN")
