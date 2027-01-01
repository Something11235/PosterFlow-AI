"""Offline contracts for new image quotes, v3 recovery and receipt-based SVG."""

import unittest
from unittest.mock import Mock, patch

from backend import apimart_image_provider as provider, apimart_image_routes as routes, server
from tests.test_reference_delivery import image, RID, USER

TASK = "task_fixture_apimart"
BASE = "/api/apimart-images"
PLATFORM = {"X-Billing-Mode": "platform"}
OWNER = "user-" + USER


class ApimartRepricingTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.enterContext(patch.dict("os.environ", {
            "APIMART_IMAGE_API_KEY": "synthetic", "APIMART_IMAGE_RECONCILE_SECRET": "fixture"}))
        self.enterContext(patch.object(server, "enforce_rate_limit"))
        self.enterContext(patch.object(server, "require_authenticated_user", return_value=Mock(id=USER)))
        self.db = self.enterContext(patch.object(routes, "SupabaseGateway")).return_value
        self.api = self.enterContext(patch.object(provider, "api_request", return_value={"data": {"id": TASK}}))
        self.enterContext(patch.object(provider, "download_image", return_value=b"fixture"))
        self.save = self.enterContext(patch.object(server, "store_generated_image"))
        self.job = dict(id=RID, request_id=RID, model=provider.NANO3, billing_mode="platform", owner_scope=OWNER,
                        user_id=USER, status="submitted", requested_count=1, provider_task_id=TASK,
                        created_at="2026-12-29T00:00:00Z", pricing_policy_version=3,
                        pricing_resolution="2K", is_svg=True, svg_dynamic=True, svg_reserved_credits=6,
                        unit_credit_cost=6)
        self.db.rpc.return_value = {"ok": True, "job": self.job}
        self.db._request.return_value = []

    def post(self, model, tier, **kwargs):
        return self.client.post(BASE + "/generations", headers=PLATFORM, json={
            "request_id": RID, "prompt": "fixture", "platform_model": model,
            "resolution": tier, "pricing_version": 4, **kwargs})

    def test_current_price_and_exact_references_reach_reservation(self):
        for model, tier, count, price in (
            ("seedream-5-5", "1K", 5, 1.5), ("seedream-5-5", "1.5K", 4, 1),
            ("seedream-5-5", "2K", 6, 1.5), ("seedream-5-5", "2K", 7, 2),
            ("grok-imagine-image-2.0", "1K", 0, 1.5), ("grok-imagine-image-2.0", "2K", 0, 2),
            ("gemini-nano-banana-2.1", "4K", 1, 2.5), (provider.NANO3, "4K", 0, 2.5),
        ):
            with self.subTest(model=model, tier=tier, refs=count):
                self.db.rpc.reset_mock()
                refs = {"reference_images_b64": [image()] * count} if count else {}
                result = self.post(model, tier, unit_credits=price, reference_count=0, **refs)
                self.assertEqual(result.status_code, 202, result.json)
                name, args = self.db.rpc.call_args_list[0].args
                self.assertEqual(name, "begin_image_tier_job_v4")
                self.assertEqual((args["p_resolution"], args["p_reference_count"]), (tier, count))
                self.assertNotIn("p_unit_credits", args)

    def test_old_or_inconsistent_quotes_cannot_submit_expensive_orders(self):
        for model, tier, options in (
            ("seedream-5-5", "1.5K", {"reference_images_b64": [image()] * 5}),
            ("seedream-5-5", "1K", {"size": "custom", "custom_width": 2048, "custom_height": 2048,
                                    "reference_images_b64": [image()] * 7}),
            ("grok-imagine-image-2.0", "1K", {}), ("gemini-nano-banana-2.1", "4K", {}),
            (provider.NANO3, "4K", {}), (provider.NANO3, "2K", {"output_format": "svg"}),
        ):
            with self.subTest(model=model, tier=tier):
                for quote in ({"pricing_version": 3}, {"unit_credits": 1}, {"unit_credits": True}):
                    result = self.post(model, tier, **options, **quote)
                    self.assertEqual(result.status_code, 409, result.json)
                    self.assertFalse(result.json["generation_submitted"])
        self.db.rpc.assert_not_called()
        self.api.assert_not_called()

    def test_stale_v3_retry_returns_only_its_own_matching_snapshot(self):
        body = provider.build_request(provider.NANO3, {
            "prompt": "fixture", "resolution": "2K", "output_format": "svg"})
        self.db._request.return_value = [dict(self.job, svg_dynamic=False, unit_credit_cost=2,
                                              request_fingerprint=routes.image_fingerprint(body))]
        result = self.post(provider.NANO3, "2K", pricing_version=3, output_format="svg")
        self.assertEqual(result.status_code, 200)
        self.assertTrue(result.json["idempotent"])
        self.assertEqual(result.json["job"]["unit_credit_cost"], 2)
        self.assertEqual(self.db._request.call_args.kwargs["params"]["owner_scope"], "eq." + OWNER)
        changed = self.post(provider.NANO3, "2K", pricing_version=3, output_format="svg", prompt="different")
        self.assertEqual(changed.status_code, 409)
        self.db.rpc.assert_not_called()
        self.api.assert_not_called()

    def test_dynamic_svg_reserves_once_and_never_forwards_client_amounts(self):
        for tier, cap in (("1K", 2.5), ("2K", 6)):
            self.db.rpc.reset_mock()
            result = self.post(provider.NANO3, tier, output_format="svg", unit_credits=cap,
                               cost=0.01, credits_cost=0.1, p_cost_usd="12", charged_credits=0)
            self.assertEqual(result.status_code, 202, result.json)
            name, args = self.db.rpc.call_args_list[0].args
            self.assertEqual(name, "begin_nano3_svg_job_v4")
            self.assertEqual(args["p_resolution"], tier)
            self.assertNotIn("p_cost_usd", args)
            self.assertEqual(self.api.call_args.kwargs["body"], {
                "model": provider.NANO3, "n": 1, "task": "svg", "resolution": tier,
                "size": "auto", "prompt": "fixture"})
        self.api.reset_mock()
        self.db.rpc.return_value = {"ok": True, "job": self.job, "existing": True}
        response = self.post(provider.NANO3, "2K", output_format="svg", unit_credits=6)
        self.assertTrue(response.json["idempotent"])
        self.assertEqual(response.json["job"]["reserved_credits"], 6)
        self.assertNotIn("charged_credits", response.json["job"])
        self.api.assert_not_called()

    def prepare_receipt(self, **fields):
        self.db._request.return_value = [self.job]
        self.api.return_value = {"data": {"id": TASK, "status": "completed", **fields,
                                           "result": {"images": [{"url": ["source", "preview"]}]}}}
        self.completed = dict(self.job, status="completed", unit_credit_cost=3, image_keys=["fixture.png"])
        self.db.rpc.side_effect = [{"ok": True, "claimed": True, "job": self.job},
                                   {"ok": True, "job": self.completed, "balance": 10}]

    def test_only_confirmed_matching_receipt_reaches_dynamic_rpc_and_replay_never_regenerates(self):
        self.prepare_receipt(cost="0.12", credits_cost=1.2)
        result = self.client.get(BASE + "/tasks/" + RID + "?cost=1.5", headers=PLATFORM)
        self.assertEqual(result.status_code, 200, result.json)
        self.assertEqual((result.json["job"]["charged_credits"], result.json["job"]["reserved_credits"]), (3, 6))
        self.assertNotIn("0.12", str(result.json))
        claim, settle = self.db.rpc.call_args_list
        self.assertEqual(claim.args[0], "apply_image_tier_job")
        self.assertEqual(settle.args[0], "apply_dynamic_svg_job")
        self.assertEqual(settle.args[1]["p_cost_usd"], "0.12")
        self.assertEqual(settle.args[1]["p_token"], claim.args[1]["p_token"])
        self.assertEqual(len(settle.args[1]["p_images"]), 1)
        self.db._request.return_value = [self.completed]
        replay = self.client.get(BASE + "/tasks/" + RID, headers=PLATFORM)
        self.assertEqual(replay.json["job"], result.json["job"])
        self.api.assert_called_once()
        self.assertEqual(self.db.rpc.call_count, 2)

    def test_missing_or_conflicting_receipts_take_the_minimum_review_path(self):
        for fields in ({}, {"cost": True}, {"cost": "-1"}, {"cost": "NaN"}, {"cost": "1e99"},
                       {"cost": "0.12", "credits_cost": "999"}, {"cost": "0.12", "credits_cost": True},
                       {"cost": "0.12", "model": "different"}, {"cost": "0.12", "id": None}):
            with self.subTest(receipt=fields):
                self.prepare_receipt(**fields)
                result = self.client.get(BASE + "/tasks/" + RID, headers=PLATFORM)
                self.assertEqual(result.status_code, 200, result.json)
                name, params = self.db.rpc.call_args.args
                self.assertEqual(name, "apply_dynamic_svg_job")
                self.assertIsNone(params["p_cost_usd"])

    def test_automatic_reconcile_uses_same_receipt_and_save_failure_does_not_settle(self):
        self.prepare_receipt(cost=0.12)
        self.save.side_effect = OSError()
        response = self.client.post(BASE + "/reconcile", headers={"Authorization": "Bearer fixture"})
        self.assertEqual(response.json["checked"], 0)
        self.assertEqual(self.db.rpc.call_args.args[1]["p_event"], "retry")
        self.save.side_effect = None
        self.prepare_receipt(cost=0.12)
        response = self.client.post(BASE + "/reconcile", headers={"Authorization": "Bearer fixture"})
        self.assertEqual(response.json["checked"], 1)
        self.assertEqual(self.db.rpc.call_args.args[0], "apply_dynamic_svg_job")
        self.assertEqual(self.db.rpc.call_args.args[1]["p_cost_usd"], "0.12")

    def test_preexisting_svg_uses_original_ledger_even_when_query_has_cost(self):
        self.job.update(svg_dynamic=False, unit_credit_cost=2)
        self.prepare_receipt(cost=0.12)
        result = self.client.get(BASE + "/tasks/" + RID, headers=PLATFORM)
        self.assertEqual(result.status_code, 200, result.json)
        name, params = self.db.rpc.call_args.args
        self.assertEqual(name, "apply_image_tier_job")
        self.assertNotIn("p_cost_usd", params)
        self.assertNotIn("charged_credits", result.json["job"])
