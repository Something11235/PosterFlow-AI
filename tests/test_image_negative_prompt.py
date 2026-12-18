import base64
import unittest
from dataclasses import replace
from unittest.mock import patch

from backend import server


class ImageNegativePromptTests(unittest.TestCase):
    custom = server.ProviderConfig(
        "synthetic", "https://provider.example/v1/images/generations", "custom-diffusion", "bearer", "browser"
    )
    encoded = base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(24)).decode()

    def submit(self, path, negative, **options):
        with (
            patch.object(server, "resolve_provider_config", return_value=self.custom),
            patch.object(server, "store_generated_image"),
            patch.object(server.requests, "post") as upstream,
        ):
            upstream.return_value.status_code = 200
            upstream.return_value.json.return_value = {"data": [{"b64_json": self.encoded}]}
            response = server.app.test_client().post(
                path, headers={"X-Billing-Mode": "own_key"},
                json={"prompt": "雨后街道，暖色路灯", "negative_prompt": negative, **options},
            )
            return response, upstream

    def test_custom_generation_and_edits_keep_both_fields_separate(self):
        for path, options in [("/api/generate", {}), ("/api/generate", {"reference_b64": self.encoded}),
                              ("/api/modify", {"reference_b64": self.encoded})]:
            response, upstream = self.submit(path, " 行人、车辆 ", **options)
            self.assertEqual(response.status_code, 200)
            upstream.assert_called_once()
            payload = upstream.call_args.kwargs["data" if options else "json"]
            self.assertEqual(payload["prompt"], "雨后街道，暖色路灯")
            self.assertEqual(payload["negative_prompt"], "行人、车辆")

    def test_blank_unsupported_and_non_browser_requests_omit_field(self):
        response, upstream = self.submit("/api/generate", "  ")
        self.assertEqual(response.status_code, 200)
        self.assertNotIn("negative_prompt", upstream.call_args.kwargs["json"])
        for model in [*server.PLATFORM_IMAGE_MODELS, *server.APIMART_IMAGE_MODELS]:
            self.assertEqual(server.custom_negative_prompt_fields(replace(self.custom, model=model), "行人"), {})
        for source in ("platform", "legacy-server"):
            self.assertEqual(server.custom_negative_prompt_fields(replace(self.custom, source=source), "行人"), {})
        for host in ("api.apimart.ai", "api.buytoken.work", "api.openai.com", "openrouter.ai"):
            provider = replace(self.custom, endpoint=f"https://{host}/v1/images/generations")
            self.assertEqual(server.custom_negative_prompt_fields(provider, "行人"), {})

    def test_invalid_input_stops_before_sending(self):
        for invalid in (["行人"], "车" * 6001):
            response, upstream = self.submit("/api/generate", invalid)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.get_json()["code"], "NEGATIVE_PROMPT_INVALID")
            upstream.assert_not_called()
