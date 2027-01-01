"""Exercise the Flask -> billing RPC and APIMart boundaries without outside requests."""
import base64
import hashlib
import io
import unittest
from unittest.mock import Mock, call, patch

from PIL import Image

from backend import apimart_image_provider as provider, apimart_image_routes as routes, prompt_history, server
from tests.test_apimart_images import REQUEST, TASK, USER
from tests.test_midjourney_provider import CREATED, GRID, NIJI, PARENT, V8, V9

OWNER = "user-" + USER
SOURCE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
JOB = "33333333-3333-4333-8333-333333333333"
ENDPOINT = "/api/apimart-images"
KEY = "synthetic-platform"
PLATFORM = {"X-Billing-Mode": "platform"}
V9_RPC = "begin_midjourney_v9_image_job"


def reference(color):
    stream = io.BytesIO()
    Image.new("RGB", (8, 8), color).save(stream, format="PNG")
    return "data:image/png;base64," + base64.b64encode(stream.getvalue()).decode()


class MidjourneyRouteTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.enterContext(patch.dict("os.environ", {"APIMART_IMAGE_API_KEY": KEY}))
        self.enterContext(patch.object(server, "enforce_rate_limit"))
        self.enterContext(patch.object(server, "require_authenticated_user", return_value=Mock(id=USER)))
        self.enterContext(patch.object(server, "set_optional_storage_scope", return_value=Mock(id=USER)))
        self.db = self.enterContext(patch.object(routes, "SupabaseGateway")).return_value
        self.api = self.enterContext(patch.object(provider, "api_request", return_value=CREATED))
        self.download = self.enterContext(patch.object(provider, "download_image", return_value=b"result"))
        self.save = self.enterContext(patch.object(server, "store_generated_image"))
        self.job = dict(id=JOB, request_id=REQUEST, owner_scope=OWNER, model=V8, billing_mode="platform",
                        status="submitted", requested_count=4, provider_task_id=TASK, image_keys=[],
                        created_at="2026-12-18T12:00:00Z", pricing_policy_version=3, mj_action="imagine",
                        mj_speed="relax", mj_hd=False, unit_credit_cost=1.5)
        self.db.rpc.return_value = {"ok": True, "job": self.job, "balance": 94}
        self.parent = dict(self.job, request_id=SOURCE, provider_task_id=PARENT, status="completed",
                           image_keys=["a.png", "b.png", "c.png", "d.png"])

    def post(self, headers=PLATFORM, **fields):
        return self.client.post(ENDPOINT + "/generations", headers=headers,
                                json={"platform_model": V8, "request_id": REQUEST, "prompt": "海岸", **fields})

    def query(self):
        return self.client.get(ENDPOINT + "/tasks/" + REQUEST, headers=PLATFORM)

    def reservation(self, rpc="begin_midjourney_image_job"):
        begin, submitted = self.db.rpc.call_args_list
        self.assertEqual(begin.args[0], rpc)
        params = begin.args[1]
        self.assertRegex(params["p_fingerprint"], r"^[0-9a-f]{64}$")
        self.assertEqual(submitted, call("apply_image_tier_job", {
            "p_owner": params["p_owner"], "p_request": REQUEST, "p_event": "submitted", "p_task": TASK,
        }))
        self.assertEqual(self.api.call_args.kwargs["request_id"], JOB)
        return params

    def test_text_generation_reserves_four_and_replay_never_resubmits(self):
        response = self.post()
        self.assertEqual(response.status_code, 202, response.json)
        params = self.reservation()
        self.assertEqual(params, dict(p_owner=OWNER, p_user=USER, p_request=REQUEST, p_mode="platform",
                                      p_model=V8, p_count=4, p_prompt="海岸", p_reference_count=0,
                                      p_speed="relax", p_action="imagine", p_hd=False,
                                      p_fingerprint=params["p_fingerprint"]))
        self.api.assert_called_once_with("POST", "/midjourney/generations", KEY,
                                         body={"version": "8.2", "prompt": "海岸", "speed": "relax"},
                                         request_id=JOB)
        self.assertEqual(response.json["credit_balance"], 94)
        for field in ("mj_speed", "mj_action", "mj_hd", "unit_credit_cost"):
            self.assertEqual(response.json["job"][field], self.job[field])
        for field in ("provider_task_id", "owner_scope", "id"):
            self.assertNotIn(field, response.json["job"])
        self.db.rpc.return_value = {"ok": True, "existing": True, "job": self.job}
        response = self.post()
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json["idempotent"])
        self.assertEqual(self.db.rpc.call_args, call("begin_midjourney_image_job", params))
        self.db.record_image_settings.assert_called_once()
        self.api.assert_called_once()

    def test_v9_config_and_generation_reserve_the_exact_tier_and_replay_safely(self):
        models = self.client.get(ENDPOINT + "/config").json["models"]
        self.assertEqual([m["model"] for m in models[-3:]], [V9, V8, NIJI])
        spec = models[-3]
        self.assertEqual(spec["speed_credit_costs"], {"fast": 2})
        self.assertTrue(spec["canvas_edit"])
        self.assertEqual(spec["mj_credit_costs"], {"standard": 2, "hd": 3, "thinking": 4, "hd_thinking": 5})
        fingerprints = set()
        for hd, thinking, unit in ((False, False, 2), (True, False, 3), (False, True, 4), (True, True, 5)):
            with self.subTest(hd=hd, thinking=thinking):
                self.db.rpc.reset_mock()
                self.api.reset_mock()
                self.job.update(model=V9, mj_speed="fast", mj_hd=hd, mj_thinking=thinking, unit_credit_cost=unit)
                fields = {"platform_model": V9, "mj_hd": hd, "mj_thinking": thinking}
                self.db.rpc.return_value = {"ok": True, "job": self.job, "balance": 100 - unit * 4}
                response = self.post(**fields)
                self.assertEqual(response.status_code, 202, response.json)
                params = self.reservation(V9_RPC)
                self.assertEqual((params["p_model"], params["p_count"], params["p_speed"], params["p_hd"],
                                  params["p_thinking"], params["p_action"]), (V9, 4, "fast", hd, thinking, "imagine"))
                fingerprints.add(params["p_fingerprint"])
                wire = {"prompt": "海岸", "version": "9", "speed": "fast"}
                if hd:
                    wire["hd"] = True
                if thinking:
                    wire["thinking"] = True
                self.assertEqual(self.api.call_args.kwargs["body"], wire)
                self.assertEqual(response.json["credit_balance"], 100 - unit * 4)
                for name in ("mj_hd", "mj_thinking", "mj_speed", "unit_credit_cost"):
                    self.assertEqual(response.json["job"][name], self.job[name])
                self.db.rpc.return_value = {"ok": True, "existing": True, "job": self.job}
                self.assertTrue(self.post(**fields).json["idempotent"])
                self.assertEqual(self.db.rpc.call_args, call(V9_RPC, params))
                self.api.assert_called_once()
        self.assertEqual(len(fingerprints), 4)

    def test_v9_followups_reserve_inherited_flags_and_omit_them_upstream(self):
        self.db._request.return_value = [dict(self.parent, model=V9, mj_speed="fast", mj_hd=True, mj_thinking=True)]
        for action in ("variation", "reroll"):
            self.db.rpc.reset_mock()
            self.api.reset_mock()
            response = self.post(platform_model=V9, mj_action=action, mj_index=1, mj_parent_request_id=SOURCE,
                                 task_id="browser-supplied-id")
            self.assertEqual(response.status_code, 202, response.json)
            params = self.reservation(V9_RPC)
            self.assertEqual((params["p_hd"], params["p_thinking"], params["p_count"]), (True, True, 4))
            wire = {"task_id": PARENT, "speed": "fast"}
            if action == "variation":
                wire["index"] = 1
            self.api.assert_called_once_with("POST", "/midjourney/generations/" + action, KEY, request_id=JOB, body=wire)

    def test_v9_canvas_frame_is_an_imagine_reference_only(self):
        refs = [reference("blue")]
        response = self.post(platform_model=V9, mj_action="edits", reference_images_b64=refs)
        self.assertEqual((response.status_code, response.json["code"]), (400, "IMAGE_OPERATION_UNSUPPORTED"))
        self.db.rpc.assert_not_called()
        self.api.assert_not_called()
        self.job.update(model=V9, mj_speed="fast", mj_thinking=False, unit_credit_cost=2)
        response = self.post(platform_model=V9, mj_action="imagine", reference_images_b64=refs)
        self.assertEqual(response.status_code, 202, response.json)
        params = self.reservation(V9_RPC)
        self.assertEqual((params["p_action"], params["p_reference_count"]), ("imagine", 1))
        self.api.assert_called_once_with("POST", "/midjourney/generations", KEY, request_id=JOB,
                                         body={"prompt": "海岸", "speed": "fast", "version": "9", "image_urls": refs})

    def test_v9_bad_parent_or_mismatched_tier_never_reserves(self):
        parent = dict(self.parent, model=V9, mj_speed="fast", mj_hd=True, mj_thinking=True)
        for changes, fields in (({"mj_speed": "relax"}, {}), ({"mj_hd": None}, {}), ({"mj_thinking": None}, {}),
                                ({}, {"mj_hd": False}), ({}, {"mj_thinking": False})):
            self.db._request.return_value = [{**parent, **changes}]
            response = self.post(platform_model=V9, mj_action="reroll", mj_parent_request_id=SOURCE, **fields)
            self.assertEqual(response.status_code, 409)
        self.db._request.return_value = [dict(parent, mj_hd=False)]
        for action in ("upscale", "upscale_creative", "edits"):
            response = self.post(platform_model=V9, mj_action=action, mj_index=1, mj_parent_request_id=SOURCE)
            self.assertEqual(response.status_code, 400)
        self.db.rpc.assert_not_called()
        self.api.assert_not_called()

    def test_v9_history_exposes_portable_tier_only(self):
        for model in (V9, V8, NIJI):
            fields = prompt_history.work_history_fields({"parameters": {"model": model, "mj_hd": True,
                "mj_thinking": True, "mj_speed": "fast", "mj_action": "variation", "mj_parent_request_id": SOURCE}})
            expected = {"mj_speed": "fast", "mj_hd": True}
            if model == V9:
                expected["mj_thinking"] = True
            self.assertEqual(fields, {"model": model, "parameters": expected})

    def test_v9_own_key_supports_reference_generation_without_platform_charge(self):
        key = "synthetic-personal"
        headers = {"X-Billing-Mode": "own_key", "X-Provider-Endpoint": provider.BASE + "/images/generations",
                   "X-Provider-Api-Key": key, "X-Provider-Model": V9}
        self.job.update(model=V9, mj_speed="fast", mj_thinking=True, billing_mode="own_key", unit_credit_cost=0)
        refs = [reference("red")]
        response = self.post(headers=headers, reference_images_b64=refs, mj_thinking=True)
        self.assertEqual(response.status_code, 202, response.json)
        params = self.reservation(V9_RPC)
        self.assertEqual((params["p_mode"], params["p_model"], params["p_reference_count"]), ("own_key", V9, 1))
        self.assertEqual(params["p_owner"], OWNER + "-" + hashlib.sha256(key.encode()).hexdigest())
        self.api.assert_called_once_with("POST", "/midjourney/generations", key, request_id=JOB,
                                         body={"prompt": "海岸", "speed": "fast", "version": "9",
                                               "image_urls": refs, "thinking": True})
        self.assertEqual(response.json["job"]["unit_credit_cost"], 0)
        self.db.record_image_settings.assert_not_called()
        self.assertNotIn(key, str(self.db.mock_calls))

    def test_niji_edits_preserve_reference_order_and_reserve_fast_before_submission(self):
        refs = [reference("red"), reference("blue")]
        response = self.post(platform_model=NIJI, reference_images_b64=refs, mj_action="edits",
                             mj_speed="fast", mj_hd=True, negative_prompt="水印")
        self.assertEqual(response.status_code, 202, response.json)
        params = self.reservation()
        self.assertEqual((params["p_model"], params["p_reference_count"], params["p_count"]), (NIJI, 2, 4))
        self.assertEqual((params["p_action"], params["p_speed"], params["p_hd"]), ("edits", "fast", True))
        self.api.assert_called_once_with("POST", "/midjourney/generations/edits", KEY, request_id=JOB,
                                         body={"version": "niji 8", "prompt": "海岸", "speed": "fast",
                                               "image_urls": refs, "negative_prompt": "水印", "hd": True})

    def test_invalid_price_count_and_inputs_never_reach_the_ledger(self):
        for fields in ({"count": 1}, {"mj_speed": "turbo"}, {"mj_action": "edits"},
                       {"reference_images_b64": [reference("red")] * 5}, {"prompt": "海岸 --fast"}):
            with self.subTest(fields=list(fields)):
                self.assertEqual(self.post(**fields).status_code, 400)
        self.db.rpc.assert_not_called()
        self.api.assert_not_called()

    def test_followups_resolve_only_the_owned_parent_and_use_its_upstream_id(self):
        self.db._request.return_value = [self.parent]
        for action, count in (("variation", 4), ("reroll", 4), ("upscale", 1), ("upscale_creative", 1)):
            with self.subTest(action=action):
                self.db.rpc.reset_mock()
                self.api.reset_mock()
                self.api.side_effect = [GRID, CREATED] if count == 1 else [CREATED]
                response = self.post(mj_action=action, mj_index=3, mj_parent_request_id=SOURCE,
                                     count=count, task_id="browser-supplied-id", mj_speed="fast")
                self.assertEqual(response.status_code, 202, response.json)
                filters = self.db._request.call_args.kwargs["params"]
                self.assertEqual((filters["owner_scope"], filters["request_id"], filters["submission_provider"]),
                                 ("eq." + OWNER, "eq." + SOURCE, "eq.apimart"))
                params = self.reservation()
                self.assertEqual((params["p_action"], params["p_count"], params["p_speed"]), (action, count, "fast"))
                path = "upscale" if count == 1 else action
                self.assertEqual(self.api.call_args.args, ("POST", "/midjourney/generations/" + path, KEY))
                body = self.api.call_args.kwargs["body"]
                self.assertEqual(body["task_id"], PARENT)
                if count == 1:
                    style = "creative" if action == "upscale_creative" else "subtle"
                    self.assertEqual(body["custom_id"], f"MJ::JOB::upsample_v8r2_2x_{style}::3::abc-123")
                elif action == "variation":
                    self.assertEqual(body["index"], 3)
                else:
                    self.assertNotIn("index", body)

    def test_reject_missing_foreign_incomplete_non_grid_or_unsupported_parents(self):
        for changes, action, code in (
            (None, "variation", "MJ_PARENT_UNAVAILABLE"),
            ({"model": NIJI}, "variation", "MJ_PARENT_UNAVAILABLE"),
            ({"status": "processing"}, "reroll", "MJ_PARENT_UNAVAILABLE"),
            ({"provider_task_id": None}, "upscale", "MJ_PARENT_UNAVAILABLE"),
            ({"requested_count": 1}, "variation", "MJ_PARENT_UNAVAILABLE"),
            ({"image_keys": ["one.png"]}, "variation", "MJ_INDEX_INVALID"),
            ({"mj_action": "edits"}, "reroll", "MJ_ACTION_INVALID"),
            ({"mj_action": "variation"}, "reroll", "MJ_ACTION_INVALID"),
            ({"mj_hd": True}, "upscale", "MJ_ACTION_INVALID"),
            ({"mj_hd": True}, "upscale_creative", "MJ_ACTION_INVALID"),
        ):
            with self.subTest(fields=changes, action=action):
                self.db._request.return_value = [] if changes is None else [{**self.parent, **changes}]
                response = self.post(mj_action=action, mj_index=3, mj_parent_request_id=SOURCE)
                self.assertEqual(response.json["code"], code)
        self.db.rpc.assert_not_called()
        self.api.assert_not_called()

    def test_partial_grid_only_settles_saved_images_and_reuses_claim_token(self):
        self.db._request.return_value = [self.job]
        urls = ["https://example.invalid/a.png", "https://example.invalid/b.png"]
        self.api.return_value = {"status": "SUCCESS", "id": TASK, "image_urls": urls, "grid_image_url": "grid"}
        names = [f"20261218_120000_333333333333_{i}.png" for i in (1, 2)]
        done = dict(self.job, status="completed", image_keys=names)
        self.db.rpc.side_effect = [{"ok": True, "claimed": True, "job": self.job},
                                   {"ok": True, "job": done, "balance": 97}]
        response = self.query()
        self.assertEqual(response.status_code, 200, response.json)
        self.api.assert_called_once_with("GET", "/midjourney/" + TASK, KEY)
        self.assertEqual(self.download.call_args_list, [call(url) for url in urls])
        self.assertEqual(self.save.call_args_list, [call(name, b"result") for name in names])
        claim, complete = self.db.rpc.call_args_list
        self.assertEqual(claim.args[1]["p_event"], "claim")
        self.assertEqual(complete, call("apply_image_tier_job", {
            "p_owner": OWNER, "p_request": REQUEST, "p_event": "completed",
            "p_images": names, "p_token": claim.args[1]["p_token"],
        }))
        self.assertEqual(response.json["credit_balance"], 97)
        self.assertEqual([item["filename"] for item in response.json["images"]], names)
        self.db._request.return_value = [done]
        self.assertEqual(self.query().status_code, 200)
        self.api.assert_called_once()
        self.assertEqual(self.db.rpc.call_count, 2)

    def test_failed_query_requests_refund_without_disclosing_provider_details(self):
        self.db._request.return_value = [self.job]
        self.api.return_value = {"status": "FAILURE", "id": TASK, "fail_reason": "Task timeout: private-info"}
        self.db.rpc.return_value = {"ok": True, "job": dict(self.job, status="failed"), "balance": 100}
        response = self.query()
        self.db.rpc.assert_called_once_with("apply_image_tier_job", {
            "p_owner": OWNER, "p_request": REQUEST, "p_event": "failed", "p_error": "IMAGE_PROVIDER_TIMEOUT",
        })
        self.assertEqual(response.json["credit_balance"], 100)
        self.assertNotIn("private-info", response.get_data(as_text=True))
        self.download.assert_not_called()

    def test_rejected_submit_refunds_but_unknown_submit_keeps_the_hold(self):
        for uncertain, event in ((False, "failed"), (True, "submission_unknown")):
            with self.subTest(uncertain=uncertain):
                self.api.side_effect = provider.ImageTaskError("SYNTHETIC", "Synthetic error", 503, uncertain)
                self.assertEqual(self.post().status_code, 503)
                self.assertEqual(self.db.rpc.call_args, call("apply_image_tier_job", {
                    "p_owner": OWNER, "p_request": REQUEST, "p_event": event, "p_error": "SYNTHETIC",
                }))

    def test_own_key_uses_its_own_scope_without_platform_settings_or_key_in_rpc(self):
        key = "synthetic-personal"
        headers = {"X-Billing-Mode": "own_key", "X-Provider-Endpoint": provider.BASE + "/images/generations",
                   "X-Provider-Api-Key": key, "X-Provider-Model": NIJI}
        self.db.rpc.return_value = {"ok": True, "job": dict(self.job, model=NIJI, billing_mode="own_key",
                                                           unit_credit_cost=0)}
        response = self.post(headers=headers)
        self.assertEqual(response.status_code, 202, response.json)
        params = self.reservation()
        self.assertEqual((params["p_mode"], params["p_user"], params["p_model"]), ("own_key", USER, NIJI))
        self.assertEqual(params["p_owner"], OWNER + "-" + hashlib.sha256(key.encode()).hexdigest())
        self.assertEqual(self.api.call_args.args[-1], key)
        self.assertNotIn(key, str(self.db.mock_calls))
        self.assertNotIn(key, response.get_data(as_text=True))
        self.assertEqual(response.json["job"]["unit_credit_cost"], 0)
        self.db.record_image_settings.assert_not_called()
