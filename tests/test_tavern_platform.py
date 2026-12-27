"""Platform orchestration with synthetic env and mocked database/provider only."""
import os
import json
import unittest
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask

from backend import tavern_platform as platform
from backend import tavern_routes as tavern
from backend.supabase_service import SupabaseError
from backend.tavern_pricing import reserve_tavern_credits


OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
REQUEST = "11111111-1111-4111-8111-111111111111"
ACTOR = "22222222-2222-4222-8222-222222222222"
USAGE = {"status": "confirmed", "input_tokens": 1000, "output_tokens": 100,
         "total_tokens": 1100, "cache_read_tokens": 0, "cache_miss_tokens": 1000, "reasoning_tokens": None}


class ProviderError(Exception):
    def __init__(self, code="AUTH_REQUIRED", status=401):
        self.code, self.status = code, status


class TavernPlatformTests(unittest.TestCase):
    def setUp(self):
        self.stack = []
        def start(patcher):
            self.stack.append(patcher)
            return patcher.start()
        self.addCleanup(lambda: [patcher.stop() for patcher in reversed(self.stack)])
        start(patch.dict(os.environ, {"PLATFORM_TAVERN_ENABLED": "true", "PLATFORM_TAVERN_API_KEY": "synthetic-platform-secret"}, clear=True))
        start(patch.object(platform, "is_supabase_configured", return_value=True))
        self.store = Mock()
        start(patch.object(platform, "TavernStore", return_value=self.store))
        self.store.ready.return_value = True
        self.record = {"request_id": REQUEST, "user_id": OWNER, "model": tavern.DEFAULT_MODEL, "kind": "chat",
                       "status": "reserved", "billing_status": "held", "reserved_credits": "0.1000",
                       "charged_credits": None, "usage": None, "response_text": None,
                       "created_at": datetime.now(timezone.utc).isoformat(), "error_code": None}
        self.store.begin.return_value = {"ok": True, "leader": True, "request": self.record, "balance": "9.9000"}
        self.settled = {**self.record, "status": "completed", "billing_status": "settled", "charged_credits": "0.0084",
                        "usage": USAGE, "response_text": "合成回复"}
        self.store.apply.return_value = {"ok": True, "request": self.settled, "balance": "9.9916"}
        self.submit = start(patch.object(tavern, "submit_chat", return_value={"content": "合成回复", "usage": USAGE}))
        self.server = SimpleNamespace(ALLOWED_ORIGINS=["https://posterflow.example"], ProviderError=ProviderError,
                                      enforce_rate_limit=Mock(), require_authenticated_user=Mock(return_value=SimpleNamespace(id=OWNER)),
                                      require_admin_user=Mock(return_value=(SimpleNamespace(id=ACTOR), Mock())))
        app = Flask(__name__)
        app.register_blueprint(tavern.create_tavern_blueprint(self.server))
        self.client = app.test_client()
        self.body = {"billing_mode": "platform", "request_id": REQUEST, "kind": "chat", "model": tavern.DEFAULT_MODEL,
                     "messages": [{"role": "system", "content": "合成设定"}, {"role": "user", "content": "你好"}],
                     "max_tokens": 1024, "temperature": 0.8}
        self.headers = {"Origin": "https://posterflow.example"}

    def post(self, body=None, headers=None):
        return self.client.post("/api/tavern/chat", json=self.body if body is None else body,
                                headers=self.headers if headers is None else headers)

    def test_fast_config_checks_server_settings_and_chat_checks_database_before_submission(self):
        response = self.client.get("/api/tavern/config")
        self.assertTrue(response.json["platform_configured"])
        self.assertTrue(response.json["pricing"]["billing_enabled"])
        self.assertNotIn("synthetic-platform-secret", response.get_data(as_text=True))
        self.store.ready.return_value = False
        self.assertEqual(response.json["model"], "deepseek-v4.1-flash")
        self.assertNotIn("fallback_pricing", response.json)
        self.store.ready.assert_not_called()
        self.assertEqual(self.post().json["code"], "TAVERN_PLATFORM_UNAVAILABLE")
        self.store.ready.assert_called_once()
        self.store.begin.assert_not_called()
        for changes in ({"PLATFORM_TAVERN_ENABLED": "false"}, {"PLATFORM_TAVERN_API_KEY": ""},
                        {"PLATFORM_TAVERN_MODEL": "unpriced"}, {"PLATFORM_TAVERN_API_ENDPOINT": "http://private.local"}):
            with patch.dict(os.environ, changes):
                self.assertFalse(self.client.get("/api/tavern/config").json["platform_configured"])
        self.submit.assert_not_called()

    def test_claude_input_rejected_before_hold_including_assist(self):
        with patch.dict(os.environ, {"PLATFORM_PPT_GPT_API_KEY": "synthetic-chat-key"}):
            catalog = self.client.get("/api/tavern/config").json
            claude = next(m for m in catalog["models"] if m["id"] == "claude-opus-5-6")
            self.assertEqual(claude["input_token_limit"], 1_000_000)
            with patch.object(platform, "count_tokens", return_value=1_000_000):
                response = self.post({**self.body, "model": claude["id"], "kind": "assist"})
                self.assertEqual(response.status_code, 413)
        self.store.begin.assert_not_called()
        self.submit.assert_not_called()

    def test_unknown_model_cannot_reserve_or_contact_provider(self):
        response = self.post({**self.body, "model": "unknown-model"})
        self.assertEqual(response.json["code"], "TAVERN_INVALID_MODEL")
        self.store.begin.assert_not_called()
        self.submit.assert_not_called()

    def test_chat_models_default_to_deepseek_and_use_the_chat_key_for_gpt(self):
        others = ["gpt-6.3-astra", "gpt-6.2-sol", "claude-opus-5-6"]
        with patch.dict(os.environ, {"PLATFORM_PPT_GPT_API_KEY": "synthetic-chat-key"}):
            response = self.client.get("/api/tavern/config")
            self.assertNotIn("synthetic-chat-key", response.text)
            self.assertEqual(response.json["model"], tavern.DEFAULT_MODEL)
            self.assertEqual([m["id"] for m in response.json["models"]], [*others, tavern.DEFAULT_MODEL])
            for row in response.json["models"][:-1]:
                self.assertEqual(row["output_limit"], 128000)
                self.assertEqual(row["pricing"]["model"], row["id"])
                self.assertIn("cache_write", row["pricing"]["rates"])
                self.assertFalse(row["supports_temperature"])
                for kind in ("chat", "summary", "assist"):
                    response = self.post({**self.body, "model": row["id"], "kind": kind})
                    self.assertTrue(response.json["success"])
                    self.assertEqual(self.store.begin.call_args.args[3]["model"], row["id"])
                    _, service_key, params = self.submit.call_args.args
                    self.assertEqual(service_key, "synthetic-chat-key")
                    self.assertEqual(params["model"], row["id"])
                    self.assertNotIn("temperature", params)
                self.assertEqual(self.post({**self.body, "model": row["id"], "max_tokens": 128001}).status_code, 400)
        self.assertEqual(self.post({**self.body, "model": others[0]}).status_code, 503)
        self.assertTrue(self.post({k: v for k, v in self.body.items() if k != "model"}).json["success"])
        self.assertEqual(self.submit.call_args.args[2]["model"], tavern.DEFAULT_MODEL)

    def test_zero_delivery_gateway_failure_refunds_only_once_and_only_after_confirmation(self):
        self.store.begin.return_value["meter"] = {"test": True}
        code = "TAVERN_UPSTREAM_HTTP_502"
        failure = tavern.TavernError(code, "上游异常", 502, uncertain=True)
        failure.no_delivery = True
        refunded = {**self.record, "status": "failed", "billing_status": "refunded", "charged_credits": "0"}
        self.store.apply.return_value = {"request": refunded}
        with patch.object(platform, "TokenMeter"), patch.object(tavern, "stream_chat", side_effect=failure) as stream:
            response = self.post()
            self.assertEqual(response.json["billing"]["status"], "refunded")
            self.assertFalse(response.json["submission_unknown"])
            self.assertIn("已退回", response.json["error"])
            self.store.apply.assert_called_once_with(OWNER, REQUEST, "rejected", error_code=code)
            self.store.begin.return_value = {"ok": True, "leader": False, "request": refunded}
            self.assertEqual(self.post().status_code, 409)
            stream.assert_called_once()
            self.store.apply.assert_called_once()
            self.store.begin.return_value["leader"] = True
            self.store.begin.return_value.update(request=self.record, meter={})
            self.store.apply.side_effect = SupabaseError("SUPABASE_UNAVAILABLE", "timeout")
            self.assertTrue(self.post().json["submission_unknown"])

    def test_gateway_usage_wins_over_a_no_delivery_marker(self):
        self.store.begin.return_value["meter"] = {"test": True}
        failure = tavern.TavernError("TAVERN_UPSTREAM_HTTP_503", "异常", 502, True)
        failure.no_delivery = True
        failure.usage = USAGE
        with patch.object(platform, "TokenMeter"), patch.object(tavern, "stream_chat", side_effect=failure):
            response = self.post()
        self.assertEqual(response.json["billing"]["status"], "settled")
        self.assertEqual(self.store.apply.call_args.args[2], "completed")
        self.assertEqual(self.store.apply.call_args.kwargs["usage"], USAGE)

    def test_long_request_reserves_against_full_utf8_content(self):
        messages = [{"role": "system", "content": "长设定" * 70000}]
        messages.extend({"role": "assistant", "content": "往事"} for _ in range(80))
        messages.append({"role": "user", "content": "本轮" * 90000})
        response = self.post({**self.body, "messages": messages})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.submit.call_count, 1)
        outgoing = self.submit.call_args.args[2]
        self.assertEqual(outgoing["messages"], messages)
        self.assertEqual(self.store.begin.call_args.args[3], outgoing)
        self.assertGreater(platform.tavern_bounds(outgoing)[0], 1_000_000)

    def test_stream_disconnect_drains_and_saves_complete_reply_once_with_original_request(self):
        def streaming(endpoint, key, body):
            self.assertFalse(body["stream"])  # transport flags do not enter the durable fingerprint.
            yield "合成"
            yield "回复"
            return {"content": "合成回复", "usage": USAGE, "streaming": True}
        headers = {**self.headers, "Accept": "application/x-ndjson"}
        with patch.object(tavern, "stream_chat", side_effect=streaming) as upstream:
            response = self.post(headers=headers)
            self.assertEqual(json.loads(next(iter(response.response))), {"type": "delta", "text": "合成"})
            self.store.apply.assert_not_called()
            response.close()
            self.store.apply.assert_called_once_with(OWNER, REQUEST, "completed", USAGE, "合成回复")
            self.store.begin.return_value = {"ok": True, "leader": False, "request": self.settled}
            replay = self.post(headers=headers)
            self.assertTrue(replay.json["idempotent"])
            self.assertEqual(replay.json["content"], "合成回复")
            upstream.assert_called_once()
            self.submit.assert_not_called()

    def test_dropped_wsgi_body_drains_even_if_response_close_hook_never_runs(self):
        def streaming(_endpoint, _key, _body):
            yield "合成"
            yield "回复"
            return {"content": "合成回复", "usage": USAGE, "streaming": True}
        with patch.object(tavern, "stream_chat", side_effect=streaming):
            with self.client.application.test_request_context("/api/tavern/chat", method="POST", json=self.body,
                    headers={**self.headers, "Accept": "application/x-ndjson"}):
                response = self.client.application.full_dispatch_request()
                events = iter(response.response)
                self.assertEqual(json.loads(next(events))["text"], "合成")
                # A write/reset error may finalize the body iterator before
                # the server can invoke the outer WSGI close callbacks.
                events.close()
                self.store.apply.assert_called_once_with(OWNER, REQUEST, "completed", USAGE, "合成回复")
                response.close()
                self.assertEqual(self.store.apply.call_count, 1)

    def test_stream_cut_short_sends_error_and_keeps_original_hold_for_review(self):
        def interrupted(*_args):
            yield "部分"
            raise tavern.TavernError("TAVERN_RESULT_UNKNOWN", "连接中断", 502, uncertain=True)
        self.store.apply.return_value = {"ok": True, "request": {**self.record, "status": "unknown", "billing_status": "awaiting_review"}}
        with patch.object(tavern, "stream_chat", side_effect=interrupted) as upstream:
            response = self.post(headers={**self.headers, "Accept": "application/x-ndjson"})
            first, last = [json.loads(line) for line in response.get_data().splitlines()]
            self.assertEqual((first["text"], last["type"], last["submission_unknown"], last["billing"]["request_id"]), ("部分", "error", True, REQUEST))
            response.close()
            self.store.apply.assert_called_once_with(OWNER, REQUEST, "unknown", error_code="TAVERN_RESULT_UNKNOWN")
            upstream.assert_called_once()

    def test_paid_call_uses_server_key_and_reserves_before_single_submission(self):
        sequence = Mock()
        sequence.attach_mock(self.store.begin, "begin")
        sequence.attach_mock(self.submit, "submit")
        sequence.attach_mock(self.store.apply, "apply")
        response = self.post()
        self.assertEqual(response.status_code, 200)
        self.assertEqual([call[0] for call in sequence.mock_calls], ["begin", "submit", "apply"])
        self.assertEqual(self.submit.call_args.args[1], "synthetic-platform-secret")
        self.assertNotIn("request_id", self.submit.call_args.args[2])
        self.assertEqual(self.store.begin.call_args.args[:3], (OWNER, REQUEST, "chat"))
        self.assertEqual(self.store.apply.call_args.args[:3], (OWNER, REQUEST, "completed"))
        self.assertEqual(response.json["billing"], {"request_id": REQUEST, "status": "settled", "reserved_credits": "0.1000", "charged_credits": "0.0084"})
        self.assertEqual(response.json["credit_balance"], "9.9916")

    def test_assist_is_independent_billed_request_kind(self):
        response = self.post({**self.body, "kind": "assist"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.store.begin.call_args.args[:3], (OWNER, REQUEST, "assist"))
        self.submit.assert_called_once()
        self.assertNotIn("kind", self.submit.call_args.args[2])

    def test_own_key_does_not_write_platform_inputs_or_bills(self):
        body = {key: value for key, value in self.body.items() if key not in {"request_id", "kind"}}
        body["billing_mode"] = "own_key"
        headers = {**self.headers, "X-Tavern-Api-Key": "synthetic-own-key"}
        response = self.post(body, headers)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["charged_credits"], 0)
        self.store.begin.assert_not_called()
        self.store.apply.assert_not_called()
        self.store.rpc.assert_not_called()
        self.submit.assert_called_once()
        self.assertNotIn("synthetic-own-key", response.get_data(as_text=True))

    def test_admin_overview_validates_range_and_uses_authenticated_actor(self):
        self.store.rpc.return_value = {"ok": True, "days": 30, "stats": {"assist": 1}, "requests": []}
        response = self.client.get("/api/tavern/admin/overview?days=30")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["stats"]["assist"], 1)
        self.assertEqual(self.store.rpc.call_args.args, ("admin_tavern_overview", {"p_actor_id": ACTOR, "p_days": 30}))
        self.store.rpc.reset_mock()
        self.assertEqual(self.client.get("/api/tavern/admin/overview?days=999").status_code, 400)
        self.store.rpc.assert_not_called()

    def test_admin_lifetime_totals_use_all_history_and_return_only_six_counters(self):
        stats = {"requests": 105, "users": 4, "chat": 80, "summary": 10, "assist": 15, "credits_spent": "1.0637"}
        self.store.rpc.return_value = {"ok": True, "scope": "all", "stats": {**stats, "input_tokens": 999}, "requests": [self.record]}
        response = self.client.get("/api/tavern/admin/overview?scope=all")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"success": True, "scope": "all", "stats": stats})
        self.assertEqual(self.store.rpc.call_args.args, ("admin_tavern_totals", {"p_actor_id": ACTOR}))
        response = self.client.get("/api/tavern/admin/overview?scope=all&path=tavern%2Fadmin%2Foverview")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["stats"], stats)
        self.store.rpc.reset_mock()
        for query in ("scope=all&days=7", "scope=all&user_id=" + OWNER,
                      "scope=all&path=another-route", "scope=all&path=tavern/admin/overview&path=tavern/admin/overview",
                      "scope=all&path=tavern/admin/overview&days=7"):
            self.assertEqual(self.client.get("/api/tavern/admin/overview?" + query).status_code, 400)
        self.store.rpc.assert_not_called()

    def test_non_admin_cannot_read_lifetime_totals(self):
        self.server.require_admin_user.side_effect = ProviderError("ADMIN_REQUIRED", 403)
        self.assertEqual(self.client.get("/api/tavern/admin/overview?scope=all").status_code, 403)
        self.store.rpc.assert_not_called()

    def test_bad_parameters_client_credentials_and_auth_fail_before_reservation(self):
        for body in ({**self.body, "request_id": "bad"}, {**self.body, "kind": "image"},
                     {**self.body, "kind": {}},
                     {**self.body, "model": "unpriced"}, {**self.body, "messages": []},
                     {**self.body, "owner": OTHER}, {**self.body, "messages": [{"role": "user", "content": "\ud800"}]}):
            self.assertEqual(self.post(body).status_code, 400)
        self.assertEqual(self.post(headers={**self.headers, "X-Tavern-Api-Key": "client-key"}).status_code, 400)
        self.assertEqual(self.post(headers={**self.headers, "X-Tavern-Endpoint": tavern.DEFAULT_ENDPOINT}).status_code, 400)
        self.server.require_authenticated_user.side_effect = ProviderError()
        self.assertEqual(self.post().status_code, 401)
        self.store.begin.assert_not_called()
        self.submit.assert_not_called()

    def test_sql_rejection_or_rate_limit_never_submits(self):
        self.store.begin.side_effect = platform.TavernPlatformError("EMAIL_UNVERIFIED", "先验证邮箱", 403)
        self.assertEqual(self.post().status_code, 403)
        self.server.enforce_rate_limit.side_effect = ProviderError()
        self.assertEqual(self.post().status_code, 429)
        self.submit.assert_not_called()

    def test_duplicate_completed_reply_replays_and_held_never_retries(self):
        self.store.begin.return_value = {"ok": True, "leader": False, "request": self.settled, "balance": "9.9916"}
        self.assertTrue(self.post().json["idempotent"])
        self.store.begin.return_value = {"ok": True, "leader": False, "request": self.record}
        response = self.post()
        self.assertEqual(response.status_code, 409)
        self.assertTrue(response.json["submission_unknown"])
        self.assertIsNone(response.json["charged_credits"])
        self.submit.assert_not_called()
        self.store.apply.assert_not_called()

    def test_begin_timeout_or_malformed_leader_never_submits_or_refunds(self):
        self.store.begin.side_effect = SupabaseError("TIMEOUT", "private transport details")
        response = self.post()
        self.assertEqual(response.status_code, 503)
        self.assertTrue(response.json["submission_unknown"])
        self.assertEqual(response.json["request_id"], REQUEST)
        self.assertIsNone(response.json["charged_credits"])
        self.assertNotIn("private transport", response.get_data(as_text=True))
        self.store.begin.side_effect = None
        self.store.begin.return_value = {"ok": True, "leader": True, "request": {**self.record, "billing_status": "refunded"}}
        self.assertEqual(self.post().status_code, 503)
        self.submit.assert_not_called()
        self.store.apply.assert_not_called()

    def test_definite_rejection_refunds_but_unknown_holds_without_retry(self):
        for uncertain, code, expected in ((False, "TAVERN_REQUEST_REJECTED", "rejected"),
                                          (False, "TAVERN_MODEL_CONTEXT_EXCEEDED", "rejected"),
                                          (False, "TAVERN_PROVIDER_REQUEST_TOO_LARGE", "rejected"),
                                          (False, "TAVERN_CONNECTION_FAILED", "not_submitted"),
                                          (True, "TAVERN_RESULT_UNKNOWN", "unknown")):
            with self.subTest(uncertain=uncertain, code=code):
                self.submit.side_effect = tavern.TavernError(code, "合成错误", 502, uncertain)
                updated = {**self.record, "status": "unknown" if uncertain else "failed",
                           "billing_status": "held" if uncertain else "refunded", "charged_credits": None if uncertain else "0.0000"}
                self.store.apply.return_value = {"ok": True, "request": updated}
                response = self.post()
                self.assertEqual(response.status_code, 502)
                self.assertEqual(self.store.apply.call_args.args[2], expected)
                self.assertEqual(response.json["charged_credits"], None if uncertain else "0.0000")
        self.assertEqual(self.submit.call_count, 5)

    def test_missing_usage_and_settlement_failure_keep_successful_reply_but_no_fake_charge(self):
        missing = {"status": "missing", **{name: None for name in platform.USAGE_FIELDS}}
        self.submit.return_value = {"content": "已返回的正文", "usage": missing}
        self.store.apply.return_value = {"ok": True, "request": {**self.record, "status": "completed", "billing_status": "awaiting_review", "usage": missing}}
        response = self.post()
        self.assertTrue(response.json["success"])
        self.assertEqual(response.json["content"], "已返回的正文")
        self.assertEqual(response.json["billing"]["status"], "awaiting_review")
        self.assertIsNone(response.json["charged_credits"])
        self.store.apply.side_effect = SupabaseError("TIMEOUT", "secret")
        response = self.post()
        self.assertTrue(response.json["success"])
        self.assertEqual(response.json["content"], "已返回的正文")
        self.assertIsNone(response.json["charged_credits"])
        self.assertEqual(self.store.apply.call_count, 2)

    def test_invalid_reply_with_trusted_usage_settles_without_fake_reply_or_model_retry(self):
        self.submit.side_effect = tavern.TavernError("TAVERN_RESPONSE_INVALID", "no reply", 502, True,
                                                   usage={**USAGE, "private": "never-expose"})
        self.store.apply.return_value = {"ok": True, "request": {**self.settled, "response_text": None}}
        response = self.post()
        self.assertEqual(response.status_code, 502)
        self.assertFalse(response.json["success"])
        self.assertEqual(response.json["code"], "TAVERN_RESPONSE_INVALID")
        self.assertFalse(response.json["submission_unknown"])
        self.assertEqual(response.json["billing"]["status"], "settled")
        self.assertEqual(response.json["charged_credits"], "0.0084")
        self.assertEqual(response.json["usage"], USAGE)
        self.assertNotIn("content", response.json)
        self.assertIn("已按实际 Token", response.json["error"])
        self.store.apply.assert_called_once_with(OWNER, REQUEST, "completed", usage=USAGE,
                                                content=None, error_code="TAVERN_RESPONSE_INVALID")
        self.submit.assert_called_once()
        # Repeating the original request is bookkeeping only, even without a
        # stored reply. It must not spend tokens or settle the same bill again.
        self.store.begin.return_value = {"ok": True, "leader": False,
                                        "request": {**self.settled, "response_text": None}}
        duplicate = self.post()
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(duplicate.json["code"], "TAVERN_REQUEST_FINISHED")
        self.assertFalse(duplicate.json["submission_unknown"])
        self.assertEqual(duplicate.json["usage"], USAGE)
        self.submit.assert_called_once()
        self.store.apply.assert_called_once()

    def test_invalid_reply_missing_or_inconsistent_usage_never_auto_charges_or_refunds(self):
        for raw in [None, {"prompt_tokens": 100},
                    {"prompt_tokens": 100, "completion_tokens": 10, "total_tokens": 999}]:
            with self.subTest(raw=raw):
                usage = tavern.normalize_usage(raw)
                self.submit.side_effect = tavern.TavernError("TAVERN_RESPONSE_INVALID", "no reply", 502, True, usage=usage)
                self.store.apply.return_value = {"ok": True, "request": {**self.record, "status": "unknown"}}
                self.store.apply.reset_mock()
                self.submit.reset_mock()
                response = self.post()
                self.assertTrue(response.json["submission_unknown"])
                self.assertIsNone(response.json["charged_credits"])
                self.assertEqual(response.json["billing"]["status"], "held")
                self.assertEqual(response.json["usage"], usage)
                self.store.apply.assert_called_once_with(OWNER, REQUEST, "unknown", error_code="TAVERN_RESPONSE_INVALID")
                self.submit.assert_called_once()

    def test_invalid_reply_over_reservation_or_unavailable_settlement_never_claims_paid_or_refunded(self):
        over = {**USAGE, "input_tokens": 1000000, "total_tokens": 1000100, "cache_miss_tokens": 1000000}
        self.submit.side_effect = tavern.TavernError("TAVERN_RESPONSE_INVALID", "no reply", 502, True, usage=over)
        self.store.apply.return_value = {"ok": True, "request": {**self.record, "status": "completed",
                                        "billing_status": "awaiting_review", "usage": over, "error_code": "TAVERN_RESERVE_EXCEEDED"}}
        response = self.post()
        self.assertTrue(response.json["submission_unknown"])
        self.assertIsNone(response.json["charged_credits"])
        self.assertEqual(response.json["billing"]["status"], "awaiting_review")
        self.assertEqual(response.json["usage"], over)
        self.store.apply.assert_called_once_with(OWNER, REQUEST, "completed", usage=over,
                                                content=None, error_code="TAVERN_RESPONSE_INVALID")
        self.store.apply.reset_mock()
        self.submit.reset_mock()
        self.store.apply.side_effect = SupabaseError("SUPABASE_UNAVAILABLE", "private diagnostic")
        response = self.post()
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.json["code"], "TAVERN_DATABASE_UNKNOWN")
        self.assertTrue(response.json["submission_unknown"])
        self.assertIsNone(response.json["charged_credits"])
        self.assertEqual(response.json["usage"], over)
        self.assertNotIn("private diagnostic", response.get_data(as_text=True))
        self.store.apply.assert_called_once()
        self.submit.assert_called_once()

    def test_failed_refund_is_unknown_and_does_not_claim_zero(self):
        self.submit.side_effect = tavern.TavernError("TAVERN_REQUEST_REJECTED", "已拒绝", 502, False)
        self.store.apply.side_effect = SupabaseError("TIMEOUT", "secret")
        response = self.post()
        self.assertTrue(response.json["submission_unknown"])
        self.assertIsNone(response.json["charged_credits"])

    def test_owner_queries_scope_by_auth_not_client_and_expire_response(self):
        expired = {**self.settled, "created_at": (datetime.now(timezone.utc) - timedelta(hours=73)).isoformat(), "api_key": "never-public"}
        self.store.get.return_value = {"ok": True, "requests": [expired]}
        response = self.client.get("/api/tavern/requests/" + REQUEST + "?user_id=" + OTHER)
        self.assertEqual(self.store.get.call_args.args, (OWNER, REQUEST))
        self.assertIsNone(response.json["request"]["content"])
        self.assertEqual(response.json["request"]["status"], "settled")
        self.assertEqual(response.json["request"]["request_status"], "completed")
        self.assertNotIn("user_id", response.json["request"])
        self.assertNotIn("never-public", response.get_data(as_text=True))

    def test_chat_default_and_explicit_limits_reach_reservation_and_provider_once(self):
        for requested, expected in ((None, 393216), (1024, 1024), (128, 128)):
            body = {key: value for key, value in self.body.items() if key != "max_tokens"}
            if requested is not None:
                body["max_tokens"] = requested
            self.assertTrue(self.post(body).json["success"])
            self.assertEqual(self.store.begin.call_args.args[3]["max_tokens"], expected)
            self.assertEqual(self.submit.call_args.args[2]["max_tokens"], expected)
        self.assertEqual(self.post({**self.body, "max_tokens": 393217}).status_code, 400)
        self.assertEqual((self.store.begin.call_count, self.submit.call_count, self.store.apply.call_count), (3, 3, 3))

    def test_long_reply_only_recovered_from_detail_and_replay_without_rebilling(self):
        text = "文" * (1024 * 1024)
        record = {**self.settled, "response_text": text}
        self.store.get.return_value = {"ok": True, "requests": [record]}
        self.assertIsNone(self.client.get("/api/tavern/requests").json["requests"][0]["content"])
        detail = self.client.get("/api/tavern/requests/" + REQUEST)
        self.assertEqual(detail.json["request"]["content"], text)
        self.assertLess(len(detail.data), 4 * 1024 * 1024)
        self.assertIsNone(platform.public_request(record, admin=True)["content"])
        self.assertIsNone(platform.public_request({**record, "response_text": text + "x"})["content"])
        self.store.begin.return_value = {"ok": True, "leader": False, "request": record}
        replay = self.post(headers={**self.headers, "Accept": "application/x-ndjson"})
        self.assertEqual(replay.json["content"], text)
        self.assertLess(len(replay.data), 4 * 1024 * 1024)
        self.submit.assert_not_called()
        self.store.apply.assert_not_called()

    def test_response_recovery_obeys_three_day_expiry_and_admin_privacy(self):
        now = datetime(2026, 11, 14, tzinfo=timezone.utc)
        with patch.object(platform, "datetime", wraps=datetime) as clock:
            clock.now.return_value = now
            for age in (13, 48, 71):
                for explicit_expiry in (False, True):
                    with self.subTest(age=age, explicit_expiry=explicit_expiry):
                        created = now - timedelta(hours=age)
                        record = {**self.settled, "created_at": created.isoformat()}
                        if explicit_expiry:
                            record["response_expires_at"] = (created + timedelta(hours=72)).isoformat()
                        self.assertEqual(platform.public_request(record)["content"], "合成回复")
                        self.assertIsNone(platform.public_request(record, admin=True)["content"])
            for expires in (now, now - timedelta(seconds=1), now + timedelta(hours=73)):
                record = {**self.settled, "created_at": (now - timedelta(hours=1)).isoformat(),
                          "response_expires_at": expires.isoformat()}
                self.assertIsNone(platform.public_request(record)["content"])
                self.assertEqual(platform.public_request(record)["charged_credits"], "0.0084")

    def test_retained_inputs_are_excluded_from_owner_and_admin_billing_responses(self):
        record = {**self.settled, "input_text": "private current input",
                  "input_expires_at": (datetime.now(timezone.utc) + timedelta(hours=72)).isoformat()}
        self.store.get.return_value = {"ok": True, "requests": [record]}
        self.store.rpc.return_value = {"ok": True, "requests": [record]}
        for route in ("/api/tavern/requests/" + REQUEST, "/api/tavern/admin/requests"):
            response = self.client.get(route)
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("private current input", response.get_data(as_text=True))
            self.assertNotIn("input_text", response.get_data(as_text=True))
            self.assertNotIn("input_expires_at", response.get_data(as_text=True))

    def test_admin_identity_from_auth_and_usage_verified_not_body_actor(self):
        self.store.rpc.return_value = {"ok": True, "request": self.settled}
        body = {"user_id": OWNER, "action": "settle", "usage": {**USAGE, "api_key": "strip"}, "reason": "核对服务商账单"}
        route = "/api/tavern/admin/requests/" + REQUEST + "/resolve"
        self.assertEqual(self.client.post(route, json={**body, "actor_id": OWNER}).status_code, 400)
        self.assertEqual(self.client.post(route, json={**body, "usage": {**USAGE, "input_tokens": None}}).status_code, 400)
        response = self.client.post(route, json=body)
        self.assertEqual(response.status_code, 200)
        args = self.store.rpc.call_args.args[1]
        self.assertEqual(args["p_actor_id"], ACTOR)
        self.assertEqual(args["p_user_id"], OWNER)
        self.assertNotIn("api_key", args["p_usage"])
        self.assertIsNone(response.json["request"]["content"])
        self.server.require_admin_user.side_effect = ProviderError("ADMIN_REQUIRED", 403)
        self.assertEqual(self.client.get("/api/tavern/admin/requests").status_code, 403)

    def test_disabled_new_billing_still_allows_existing_owner_query_and_admin_review(self):
        self.store.get.return_value = {"ok": True, "requests": [self.settled]}
        self.store.rpc.return_value = {"ok": True, "requests": [self.settled], "request": self.settled}
        with patch.dict(os.environ, {"PLATFORM_TAVERN_ENABLED": "false", "PLATFORM_TAVERN_API_KEY": ""}):
            self.assertEqual(self.post().status_code, 503)
            response = self.client.get("/api/tavern/requests/" + REQUEST)
            self.assertEqual(response.json["request"]["content"], "合成回复")
            response = self.client.get("/api/tavern/admin/requests")
            self.assertIsNone(response.json["requests"][0]["content"])
            response = self.client.post("/api/tavern/admin/requests/" + REQUEST + "/resolve",
                                        json={"user_id": OWNER, "action": "refund", "reason": "已核对服务账单"})
            self.assertEqual(response.status_code, 200)
            self.assertIsNone(response.json["request"]["content"])
        self.submit.assert_not_called()

    def test_admin_nested_invalid_parameters_fail_before_rpc(self):
        body = {"user_id": OWNER, "action": "settle", "usage": USAGE, "reason": "核对服务商账单"}
        route = "/api/tavern/admin/requests/" + REQUEST + "/resolve"
        for changes in ({"action": {}}, {"reason": "短"}, {"reason": "字" * 501},
                        {"reason": "含有空字符\x00的核对原因"}, {"reason": "含有控制字符\x1f的核对原因"},
                        {"usage": {**USAGE, "status": {}}}, {"usage": {**USAGE, "input_tokens": True}}):
            with self.subTest(changes=changes):
                self.assertEqual(self.client.post(route, json={**body, **changes}).status_code, 400)
        self.store.rpc.assert_not_called()

    def test_summary_uses_same_reservation_without_sending_kind_to_provider(self):
        response = self.post({**self.body, "kind": "summary"})
        self.assertTrue(response.json["success"])
        self.assertEqual(self.store.begin.call_args.args[2], "summary")
        self.assertNotIn("kind", self.submit.call_args.args[2])


class TavernReservationTests(unittest.TestCase):
    def test_retry_transient_settlement_only(self):
        with patch.object(platform, "SupabaseGateway") as gateway:
            rpc = gateway.return_value.rpc
            rpc.side_effect = [SupabaseError("40001", "retry"), {"ok": True}]
            platform.TavernStore().apply(OWNER, REQUEST, "rejected")
            self.assertEqual(rpc.call_count, 2)
            self.assertEqual(rpc.call_args_list[0], rpc.call_args_list[1])
            rpc.reset_mock()
            rpc.side_effect = SupabaseError("PT403", "denied")
            with self.assertRaises(SupabaseError):
                platform.TavernStore().apply(OWNER, REQUEST, "rejected")
            rpc.assert_called_once()

    def test_nul_reply_is_not_stored_but_real_usage_remains_settleable(self):
        with patch.object(platform, "SupabaseGateway") as gateway:
            gateway.return_value.rpc.return_value = {"ok": True}
            platform.TavernStore().apply(OWNER, REQUEST, "completed", USAGE, "真实\x00正文")
            name, payload = gateway.return_value.rpc.call_args.args
            self.assertEqual(name, "apply_tavern_request")
            self.assertIsNone(payload["p_response_text"])
            self.assertEqual(payload["p_usage"], USAGE)

    def test_reservation_accounts_for_utf8_and_max_output_and_is_not_actual_usage(self):
        body = tavern.build_chat_request({"messages": [{"role": "user", "content": "中"}], "max_tokens": 64})
        before = deepcopy(body)
        amount = reserve_tavern_credits(body)
        # 1024 framing + 3 UTF-8 bytes + 4 role bytes + 64 per-message;
        # uncached input 1095 * 6 + max output 64 * 24, ceil once.
        self.assertEqual(amount, "0.0082")
        self.assertEqual(body, before)
        body["max_tokens"] = 4096
        self.assertGreater(Decimal(reserve_tavern_credits(body)), Decimal(amount))

    def test_gateway_retains_only_current_input_for_all_billed_kinds(self):
        with patch.object(platform, "SupabaseGateway") as gateway:
            gateway.return_value.rpc.return_value = {"ok": True}
            store = platform.TavernStore()
            body = tavern.build_chat_request({"messages": [
                {"role": "system", "content": "private system setting"},
                {"role": "user", "content": "previous user input"},
                {"role": "assistant", "content": "previous assistant reply"},
                {"role": "user", "content": "本轮输入\n含 emoji：🌙"},
            ]})
            original = deepcopy(body)
            fingerprints = set()
            for kind in ("chat", "summary", "assist"):
                with self.subTest(kind=kind):
                    store.begin(OWNER, REQUEST, kind, body, tavern.DEFAULT_ENDPOINT)
                    name, payload = gateway.return_value.rpc.call_args.args
                    self.assertEqual(name, "begin_tavern_request_with_bounds")
                    self.assertEqual(payload["p_input_text"], "本轮输入\n含 emoji：🌙")
                    self.assertEqual((payload["p_input_bound"], payload["p_output_bound"]), platform.tavern_bounds(body))
                    self.assertEqual(payload["p_user_id"], OWNER)
                    self.assertEqual(payload["p_kind"], kind)
                    self.assertEqual(len(payload["p_fingerprint"]), 64)
                    self.assertEqual(set(payload), {"p_user_id", "p_request_id", "p_fingerprint", "p_model",
                                                    "p_kind", "p_input_bound", "p_output_bound", "p_input_text"})
                    for private in ("private system setting", "previous user input", "previous assistant reply",
                                    tavern.DEFAULT_ENDPOINT, "api_key"):
                        self.assertNotIn(private, str(payload))
                    fingerprints.add(payload["p_fingerprint"])
            self.assertEqual(len(fingerprints), 3)
            self.assertEqual(body, original)

    def test_retained_input_replay_keeps_fingerprint_and_preserves_full_length(self):
        with patch.object(platform, "SupabaseGateway") as gateway:
            gateway.return_value.rpc.return_value = {"ok": True, "leader": False}
            store = platform.TavernStore()
            body = tavern.build_chat_request({"messages": [{"role": "user", "content": "中" * 200000}]})
            first = store.begin(OWNER, REQUEST, "chat", body, tavern.DEFAULT_ENDPOINT)
            first_payload = deepcopy(gateway.return_value.rpc.call_args.args[1])
            second = store.begin(OWNER, REQUEST, "chat", body, tavern.DEFAULT_ENDPOINT)
            self.assertFalse(first["leader"])
            self.assertFalse(second["leader"])
            self.assertEqual(gateway.return_value.rpc.call_args.args[1], first_payload)
            self.assertEqual(first_payload["p_input_text"], "中" * 200000)
            self.assertNotIn("p_input_expires_at", first_payload)

    def test_nul_input_is_replaced_only_in_retained_copy(self):
        with patch.object(platform, "SupabaseGateway") as gateway:
            gateway.return_value.rpc.return_value = {"ok": True}
            store = platform.TavernStore()
            body = tavern.build_chat_request({"messages": [{"role": "user", "content": "前文\x00后文"}]})
            store.begin(OWNER, REQUEST, "chat", body, tavern.DEFAULT_ENDPOINT)
            first_payload = deepcopy(gateway.return_value.rpc.call_args.args[1])
            self.assertEqual(first_payload["p_input_text"], "前文\ufffd后文")
            self.assertEqual(body["messages"][-1]["content"], "前文\x00后文")
            body["messages"][-1]["content"] = "前文\ufffd后文"
            store.begin(OWNER, REQUEST, "chat", body, tavern.DEFAULT_ENDPOINT)
            replacement_payload = gateway.return_value.rpc.call_args.args[1]
            self.assertEqual(first_payload["p_input_text"], replacement_payload["p_input_text"])
            self.assertNotEqual(first_payload["p_fingerprint"], replacement_payload["p_fingerprint"])


if __name__ == "__main__":
    unittest.main()
