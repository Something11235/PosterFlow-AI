"""Stopping a specific chat must not turn normal disconnects into cancellations."""
import json
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask

from backend import chat_routes as chat, chat_stop, tavern_routes as transport


RID = "4165c03b-f724-448f-b094-92a985168488"
IDS = {"p_user_id": "owner", "p_request_id": RID}
STREAM = {"Accept": "application/x-ndjson"}
DELTA = b'data: {"choices":[{"delta":{"reasoning_content":"hidden","content":"hello"}}]}\n\n'
FINAL = (b'data: {"choices":[{"delta":{"content":"!"},"finish_reason":"stop"}]}\n\n'
         b'data: {"choices":[],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10}}\n\n')


class ChatStopTests(unittest.TestCase):
    def setUp(self):
        self.server = SimpleNamespace(ALLOWED_ORIGINS=[], ProviderError=type("ProviderError", (Exception,), {}),
            require_authenticated_user=Mock(return_value=SimpleNamespace(id="owner")), enforce_rate_limit=Mock())
        app = self.app = Flask(__name__)
        app.testing = True
        app.register_blueprint(chat.create_chat_blueprint(self.server))
        self.client = app.test_client()
        self.payload = {"request_id": RID, "model": "gpt-6.3-astra", "messages": [{"role": "user", "content": "hello"}],
                        "auto_continue": True, "allow_stop": True}
        self.url = f"/api/chat/requests/{RID}/stop"
        self.enterContext(patch.object(chat.models, "model_settings",
                                      return_value=("https://example.com/v1/chat/completions", "key")))
        self.enterContext(patch.object(transport, "resolve_public_host", return_value=["127.0.0.1"]))
        self.conn = self.enterContext(patch.object(transport, "PinnedConnection")).return_value
        self.response = self.conn.getresponse.return_value
        self.response.status = 200
        self.response.isclosed.return_value = False
        self.response.getheader.return_value = "text/event-stream"
        self.response.read1.side_effect = [DELTA, FINAL, b""]
        self.receipts = []
        self.rpc_impl = chat.rpc
        self.ledger = self.enterContext(patch.object(chat, "rpc", side_effect=self.rpc))

    def rpc(self, operation, params):
        if operation == "begin_persistent":
            result = self.rpc("begin_stoppable", params)
            result["meter"]["run_budget"] = params["p_run_budget"]
            return result
        if operation in ("begin_stoppable", "begin"):
            return {"leader": True, "meter": {"held": "1", "available": "20",
                    "rates": {self.payload["model"]: {"input": 24, "output": 120}}}}
        if operation == "stop":
            if params["p_user_id"] != "owner":
                raise chat.ChatError("AI_CHAT_NOT_FOUND")
            return {"request": {"status": "processing", "stop_requested": params["p_signal"], "private": "hidden"}}
        self.assertEqual(operation, "finish")
        self.receipts.append(params)
        return {"request": {"request_id": RID, "status": "succeeded" if params["p_result"] else "failed"}}

    def start(self, **options):
        return self.app.test_client().post("/api/chat/messages", headers=STREAM, json={**self.payload, **options})

    def tearDown(self):
        self.assertFalse(chat_stop._active)

    def test_run_allowance_is_required_for_studio_stop_and_never_forwarded(self):
        response = self.start(persistent_budget="0.25", studio={"kind": "3d", "format": "three"})
        self.assertEqual(response.status_code, 200)
        operation, args = self.ledger.call_args.args
        self.assertEqual((operation, args["p_run_budget"], args["p_kind"]), ("begin_persistent", "0.25", "3d_free"))
        provider = json.loads(self.conn.request.call_args.kwargs["body"])
        self.assertNotIn("persistent_budget", provider)
        self.assertNotIn("allow_stop", provider)
        self.assertLessEqual(provider.get("max_completion_tokens", provider.get("max_tokens")), 2083)
        self.client.post(self.url, json={})
        response.close()
        self.assertEqual(self.receipts[0]["p_error_code"], "AI_CHAT_STOPPED")
        self.assertIsNone(self.receipts[0]["p_result"])

    def test_persistent_chat_binds_budget_without_forwarding_it(self):
        first = self.start(persistent_budget="1")
        fingerprint = self.ledger.call_args.args[1]["p_fingerprint"]
        first.get_data()
        self.assertEqual(self.receipts[0]["p_result"], {"reply": "hello!"})
        self.assertNotIn("persistent_budget", json.loads(self.conn.request.call_args.kwargs["body"]))
        self.response.read1.side_effect = [DELTA, FINAL, b""]
        second = self.start(persistent_budget="2")
        self.assertNotEqual(fingerprint, self.ledger.call_args.args[1]["p_fingerprint"])
        second.get_data()

    def test_persistent_bad_budget_never_reserves(self):
        for cap in ("0.001", None, True, 5, "-1", "100.0001", "1e0", "0.99999", "NaN", "Infinity"):
            self.assertEqual(self.start(persistent_budget=cap).status_code, 400)
        self.assertEqual(self.start(persistent_budget="1", allow_stop=False).status_code, 400)
        self.assertEqual(self.client.post("/api/chat/messages", json={**self.payload, "persistent_budget": "1"}).status_code, 400)
        self.ledger.assert_not_called()
        self.conn.request.assert_not_called()

    def test_no_uncapped_fallback_when_grant_missing(self):
        self.ledger.side_effect = lambda op, args: self.rpc("begin" if op == "begin_persistent" else op, args)
        self.assertEqual(self.start(persistent_budget="1").get_json()["status"], "failed")
        self.assertEqual(self.receipts[0]["p_error_code"], "AI_CHAT_BUDGET_UNAVAILABLE")
        self.conn.request.assert_not_called()

    def test_cap_below_initial_hold_and_input_cost_never_calls_provider(self):
        response = self.start(persistent_budget="0.01", messages=[{"role": "user", "content": "hello " * 2000}])
        response.get_data()
        self.assertEqual(self.receipts[0]["p_error_code"], "AI_CHAT_BALANCE_EXHAUSTED")
        self.conn.request.assert_not_called()

    def test_local_stop_interrupts_only_owner_and_settles_screened_text_once(self):
        response = self.start(assistant="blender")
        self.assertEqual(self.ledger.call_args.args[0], "begin_stoppable")
        self.assertEqual(self.ledger.call_args.args[1]["p_kind"], "blender")
        self.assertNotIn("allow_stop", json.loads(self.conn.request.call_args.kwargs["body"]))
        self.server.require_authenticated_user.return_value.id = "another"
        self.assertEqual(self.client.post(self.url, json={}).status_code, 404)
        self.conn.sock.shutdown.assert_not_called()
        self.server.require_authenticated_user.return_value.id = "owner"
        for _ in range(2):
            state = self.client.post(self.url, json={})
            self.assertEqual(state.get_json(), {"request_id": RID, "status": "processing", "stop_requested": True})
        self.assertEqual(self.ledger.call_args.args, ("stop", {**IDS, "p_signal": True}))
        self.assertEqual(self.receipts, [])
        response.close()
        self.assertEqual(self.receipts, [{**IDS, "p_result": {"reply": "hello"}, "p_usage": None, "p_error_code": None}])
        self.response.read1.assert_called_once()
        self.conn.sock.shutdown.assert_called_once()
        self.conn.close.assert_called_once()

    def test_remote_stop_interrupts_headers_after_transient_poll_failure(self):
        self.assertGreaterEqual(chat_stop.POLL_SECONDS, 5)
        waiting = threading.Event()
        interrupted = threading.Event()
        polls = []

        def headers():
            waiting.set()
            if not interrupted.wait(timeout=3):
                raise AssertionError("socket not interrupted")
            raise OSError()

        def remote(operation, params):
            if operation == "stop":
                polls.append(params)
                if len(polls) == 1:
                    raise chat.ChatError("AI_CHAT_DATABASE")
                return {"request": {"status": "processing", "stop_requested": waiting.wait(timeout=1)}}
            return self.rpc(operation, params)

        self.conn.getresponse.side_effect = headers
        self.conn.sock.shutdown.side_effect = lambda _: interrupted.set()
        self.ledger.side_effect = remote
        with patch.object(chat_stop, "POLL_SECONDS", 0.01):
            response = self.start(web_search="reference")
        self.assertEqual(len(polls), 2)
        self.assertEqual(polls, [{**IDS, "p_signal": False}] * 2)
        self.assertEqual(response.get_json()["status"], "failed")
        self.assertEqual(self.receipts, [{**IDS, "p_result": None, "p_usage": None, "p_error_code": "AI_CHAT_STOPPED"}])
        self.conn.close.assert_called_once()
        self.conn.request.assert_called_once()

    def test_local_stop_while_waiting_for_stream_after_disconnect(self):
        blocked, interrupted = threading.Event(), threading.Event()
        count = 0

        def stream(_):
            nonlocal count
            count += 1
            if count == 1:
                return DELTA
            blocked.set()
            if not interrupted.wait(timeout=3):
                raise AssertionError("socket not interrupted")
            raise OSError()

        self.response.read1.side_effect = stream
        self.conn.sock.shutdown.side_effect = lambda _: interrupted.set()
        response = self.start()
        with ThreadPoolExecutor(max_workers=1) as pool:
            drained = pool.submit(response.close)
            self.assertTrue(blocked.wait(timeout=1))
            self.assertEqual(self.client.post(self.url, json={}).status_code, 200)
            drained.result(timeout=1)
        self.assertEqual(self.receipts, [{**IDS, "p_result": {"reply": "hello"}, "p_usage": None, "p_error_code": None}])
        self.conn.close.assert_called_once()

    def test_ordinary_disconnect_keeps_full_reply_and_usage_without_polling_short_requests(self):
        self.start().close()
        self.assertEqual(self.ledger.call_count, 2)
        self.conn.sock.shutdown.assert_not_called()
        self.conn.close.assert_called_once()
        self.assertEqual(self.receipts[0]["p_result"], {"reply": "hello!"})
        self.assertEqual(self.receipts[0]["p_usage"]["total_tokens"], 10)

    def test_late_poll_cannot_shutdown_a_detached_connection(self):
        polling, release = threading.Event(), threading.Event()
        shutdown = Mock()

        def check():
            polling.set()
            return release.wait(timeout=2)

        with patch.object(chat_stop, "POLL_SECONDS", 0.01):
            with chat_stop.Monitor(IDS, check) as monitor:
                monitor.bind(shutdown)
                self.assertTrue(polling.wait(timeout=1))
                monitor.bind(None)
            release.set()
            monitor._thread.join(timeout=1)
            self.assertFalse(monitor._thread.is_alive())
            self.assertFalse(monitor.requested)
            shutdown.assert_not_called()

    def test_stop_during_tls_never_submits_request(self):
        self.conn.connect.side_effect = lambda: chat_stop.signal(IDS)
        self.start().close()
        self.conn.request.assert_not_called()
        self.conn.close.assert_called_once()
        self.assertEqual(self.receipts[0]["p_error_code"], "AI_CHAT_STOPPED")

    def test_terminal_counters_in_same_buffer_survive_a_racing_stop(self):
        self.response.read1.side_effect = [DELTA + FINAL.replace(b'"stop"', b'"length"')]
        response = self.start()
        self.client.post(self.url, json={})
        response.close()
        self.assertEqual(len(self.receipts), 1)
        self.assertEqual(self.receipts[0]["p_usage"]["status"], "confirmed")
        self.assertEqual(self.receipts[0]["p_usage"]["total_tokens"], 10)
        self.assertEqual(self.receipts[0]["p_result"], {"reply": "hello!"})

    def test_required_search_cannot_deliver_unverified_fragments(self):
        self.response.read1.side_effect = [b'data: {"type":"response.output_text.delta","delta":"unverified"}\n\n']
        response = self.start(web_search="answer")
        self.client.post(self.url, json={})
        response.close()
        self.assertEqual(self.receipts, [{**IDS, "p_result": None, "p_usage": None, "p_error_code": "AI_CHAT_STOPPED"}])

    def test_validation_scope_and_origin(self):
        for extra in ({"allow_stop": 1}, {"studio": {"kind": "game"}}, {"studio": {"kind": "3d"}}):
            self.assertEqual(self.start(**extra).status_code, 400)
        for headers in ({"Sec-Fetch-Site": "cross-site"}, {"Origin": "https://example.invalid"}):
            self.assertEqual(self.client.post(self.url, headers=headers, json={}).status_code, 403)
        self.assertEqual(self.client.post(self.url, json={"user_id": "another"}).status_code, 400)
        self.assertEqual(self.client.post(self.url.replace(RID, "invalid"), json={}).status_code, 400)
        self.ledger.assert_not_called()
        self.conn.request.assert_not_called()

    def test_opt_out_and_replays_do_not_open_monitors(self):
        self.ledger.return_value = {"leader": False, "request": {"status": "processing"}}
        self.ledger.side_effect = None
        with patch.object(chat_stop, "Monitor") as monitor:
            self.start(allow_stop=False).close()
            self.assertEqual(self.ledger.call_args.args[0], "begin")
            self.start().close()
            monitor.assert_not_called()
            self.conn.request.assert_not_called()

    def test_old_schema_can_only_fall_back_before_reservation(self):
        with patch.object(chat, "SupabaseGateway") as gateway:
            gateway.return_value.rpc.side_effect = [chat.SupabaseError("PGRST202", "missing"),
                                                    {"ok": True, "leader": True, "request": {}}]
            self.ledger.side_effect = self.rpc_impl
            self.assertTrue(chat.rpc("begin_stoppable", IDS)["legacy"])
            self.assertEqual([call.args[0] for call in gateway.return_value.rpc.call_args_list],
                             ["begin_stoppable_ai_chat_request", "begin_ai_chat_request"])
            gateway.return_value.rpc.side_effect = chat.SupabaseError("SUPABASE_UNAVAILABLE", "timeout")
            with self.assertRaises(chat.ChatError):
                chat.rpc("begin_stoppable", IDS)
            self.assertEqual(gateway.return_value.rpc.call_count, 3)

    def test_poll_requests_only_small_state_with_bounded_timeout(self):
        self.ledger.side_effect = self.rpc_impl
        with patch.object(chat, "SupabaseGateway") as gateway:
            gateway.return_value._request.return_value = {"ok": True, "request": {"stop_requested": True}}
            self.assertTrue(chat.stop_requested(IDS))
            gateway.return_value._request.assert_called_once_with(
                "POST", "/rest/v1/rpc/stop_ai_chat_request", body={**IDS, "p_signal": False}, timeout=2)
            gateway.return_value.rpc.assert_not_called()
