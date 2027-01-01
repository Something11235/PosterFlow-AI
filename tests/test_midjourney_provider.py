"""Midjourney protocol fixtures. No live requests, uploads, or keys."""
import unittest
from unittest.mock import patch

from backend import apimart_image_provider as provider
from backend import image_reference_delivery as delivery
from tests.test_apimart_images import REQUEST, TASK, response

V9 = "midjourney-v9"
V8 = "midjourney-v8.2"
NIJI = "midjourney-niji-8"
PARENT = "task_original_grid"
CREATED = {"code": 200, "data": [{"status": "submitted", "task_id": TASK}]}
GRID = {"id": PARENT, "status": "SUCCESS", "buttons": [
    {"customId": "MJ::JOB::upsample::1::abc-123"}, {"customId": "MJ::JOB::variation::3::abc-123"}]}


class MidjourneyProviderTests(unittest.TestCase):
    def test_catalog_and_explicit_version_at_wire_boundary(self):
        self.assertEqual(list(provider.ACTIVE_MODELS)[-3:], [V9, V8, NIJI])
        for model, version in ((V8, "8.2"), (NIJI, "niji 8")):
            spec = provider.ACTIVE_MODELS[model]
            self.assertEqual(spec["speed_credit_costs"], {"relax": 1.5, "fast": 2})
            self.assertIn(model, delivery.INLINE_MODELS)
            data = {"prompt": " 海面 ", "quality": "auto", "webhook": "private", "api_key": "private",
                    "model": "override", "speed": "turbo", "version": "7", "task_id": "private"}
            body = provider.build_request(model, data)
            original = dict(body)
            self.assertEqual((body["model"], body["n"], body["speed"], body["mj_action"]),
                             (model, 4, "relax", "imagine"))
            with patch.object(provider.requests, "request", return_value=response(CREATED)) as http:
                self.assertEqual(provider.submit("test", body, REQUEST), TASK)
                self.assertEqual(http.call_args.args, ("POST", provider.BASE + "/midjourney/generations"))
                self.assertEqual(http.call_args.kwargs["headers"]["Idempotency-Key"], REQUEST)
                self.assertEqual(http.call_args.kwargs["json"],
                                 {"prompt": "海面", "version": version, "speed": "relax"})
                self.assertEqual(body, original)

    def test_v9_fast_explicit_version_and_reference_aspect(self):
        self.assertIn(V9, delivery.INLINE_MODELS)
        refs = ["image01", "image02"]
        for ratio in ("auto", "portrait_1_4", "landscape_4_1"):
            with self.subTest(ratio=ratio), patch.object(provider.requests, "request", return_value=response(CREATED)) as http:
                body = provider.build_request(V9, {
                    "prompt": "雨", "mj_hd": True, "mj_thinking": True, "size": ratio, "mj_iw": 3,
                    "quality": "auto", "model": NIJI, "version": "8.2", "task_id": PARENT,
                }, refs)
                self.assertEqual(body["n"], 4)
                self.assertEqual(provider.submit("test", body, REQUEST), TASK)
                self.assertEqual(http.call_args.args, ("POST", provider.BASE + "/midjourney/generations"))
                expected = {"prompt": "雨", "speed": "fast", "version": "9", "image_urls": refs,
                            "hd": True, "thinking": True, "iw": 3}
                if ratio != "auto":
                    expected["size"] = provider.NANO3_RATIOS[ratio]
                self.assertEqual(http.call_args.kwargs["json"], expected)
        self.assertEqual(provider.build_request(V9, {"prompt": "雨", "size": "8:1"})["size"], "8:1")

    def test_v9_parameter_limits_and_legacy_thinking_rejected(self):
        for fields in ({"mj_speed": "relax"}, {"mj_speed": "turbo"}, {"mj_speed": []},
                       {"mj_action": "edits"}, {"mj_action": "upscale"}, {"mj_action": "upscale_creative"},
                       {"mj_action": "upscale_4k"}, {"mj_action": "U1"}, {"mj_thinking": 1}, {"mj_hd": "true"},
                       {"prompt": "雨 --niji 9"}, {"negative_prompt": "模糊 --thinking"}, {"niji": True},
                       {"size": "portrait_1_8", "mj_hd": True}, {"size": "8:1", "mj_hd": True},
                       {"count": 1}, {"draft": True}, {"repeat": 2}, {"custom_id": "U1"}):
            with self.subTest(fields=fields), self.assertRaises(provider.ImageTaskError):
                provider.build_request(V9, {"prompt": "雨", "mj_index": 1, **fields},
                                       ["ref"] if fields.get("mj_action") == "edits" else [], parent_task_id=PARENT)
        for model in (V8, NIJI):
            with self.assertRaises(provider.ImageTaskError):
                provider.build_request(model, {"prompt": "雨", "mj_thinking": True})
            self.assertNotIn("thinking", provider.build_request(model, {"prompt": "雨", "mj_thinking": False}))

    def test_edits_and_reference_generation_preserve_options_and_order(self):
        refs = ["image01", "image02", "image03", "image04"]
        for action, path in (("edits", "/edits"), ("imagine", "")):
            body = provider.build_request(NIJI, {
                "prompt": " 保留构图 ", "negative_prompt": " 模糊 ", "mj_action": action,
                "mj_speed": "fast", "mj_raw": True, "mj_hd": True, "mj_tile": True,
                "mj_stylize": 0, "mj_chaos": 100, "mj_seed": 4294967295, "mj_weird": 3000,
                "mj_iw": 1.5, "mj_sref": "random", "mj_sw": 0, "size": "landscape_16_9",
            }, refs)
            with patch.object(provider, "api_request", return_value=CREATED) as api:
                provider.submit("test", body, REQUEST)
                api.assert_called_once_with("POST", "/midjourney/generations" + path, "test", request_id=REQUEST,
                    body={"version": "niji 8", "prompt": "保留构图", "negative_prompt": "模糊",
                          "speed": "fast", "raw": True, "hd": True, "tile": True, "stylize": 0,
                          "chaos": 100, "seed": 4294967295, "weird": 3000, "iw": 1.5,
                          "sref": "random", "sw": 0, "size": "16:9", "image_urls": refs})
        body = provider.build_request(V8, {"prompt": "雨", "mj_iw": 3, "mj_sref": "12345"}, refs)
        self.assertEqual((body["iw"], body["sref"]), (3, "12345"))

    def test_invalid_combinations_cannot_change_price_version_or_quantity(self):
        cases = [
            {"prompt": ""}, {"prompt": "海面 --v 7"}, {"negative_prompt": "模糊 --repeat 9"},
            {"prompt": "海面 --turbo"}, {"prompt": "海面 --draft"}, {"prompt": "海面 －－ＦＡＳＴ"},
            {"prompt": "{春,夏,秋,冬}"}, {"mj_speed": "turbo"}, {"mj_action": []},
            {"count": 1}, {"count": 4.0}, {"mj_iw": 2}, {"mj_action": "edits"}, {"mj_draft": True},
            {"mj_stylize": 1001}, {"mj_sw": 100}, {"mj_sref": "https://fixture.invalid/style"},
            {"mj_seed": -1}, {"mj_chaos": 0.5}, {"mj_weird": True}, {"mj_raw": "false"},
            {"mask_b64": "unsupported"}, {"output_format": "svg"}, {"size": "custom"},
            {"mj_action": "variation", "mj_index": 2, "task_id": PARENT},
            {"mj_action": "reroll", "mj_parent_request_id": PARENT},
        ]
        for fields in cases:
            with self.subTest(fields=fields), self.assertRaises(provider.ImageTaskError):
                provider.build_request(NIJI, {"prompt": "海面", **fields})
        with self.assertRaises(provider.ImageTaskError):
            provider.build_request(NIJI, {"prompt": "雨", "mj_iw": 2.01}, ["reference"])
        with self.assertRaises(provider.ImageTaskError):
            provider.build_request(V8, {"prompt": "雨"}, ["ref"] * 5)
        with patch.object(provider, "MIDJOURNEY_REFERENCE_BYTES", 3):
            provider.build_request(V8, {"prompt": "雨"}, ["AAAA"])
            with self.assertRaises(provider.ImageTaskError):
                provider.build_request(V8, {"prompt": "雨"}, ["AAAAAA=="])

    def test_followups_only_send_trusted_parent_and_allowed_fields(self):
        for action in ("variation", "reroll"):
            body = provider.build_request(V8, {"mj_action": action, "mj_index": 4,
                "task_id": "untrusted", "mj_speed": "fast", "prompt": "must not forward"}, parent_task_id=PARENT)
            self.assertEqual(body["n"], 4)
            with patch.object(provider, "api_request", return_value=CREATED) as api:
                provider.submit("test", {**body, "hd": True}, REQUEST)
                expected = {"task_id": PARENT, "speed": "fast"}
                if action == "variation":
                    expected["index"] = 4
                api.assert_called_once_with("POST", "/midjourney/generations/" + action, "test",
                                            request_id=REQUEST, body=expected)
        for index in (0, 5, True, "1"):
            with self.assertRaises(provider.ImageTaskError):
                provider.build_request(V8, {"mj_action": "upscale", "mj_index": index}, parent_task_id=PARENT)

    def test_true_upscale_uses_grid_button_id_for_selected_index_and_version(self):
        for model, action, index, command in ((V8, "upscale", 3, "v8r2_2x_subtle"),
                                               (NIJI, "upscale_creative", 1, "v8r1_2x_creative")):
            body = provider.build_request(model, {"mj_action": action, "mj_index": index}, parent_task_id=PARENT)
            self.assertEqual(body["n"], 1)
            with patch.object(provider, "api_request", side_effect=[GRID, CREATED]) as api:
                provider.submit("test", body, REQUEST)
                self.assertEqual(api.call_count, 2)
                self.assertEqual(api.call_args_list[0].args, ("GET", "/midjourney/" + PARENT, "test"))
                self.assertEqual(api.call_args.args, ("POST", "/midjourney/generations/upscale", "test"))
                self.assertEqual(api.call_args.kwargs["body"], {"task_id": PARENT, "speed": "relax",
                                  "custom_id": f"MJ::JOB::upsample_{command}::{index}::abc-123"})

    def test_parent_lookup_error_is_never_an_unknown_paid_submission(self):
        body = provider.build_request(V8, {"mj_action": "upscale", "mj_index": 1}, parent_task_id=PARENT)
        for error in (provider.ImageTaskError("test", "private", 503, uncertain=True), {**GRID, "id": TASK},
                      {**GRID, "status": "FAILURE"}, {**GRID, "buttons": []},
                      {**GRID, "buttons": [{"customId": "MJ::JOB::upsample::1::private::invalid"}]}):
            with patch.object(provider, "api_request", side_effect=[error]) as api:
                with self.assertRaises(provider.ImageTaskError) as caught:
                    provider.submit("test", body, REQUEST)
                self.assertFalse(caught.exception.uncertain)
                self.assertNotIn("private", str(caught.exception))
                api.assert_called_once_with("GET", "/midjourney/" + PARENT, "test")

    def test_mj_query_returns_only_actual_tiles_in_order_and_sanitizes_failures(self):
        for count in range(1, 5):
            urls = [f"https://cdn.apimart.ai/mj_{i}.png" for i in range(count)]
            row = {**GRID, "image_urls": urls, "grid_image_url": "https://cdn.apimart.ai/grid.png"}
            with patch.object(provider, "api_request", return_value=row) as api:
                result = provider.query("test", PARENT, model=NIJI)
                self.assertEqual(result, {"status": "completed", "urls": urls, "error_code": None})
                api.assert_called_once_with("GET", "/midjourney/" + PARENT, "test")
        for status, expected in (("NOT_START", "pending"), ("SUBMITTED", "pending"), ("IN_PROGRESS", "processing"),
                                 ("FAILURE", "failed"), ("UNRECOGNIZED", "unknown")):
            row = {"id": TASK, "status": status, "fail_reason": "Task timeout: private"}
            with patch.object(provider, "api_request", return_value=row):
                result = provider.query("test", TASK, model=V8)
                self.assertEqual(result, {"status": expected, "urls": [],
                                   "error_code": "IMAGE_PROVIDER_TIMEOUT" if status == "FAILURE" else None})
        for urls in ([], ["a", None], ["a", "a"], ["a"] * 24):
            with patch.object(provider, "api_request", return_value={**GRID, "image_urls": urls}):
                with self.assertRaises(provider.ImageTaskError):
                    provider.query("test", PARENT, model=V8)
