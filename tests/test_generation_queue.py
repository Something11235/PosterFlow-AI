import unittest
from types import SimpleNamespace
from unittest.mock import Mock
from uuid import uuid4

from flask import Flask, Response
from backend import generation_queue as queue


class QueueTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        app.testing = True
        user = SimpleNamespace(id=str(uuid4()))
        self.gateway = Mock()
        self.handler = Mock(return_value="ok")
        self.server = SimpleNamespace(
            app=app, is_supabase_configured=lambda: True, ALLOWED_ORIGINS=[],
            optional_authenticated_user=Mock(return_value=user), require_authenticated_user=lambda: user,
            SupabaseGateway=lambda: self.gateway, SupabaseError=RuntimeError,
        )
        queue.install(self.server)
        self.url = "/api/seed-audio/generations"
        app.add_url_rule(self.url, "generate", lambda: self.handler(), methods=["POST"])
        self.client = app.test_client()
        self.rid, self.ticket = str(uuid4()), str(uuid4())
        self.body = {"parameters": {"model": "doubao-seed-tts-3.0", "prompt": "test"}, "request_id": self.rid}

    def test_wait_claim_and_release(self):
        rpc = self.gateway.rpc
        rpc.side_effect = [{"state":"waiting","ticket":self.ticket,"ahead":2},
                           {"state":"ready"}, {"state":"running","ticket":self.ticket}, {"state":"closed"}]
        reply = self.client.post(self.url, json=self.body)
        self.assertEqual(reply.status_code, 429)
        self.assertEqual(reply.json["lane"], "tts")
        self.assertFalse(reply.json["generation_submitted"])
        self.handler.assert_not_called()
        self.assertEqual(self.client.post("/api/generation-queue/poll",
                        json={"ticket": self.ticket, "lane":"tts"}).json["state"], "ready")
        self.assertEqual(self.client.post(self.url, json=self.body, headers={"X-Generation-Ticket": self.ticket}).data, b"ok")
        self.handler.assert_called_once()
        calls = [c.args[1] for c in rpc.call_args_list]
        self.assertEqual([c["p_action"] for c in calls], ["enter","poll","claim","finish"])
        self.assertEqual(calls[2]["p_request"], self.rid)
        self.assertNotIn("prompt", str(calls))

    def test_stream_retains_slot_until_exhausted(self):
        self.gateway.rpc.return_value = {"state":"running","ticket":self.ticket}
        self.handler.return_value = Response(iter(["first", "second"]))
        reply = self.client.post(self.url, json=self.body, buffered=False)
        self.assertEqual(self.gateway.rpc.call_count, 1)
        self.assertEqual(reply.data, b"firstsecond")
        reply.close()
        self.assertEqual(self.gateway.rpc.call_count, 2)

    def test_failure_before_and_after_submit(self):
        self.gateway.rpc.side_effect = [RuntimeError(), {"state":"running","ticket":self.ticket}, RuntimeError()]
        reply = self.client.post(self.url, json=self.body)
        self.assertFalse(reply.json["generation_submitted"])
        self.handler.assert_not_called()
        self.assertEqual(self.client.post(self.url, json=self.body).data, b"ok")

    def test_bypass(self):
        self.client.post(self.url, json={}, headers={"X-Billing-Mode":"own_key"})
        self.gateway.rpc.assert_not_called()
        self.server.optional_authenticated_user.assert_not_called()
        self.assertIsNone(queue.platform_lane("/api/chat/custom", {}, {}))
        self.assertIsNone(queue.platform_lane("/api/apimart-images/generations", {}, {}))
        self.assertIsNone(queue.platform_lane("/api/tavern/chat", {"billing_mode":"own_key"}, {}))
        for url, lane in queue.ROUTES.items():
            self.assertEqual(queue.platform_lane(url, {}, {"X-Billing-Mode":"platform"}), lane)
