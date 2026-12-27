"""Checks the client-visible contract of the service-only health procedures."""
import time
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend import canvas_ai, chat_routes, model_badges, server, supabase_service


class HealthTest(unittest.TestCase):
    url = "/api/admin/model-health"
    model = "gpt-image-2.6-flare"
    actor = SimpleNamespace(id="11111111-1111-4111-8111-111111111111")

    def setUp(self):
        self.client = server.app.test_client()
        self.db = Mock()
        self.admin = patch.object(server, "require_admin_user", return_value=(self.actor, self.db)).start()
        patch.object(server, "enforce_rate_limit").start()
        self.addCleanup(patch.stopall)

    def test_badges_are_public_only_and_reuse_the_single_metadata_read(self):
        self.db.rpc.return_value = {
            "revision": 1, "badges": model_badges.DEFAULTS, "alerts": ["private"],
            "health": {self.model: "unstable", "gpt-6.3-astra": "paused",
                       "other-private": "paused", "seedream-5-5": {"status": "paused", "reason": "private"}},
        }
        with patch.object(model_badges, "is_supabase_configured", return_value=True), \
                patch.object(model_badges, "SupabaseGateway", return_value=self.db):
            res = self.client.get("/api/model-badges")
        self.db.rpc.assert_called_once_with("get_model_badges", {})
        self.assertEqual(res.json["health"], {"gpt-6.3-astra": "paused"})
        self.assertEqual(res.json["badges"][self.model], "hot")
        self.assertNotIn(b"private", res.data)
        self.assertEqual(res.json["badges"][self.model], "hot")

    def test_aggregates_filter_details_and_preserve_live_status(self):
        row = dict(source="platform", model=self.model, status="unstable", success=8, valid=10,
                   success_rate=80, calls=12, users=2, pending=0, timed=8, avg_ms=45000, max_ms=80000,
                   failures=dict(upstream=2, invalid=1, content=1, raw="private"),
                   live_success_rate=80, live_valid=10, prompt="private")
        now = "2026-12-17T08:00:00Z"
        self.db.rpc.return_value = dict(ok=True, updated_at=now, min_samples=5, live_hours=6,
            rows=[row, dict(row, source="custom", paused=True),
                  dict(row, model="retired"), dict(row, model="https://private")],
            alerts=[dict(model=self.model, at=now, status="unstable", log="private")])
        for hours in (1, 6, 24, 168):
            res = self.client.get(self.url + f"?hours={hours}&path=admin/model-health")
            self.assertEqual(res.status_code, 200)
            self.assertIn("no-store", res.headers["Cache-Control"])
            self.db.rpc.assert_called_with("get_admin_model_health", {"p_actor_id": self.actor.id, "p_hours": hours})
            self.assertNotIn(b"private", res.data)
            platform, custom, retired, empty = res.json["rows"][:4]
            self.assertTrue(platform["can_pause"])
            self.assertEqual(platform["success_rate"], 80)
            self.assertEqual(platform["failures"]["upstream"], 2)
            self.assertFalse(retired["can_pause"])
            self.assertFalse(custom["paused"] or custom["can_pause"])
            self.assertIsNone(custom["success_rate"])
            self.assertEqual(empty["status"], "insufficient")
            self.assertIsNone(empty["avg_ms"])
            self.assertIsNone(empty["success_rate"])

    def test_only_period_counts_reach_the_admin_timeline(self):
        end = "2026-12-17T09:00:35+00:00"
        buckets = [None] * 17 + [dict(calls=8, valid=7, success=6, prompt="private")]
        self.db.rpc.return_value = dict(ok=True, updated_at=end, period_end=end,
            live_hours=6, min_samples=5, rows=[
                dict(model=self.model, source=source, buckets=buckets) for source in ("platform","custom")])
        res = self.client.get(self.url + "?hours=6")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json["period_end"], end)
        platform, custom = res.json["rows"][:2]
        self.assertEqual(platform["buckets"], [None] * 17 + [dict(calls=8, valid=7, success=6)])
        self.assertEqual(custom["buckets"][-1]["valid"], 0)
        self.assertNotIn(b"private", res.data)

    def test_filters_and_writes_reject_unexpected_parameters(self):
        for query in ("?hours=2", "?hours=1&hours=6", "?path=unexpected", "?actor=x"):
            self.assertEqual(self.client.get(self.url + query).status_code, 400)
        change = {"model": self.model, "paused": True}
        for bad in (dict(change, paused=1), dict(change, model="unknown"), dict(change, admin="a"), {}):
            self.assertEqual(self.client.post(self.url, json=bad).status_code, 400)
        for headers in ({"Origin": "https://example.org"}, {"Sec-Fetch-Site": "cross-site"}):
            self.assertEqual(self.client.post(self.url, headers=headers, json=change).status_code, 403)
        self.db.rpc.assert_not_called()
        self.db.rpc.return_value = {"ok": True, "status": "down", "raw": "private", **change}
        res = self.client.post(self.url, json=change)
        self.assertEqual(res.json, {**change, "status": "down"})
        self.db.rpc.assert_called_once_with("set_model_pause", {"p_actor_id": self.actor.id,
                                                               "p_model": self.model, "p_paused": True})

    def test_no_admin_access_to_read_or_mutate(self):
        for status in (401, 403):
            self.admin.side_effect = server.ProviderError("ADMIN_REQUIRED", "Denied", status)
            self.assertEqual(self.client.get(self.url).status_code, status)
            self.assertEqual(self.client.post(self.url, json={}).status_code, status)
        self.db.rpc.assert_not_called()
        self.admin.side_effect = None
        self.db.rpc.return_value = {"ok": False, "code": "ADMIN_REQUIRED"}
        self.assertEqual(self.client.get(self.url).status_code, 403)
        self.db.rpc.side_effect = supabase_service.SupabaseError("OFFLINE", "private")
        res = self.client.get(self.url)
        self.assertEqual(res.status_code, 503)
        self.assertNotIn(b"private", res.data)

    def test_database_pause_propagates_before_model_submission(self):
        gateway = supabase_service.SupabaseGateway(base_url="https://example.invalid", service_key="fixture")
        error = Mock(status_code=423)
        error.json.return_value = {"code": "PT423", "message": "MODEL_PAUSED"}
        with patch.object(server, "require_authenticated_user", return_value=self.actor), \
                patch.object(chat_routes, "SupabaseGateway", return_value=gateway), \
                patch.object(chat_routes.models, "model_settings", return_value=("url", "fixture")), \
                patch.object(chat_routes.models, "provider_reply") as submit, \
                patch.object(supabase_service.requests, "request", return_value=error) as rpc:
            res = self.client.post("/api/chat/messages", json={"request_id": self.actor.id,
                "messages": [{"role": "user", "content": "hello"}]})
            self.assertEqual(res.status_code, 423)
            self.assertEqual(res.json["code"], "MODEL_PAUSED")
            self.assertFalse(res.json["generation_submitted"])
            self.assertEqual(rpc.call_count, 1)
            submit.assert_not_called()
            error.json.return_value = {"code": "PT423", "message": "unrelated"}
            with self.assertRaises(supabase_service.SupabaseError):
                gateway.rpc("unrelated", {})

    def test_canvas_fallback_does_not_submit_a_paused_model(self):
        self.db.rpc.return_value = {"ok": True, "models": {canvas_ai.MODEL_ORDER[1]: "paused"}}
        with patch.object(canvas_ai, "is_supabase_configured", return_value=True), \
                patch.object(canvas_ai, "SupabaseGateway", return_value=self.db), \
                patch.object(canvas_ai, "provider_reply",
                             side_effect=canvas_ai.TavernError("TAVERN_MODEL_TIMEOUT", "timeout", 504)) as submit:
            attempts, result, _, cause = canvas_ai.generate_text("storyboard", {}, "endpoint", "key",
                                                                 [], 80, time.monotonic() + 10)
            self.assertEqual([a["model"] for a in attempts], list(canvas_ai.MODEL_ORDER))
            self.assertEqual(attempts[1]["outcome"], "unavailable")
            self.assertEqual([c.args[2]["model"] for c in submit.call_args_list],
                             [m for i, m in enumerate(canvas_ai.MODEL_ORDER) if i != 1])
            self.assertIsNone(result)
            self.assertEqual(cause, "CANVAS_AI_RESULT_UNAVAILABLE")
