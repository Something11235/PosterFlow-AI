import base64
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from decimal import Decimal
import hashlib
import io
import json
import struct
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, Mock, patch
from uuid import uuid4
import wave

from backend import seed_audio as api, seed_audio_routes as routes, seed_audio_store, server
from backend import seed_audio_pricing as pricing
from backend import seed_audio_connection as connections
from backend.seed_audio_refs import webm_duration_ms, References

TASK = "task_seed_audio_fixture"
KEY = {"X-Billing-Mode": "own_key", "X-Music-Api-Key": "offline-fixture"}
CUSTOM = {
    **KEY,
    "X-Music-Endpoint": "https://audio.example.com/gateway/v2/audios/generations",
    "X-Music-Query-Template": "https://audio.example.com/jobs/{task_id}",
    "X-Music-Auth-Type": "x-api-key",
}
PLATFORM = {"X-Billing-Mode": "platform"}
URL = "https://media.example.com"
INPUT = URL + "/source"
VOICE = {"id": "voice-fixture", "status": "active", "reference": "file://voice-fixture"}


def wav(seconds=3):
    output = io.BytesIO()
    with wave.open(output, "wb") as f:
        f.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
        f.writeframes(bytes(seconds * 16000))
    return output.getvalue()


def output():
    return {
        "audios": [
            {
                "url": [URL + "/voice", URL + "/sound"],
                "items": [{"type": "speaker", "description": "旁白"}, {"url": URL + "/sound", "type": "sfx"}],
            }
        ],
        "dubbed_video": {"url": [URL + "/video"]},
        "duration_ms": 9210,
        "output_format": "wav",
        "subtitles": [{"format": "srt", "url": URL + "/caption"}],
        "subtitles_source": [{"format": "jsonl", "url": URL + "/source-caption"}],
    }


class ContractTests(unittest.TestCase):
    def test_voice_sample_rejection_gets_a_specific_public_message(self):
        service = Mock(standard_service=True)
        upstream = {
            "error": {
                "type": "invalid_request_error",
                "message": "The voice sample was rejected. Use a wav or mp3 file with clear speech. private-marker",
            }
        }
        service.send.return_value = (400, {}, json.dumps(upstream))
        with self.assertLogs(api.logger, "WARNING") as warnings, self.assertRaises(api.MusicError) as failure:
            api.request_api("POST", "/audios/voices", service, payload={"url": INPUT})
        self.assertEqual(failure.exception.code, api.VOICE_SAMPLE_REJECTED)
        self.assertEqual(failure.exception.status, 400)
        self.assertIn("2–30 秒", str(failure.exception))
        self.assertNotIn("private-marker", str(failure.exception))
        self.assertNotIn("private-marker", " ".join(warnings.output))

    def test_custom_service_paths_and_default_identity(self):
        default = connections.Connection.personal("fixture", connections.GENERATION + "/", connections.QUERY)
        self.assertEqual(default.scope_digest(), hashlib.sha256(b"fixture").hexdigest())
        service = connections.Connection.personal("fixture", "https://AUDIO.example.com/custom/generate")
        self.assertEqual(
            service.scope_digest(),
            connections.Connection.personal(
                "fixture", "https://audio.example.com/custom/generate/"
            ).scope_digest(),
        )
        self.assertEqual(
            service.url("GET", "/tasks/" + TASK), "https://audio.example.com/custom/tasks/" + TASK
        )
        self.assertEqual(
            service.url("POST", "/audios/voices"), "https://audio.example.com/custom/audios/voices"
        )
        for endpoint, query, auth in [
            ("http://audio.example.com/generate", "", "bearer"),
            ("https://audio.example.com/generate", "https://other.example.com/tasks/{task_id}", "bearer"),
            (
                "https://audio.example.com/generate",
                "https://audio.example.com/tasks/{task_id}/{task_id}",
                "bearer",
            ),
            ("https://audio.example.com/generate?token=test", "", "bearer"),
            ("https://audio.example.com/generate", "", "unsupported"),
        ]:
            with self.subTest(endpoint=endpoint, query=query), self.assertRaises(api.MusicError):
                connections.Connection.personal("x", endpoint, query, auth)

    def test_custom_transport_preserves_auth_multipart_and_pagination_without_redirects(self):
        service = connections.Connection.personal(
            "fixture", CUSTOM["X-Music-Endpoint"], CUSTOM["X-Music-Query-Template"], "x-api-key"
        )
        with (
            patch.object(connections, "resolve_public_host", return_value=["192.0.2.120"]) as resolve,
            patch.object(connections, "PinnedConnection") as transport,
            patch.object(connections.requests, "request") as standard,
        ):
            conn = transport.return_value
            http = conn.getresponse.return_value.__enter__.return_value
            http.status = 200
            http.headers = {}

            def respond(data):
                http.read1.side_effect = [json.dumps(data).encode(), b""]

            respond({"code": 200, "data": {"voices": []}})
            self.assertEqual(
                api.request_api("GET", "/audios/voices", service, params={"page": 2, "page_size": 8}),
                {"voices": []},
            )
            self.assertEqual(
                conn.request.call_args.args, ("GET", "/gateway/v2/audios/voices?page=2&page_size=8")
            )
            self.assertEqual(conn.request.call_args.kwargs["headers"]["X-API-Key"], "fixture")
            self.assertNotIn("Authorization", conn.request.call_args.kwargs["headers"])
            respond({"url": INPUT})
            self.assertEqual(
                api.request_api(
                    "POST",
                    "/uploads/audios",
                    service,
                    files={"file": ("x.wav", b"sample-bytes", "audio/wav")},
                    params={"retention_days": 3},
                )["url"],
                INPUT,
            )
            self.assertEqual(
                conn.request.call_args.args, ("POST", "/gateway/v2/uploads/audios?retention_days=3")
            )
            self.assertIn("multipart/form-data", conn.request.call_args.kwargs["headers"]["Content-Type"])
            self.assertIn(b"sample-bytes", conn.request.call_args.kwargs["body"])
            http.status = 307
            http.headers = {"Location": "https://other.example.com/destination"}
            respond({})
            with self.assertRaises(api.MusicError) as raised:
                api.submit(service, {"model": api.MODEL})
            self.assertTrue(raised.exception.uncertain)
            self.assertEqual(conn.request.call_count, 3)
            resolve.assert_called_with("audio.example.com", timeout=8)
            transport.assert_called_with("audio.example.com", "192.0.2.120", 8)
            standard.assert_not_called()
        with (
            patch.object(
                connections, "resolve_public_host", side_effect=connections.TavernError("BLOCKED", "invalid")
            ),
            patch.object(connections, "PinnedConnection") as transport,
        ):
            with self.assertRaises(api.MusicError) as refused:
                api.submit(service, {"model": api.MODEL})
            self.assertFalse(refused.exception.uncertain)
            transport.assert_not_called()

    def test_official_connection_preserves_streaming_transport_and_bearer(self):
        response = MagicMock()
        response.__enter__.return_value = response
        response.status_code = 200
        response.headers = {}
        response.iter_content.return_value = [json.dumps({"code": 200, "data": {"id": TASK}}).encode()]
        with (
            patch.object(connections.requests, "request", return_value=response) as request,
            patch.object(connections, "resolve_public_host") as resolve,
        ):
            self.assertEqual(
                api.request_api("GET", "/tasks/" + TASK, connections.Connection("fixture")), {"id": TASK}
            )
            self.assertEqual(request.call_args.args, ("GET", connections.BASE + "/tasks/" + TASK))
            self.assertEqual(request.call_args.kwargs["headers"], {"Authorization": "Bearer fixture"})
            self.assertFalse(request.call_args.kwargs["allow_redirects"])
            resolve.assert_not_called()

    def test_all_documented_modes_and_options(self):
        opts = {"sample_rate": 44100, "speech_rate": -50, "loudness_rate": 100, "pitch_rate": 12}
        data = "data:audio/wav;base64," + base64.b64encode(wav()).decode()
        for fmt in api.FORMATS:
            request = api.body(
                {
                    "prompt": "@音频1 的声音",
                    "output_format": fmt,
                    "audio_config": opts,
                    "include": ["video_url", "subtitles.srt", "subtitles.jsonl"],
                    "audio_urls": ["speaker://preset_1", "file://voice-fixture", data, INPUT],
                    "video_urls": [INPUT],
                    "watermark": True,
                }
            )
            self.assertEqual(request["model"], api.MODEL)
            self.assertEqual(request["audio_config"], opts)
            self.assertEqual(request["output_format"], fmt)
            self.assertEqual(request["audio_urls"][2], data)
            self.assertEqual(api.price_kind(request), "reference-video")
        for task, inputs in [
            ("text", {}),
            ("reference", {"image_urls": [INPUT]}),
            ("reference", {"audio_urls": [INPUT]}),
        ]:
            self.assertEqual(api.price_kind(api.body({"prompt": "测试", **inputs})), task)
        split = api.body(
            {
                "task_type": "separate",
                "prompt": "拆为6轨",
                "audio_urls": [INPUT],
                "output_format": "pcm",
                "audio_config": {"sample_rate": 16000},
            }
        )
        self.assertEqual(api.price_kind(split), "separate")
        for language in api.LANGUAGES:
            for extra in ({"glossaries": [{"source": "A", "target": "甲"}]}, {"custom_subtitle": INPUT}):
                config = {"target_language": language, "dialogue_enhancement": "high", **extra}
                dubbed = api.body(
                    {
                        "task_type": "dubbing",
                        "video_urls": [INPUT],
                        "dubbing_config": config,
                        "include": sorted(api.INCLUDE),
                    }
                )
                self.assertEqual(dubbed["dubbing_config"], config)
                self.assertNotIn("prompt", dubbed)

    def test_counts_boundaries_and_conflicts(self):
        invalid = [
            {},
            {"prompt": "x" * 10001},
            {"audio_urls": ["speaker://one"] * 7},
            {"image_urls": [INPUT], "video_urls": [INPUT]},
            {"image_urls": [INPUT] * 2},
            {"video_urls": [INPUT] * 2},
            {"audio_urls": ["file:///tmp/file"]},
            {"audio_config": {"speech_rate": 101}},
            {"audio_config": {"sample_rate": True}},
            {"audio_config": {"pitch_rate": -13}},
            {"watermark": 1},
            {"output_format": "aac"},
            {"include": ["video_url"]},
            {"include": ["subtitles_source.srt"]},
            {"task_type": "separate", "audio_urls": ["file://voice-fixture"]},
            {"task_type": "separate", "audio_urls": []},
            {"task_type": "separate", "audio_urls": [INPUT], "include": ["subtitles.srt"]},
            {"task_type": "separate", "audio_urls": [INPUT], "audio_config": {"speech_rate": 50}},
            {"task_type": "dubbing", "video_urls": [INPUT], "dubbing_config": {"target_language": "en"}},
        ]
        for changes in invalid:
            with self.subTest(changes=list(changes)), self.assertRaises(api.MusicError):
                api.body({"prompt": "测试", **changes} if changes else {})
        for cfg in (
            {"target_language": "invalid"},
            {
                "target_language": "en",
                "custom_subtitle": INPUT,
                "glossaries": [{"source": "x", "target": "y"}],
            },
            {"target_language": "en", "glossaries": [{"source": "a", "target": "x"}] * 21},
        ):
            with self.assertRaises(api.MusicError):
                api.body({"task_type": "dubbing", "video_urls": [INPUT], "dubbing_config": cfg})
        api.body({"prompt": "x" * 10000, "audio_urls": ["speaker://test"] * 6})

    def test_results_and_pricing(self):
        result = api.result_fields(output())
        self.assertEqual([a["type"] for a in result["audios"]], ["speaker", "sfx"])
        self.assertEqual(result["video_url"], URL + "/video")
        self.assertEqual(result["subtitles_source"], [{"format": "jsonl", "url": URL + "/source-caption"}])
        self.assertEqual(
            {k: v["usd_per_minute"] for k, v in api.prices()["tasks"].items()},
            {"text": 0.15, "reference": 0.15, "reference-video": 0.90, "dubbing": 0.60, "separate": 0.05},
        )

    def test_speech_estimate_understands_constraints_and_ignores_narrative_times(self):
        for prompt, duration in (
            ("生成20秒的旁白", 20000),
            ("生成２０秒的旁白", 20000),
            ("时长：十秒", 10000),
            ("生成一分二十秒的音乐", 80000),
            ("[0.5s:6s]低声念出台词", 6000),
            ("请朗读「我们将在 30 分钟后出发」", 5000),
            ("我们将在 30 分钟后出发", 5000),
            ("这趟旅程时长 30 分钟，请登车。", 5000),
            ("请朗读“时长 30 分钟”", 5000),
            ("啊" * 100, 25000),
            ("hello " * 30, 12000),
        ):
            with self.subTest(prompt=prompt):
                self.assertEqual(pricing.script_duration(prompt, 0), duration)
        self.assertEqual(pricing.script_duration("啊" * 100, -50), 50000)

    def test_webm_info_duration_is_measured_without_decoding_media(self):
        def elem(tag, value):
            return bytes.fromhex(tag) + bytes([128 + len(value)]) + value

        content = elem("1A45DFA3", elem("4282", b"webm")) + elem(
            "18538067", elem("1549A966", elem("4489", struct.pack(">d", 12000.5)))
        )
        self.assertEqual(webm_duration_ms(content), 12000)
        with self.assertRaises(ValueError):
            webm_duration_ms(content[:-1])


class RouteTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        temp = self.stack.enter_context(tempfile.TemporaryDirectory())
        self.path = str(Path(temp) / "jobs.sqlite")
        self.stack.enter_context(
            patch.dict(
                "os.environ",
                {
                    "SEED_AUDIO_LOCAL_DB": self.path,
                    "VERCEL": "",
                    "FLASK_ENV": "development",
                    "APIMART_AUDIO_API_KEY": "platform-fixture",
                    "SEED_AUDIO_PUBLIC_BASE_URL": "",
                },
            )
        )
        self.stack.enter_context(patch.object(server, "SUPABASE_STORAGE_ENABLED", False))
        self.stack.enter_context(patch.object(server, "optional_authenticated_user", return_value=None))
        self.stack.enter_context(
            patch.object(server, "require_authenticated_user", return_value=Mock(id="user-fixture"))
        )
        self.account = self.stack.enter_context(patch.object(server, "SupabaseGateway")).return_value
        self.account.rpc.return_value = {"email_verified": True, "profile": {"status": "active"}}
        self.stack.enter_context(patch.object(server, "enforce_rate_limit"))
        self.client = server.app.test_client()
        self.rid = str(uuid4())

    def send(self, params=None, headers=KEY, **extras):
        return self.client.post(
            "/api/seed-audio/generations",
            json={
                "request_id": self.rid,
                "parameters": params if params is not None else {"prompt": "试音"},
                **extras,
            },
            headers=headers,
        )

    def test_platform_requires_real_billing_and_config_exposes_rates(self):
        self.assertEqual(self.send(headers=PLATFORM).status_code, 503)
        cfg = self.client.get("/api/seed-audio/config").json
        self.assertEqual(cfg["model"], api.MODEL)
        self.assertFalse(cfg["platform_configured"])
        self.assertNotIn("reserved_credits", cfg["pricing"]["tasks"]["separate"])
        with patch.dict("os.environ", {"VERCEL": "1"}):
            self.assertIsNone(seed_audio_store.local_db())

    def test_platform_audio_uses_music_key_when_dedicated_key_is_blank(self):
        from backend.seed_audio_routes import platform_audio_key

        with patch.dict("os.environ", {"APIMART_AUDIO_API_KEY": " ", "APIMART_MUSIC_API_KEY": " music-fixture "}):
            self.assertEqual(platform_audio_key(), "music-fixture")
            with (
                patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
                patch("backend.seed_audio_routes.is_supabase_configured", return_value=True),
            ):
                self.assertTrue(self.client.get("/api/seed-audio/config").json["platform_configured"])
        with patch.dict("os.environ", {"APIMART_AUDIO_API_KEY": "audio-fixture", "APIMART_MUSIC_API_KEY": "music-fixture"}):
            self.assertEqual(platform_audio_key(), "audio-fixture")

    def test_durable_submission_replay_and_independent_key_scope(self):
        with patch.object(
            api, "request_api", return_value=[{"status": "submitted", "task_id": TASK}]
        ) as upstream:
            self.assertEqual(self.send().status_code, 202)
            self.assertEqual(upstream.call_args.args[:2], ("POST", "/audios/generations"))
            self.assertTrue(self.send().json["idempotent"])
            self.assertEqual(self.send({"prompt": "different"}).status_code, 409)
            upstream.assert_called_once()
        with patch.object(
            api, "request_api", return_value={"status": "completed", "id": TASK, "result": output()}
        ) as query:
            other = self.client.get(
                "/api/seed-audio/tasks/" + self.rid, headers={**KEY, "X-Music-Api-Key": "other"}
            )
            self.assertEqual(other.status_code, 404)
            query.assert_not_called()
            ready = self.client.get("/api/seed-audio/tasks/" + self.rid, headers=KEY)
            self.assertEqual(ready.status_code, 200, ready.json)
            self.assertEqual(ready.json["job"]["status"], "completed")
            self.assertEqual(ready.json["result"]["audios"][0]["url"], URL + "/voice")
            self.assertEqual(ready.json["result"]["duration_ms"], 9210)
        jobs = self.client.get("/api/seed-audio/tasks", headers=KEY).json["jobs"]
        self.assertEqual([j["request_id"] for j in jobs], [self.rid])
        raw = Path(self.path).read_bytes()
        self.assertNotIn(b"offline-fixture", raw)
        self.assertNotIn(INPUT.encode(), raw)
        self.assertNotIn("试音".encode(), raw)

    def test_missing_speech_error_is_public_for_both_rejection_and_failed_task(self):
        code = "SpeechContentNotSpecifiedByPrompt"
        raw_error = {"code": code, "message": "Unpublished provider request metadata"}
        expected = api.REASONS[api.SPEECH_REQUIRED]
        with patch.object(
            connections.Connection, "send", return_value=(400, {}, json.dumps({"error": raw_error}).encode())
        ):
            reply = self.send()
        self.assertEqual(reply.status_code, 400)
        self.assertEqual(reply.json["code"], api.SPEECH_REQUIRED)
        self.assertEqual(reply.json["error"], expected)
        self.assertFalse(reply.json["submission_unknown"])

        self.rid = str(uuid4())
        with patch.object(api, "request_api", return_value=[{"status": "submitted", "task_id": TASK}]):
            self.assertEqual(self.send().status_code, 202)
        wrapped = "all channels failed. Last error: HTTP 400: " + json.dumps({"error": raw_error})
        with patch.object(api, "request_api", return_value={"status": "failed", "error": {"message": wrapped}}):
            reply = self.client.get("/api/seed-audio/tasks/" + self.rid, headers=KEY)
        self.assertEqual(reply.status_code, 200)
        self.assertEqual(reply.json["job"]["status"], "failed")
        self.assertEqual(reply.json["job"]["error_code"], api.SPEECH_REQUIRED)
        self.assertEqual(reply.json["job"]["failure_reason"], expected)

    def test_custom_routes_use_one_service_for_jobs_external_voices_and_upload(self):
        calls = []

        def upstream(service, method, path, **options):
            calls.append((service, method, service.url(method, path)))
            if path.startswith("/uploads/"):
                data = {"url": INPUT}
            elif path == "/audios/voices" and method == "GET":
                data = {"data": {"items": [VOICE], "total": 1}}
            elif path.startswith("/audios/voices"):
                data = {"data": VOICE, "code": 200}
            elif path == "/audios/generations":
                data = {"data": [{"task_id": TASK}]}
            else:
                data = {"data": {"id": TASK, "status": "completed", "result": output()}}
            return 200, {}, json.dumps(data).encode()

        with patch.object(connections.Connection, "send", autospec=True, side_effect=upstream):
            self.assertEqual(
                self.client.post("/api/seed-audio/voices", headers=CUSTOM, json={"url": INPUT}).status_code,
                201,
            )
            self.assertEqual(
                self.client.get("/api/seed-audio/voices?page=2", headers=CUSTOM).json["voices"][0]["id"],
                VOICE["id"],
            )
            self.assertEqual(
                self.client.get("/api/seed-audio/voices/" + VOICE["id"], headers=CUSTOM).status_code, 200
            )
            self.assertEqual(
                self.send({"prompt": "外部服务音色", "audio_urls": [VOICE["reference"]]}, CUSTOM).status_code,
                202,
            )
            first_calls = len(calls)
            for other in (
                KEY,
                {**CUSTOM, "X-Music-Auth-Type": "bearer"},
                {**CUSTOM, "X-Music-Query-Template": "https://audio.example.com/another/{task_id}"},
            ):
                self.assertEqual(
                    self.client.get("/api/seed-audio/tasks/" + self.rid, headers=other).status_code, 404
                )
                self.assertEqual(self.client.get("/api/seed-audio/tasks", headers=other).json["jobs"], [])
            self.assertEqual(len(calls), first_calls)
            self.assertEqual(
                self.client.get("/api/seed-audio/tasks/" + self.rid, headers=CUSTOM).json["job"]["status"],
                "completed",
            )
            self.assertEqual(
                self.client.delete("/api/seed-audio/voices/" + VOICE["id"], headers=CUSTOM).status_code, 200
            )
            sample = wav()
            ticket = self.client.post(
                "/api/seed-audio/references/uploads",
                json={"kind": "audio", "filename": "x.wav", "size": len(sample)},
                headers=CUSTOM,
            ).json
            self.assertEqual(self.client.put(ticket["signed_url"], data=sample).status_code, 204)
            self.assertEqual(
                self.client.post(
                    "/api/seed-audio/references/complete",
                    json={"upload_ticket": ticket["upload_ticket"]},
                    headers=KEY,
                ).status_code,
                403,
            )
            self.assertEqual(
                self.client.post(
                    "/api/seed-audio/references/complete",
                    json={"upload_ticket": ticket["upload_ticket"]},
                    headers=CUSTOM,
                ).status_code,
                200,
            )
        self.assertEqual({x[0].endpoint for x in calls}, {CUSTOM["X-Music-Endpoint"]})
        self.assertEqual({x[0].auth_type for x in calls}, {"x-api-key"})
        self.assertIn("https://audio.example.com/jobs/" + TASK, [x[2] for x in calls])
        self.assertIn("https://audio.example.com/gateway/v2/uploads/audios", [x[2] for x in calls])
        self.assertNotIn(b"audio.example.com", Path(self.path).read_bytes())

    def test_legacy_scope_and_selected_model_remain_explicit(self):
        with patch.object(api, "submit", return_value=TASK) as submit:
            self.assertEqual(self.send({"model": api.MODEL, "prompt": "配音"}).status_code, 202)
            rows = self.client.get(
                "/api/seed-audio/tasks",
                headers={
                    **KEY,
                    "X-Music-Endpoint": connections.GENERATION + "/",
                    "X-Music-Query-Template": connections.QUERY,
                    "X-Music-Auth-Type": "bearer",
                },
            ).json["jobs"]
            self.assertEqual(rows[0]["request_id"], self.rid)
            self.assertEqual(submit.call_args.args[1]["model"], api.MODEL)
            other = {"model": "unknown-model", "prompt": "配音"}
            self.assertEqual(self.send(other).status_code, 400)
            self.assertEqual(
                self.client.post("/api/seed-audio/quote", json={"parameters": other}).status_code, 400
            )
            submit.assert_called_once()
            self.assertEqual(self.send(headers={**CUSTOM, "X-Billing-Mode": "platform"}).status_code, 400)

    def test_platform_quota_requires_active_verified_account(self):
        with (
            patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
            patch.object(api, "request_api") as upstream,
        ):
            for verified, status, code in (
                (False, "active", "EMAIL_UNVERIFIED"),
                (True, "frozen", "ACCOUNT_FROZEN"),
            ):
                self.account.rpc.return_value = {"email_verified": verified, "profile": {"status": status}}
                for path in ("/voices", "/references/uploads", "/generations"):
                    reply = self.client.post("/api/seed-audio" + path, json={}, headers=PLATFORM)
                    self.assertEqual(reply.status_code, 403)
                    self.assertEqual(reply.json["code"], code)
            upstream.assert_not_called()

    def test_concurrent_reservation_allows_only_one_submission(self):
        def begin(_):
            return seed_audio_store.Store().begin(
                "own-key-scope", None, self.rid, "own_key", "generate", "text", "2" * 64
            )["existing"]

        with ThreadPoolExecutor(max_workers=6) as pool:
            responses = list(pool.map(begin, range(12)))
        self.assertEqual(responses.count(False), 1)

    def test_public_quote_measures_each_task_and_never_submits(self):
        samples = [
            ({"prompt": "时长10秒"}, [], "text", 10000, 1, 0.6),
            ({"prompt": "试音", "image_urls": [INPUT]}, [], "text", 5000, 1, 0.3),
            ({"prompt": "试音", "audio_urls": ["speaker://one"]}, [], "text", 5000, 1, 0.3),
            ({"audio_urls": [INPUT]}, [("audio", 12000)], "media", 12000, 1, 0.7),
            ({"prompt": "时长20秒", "audio_urls": [INPUT]}, [("audio", 12000)], "text", 20000, 1, 1.15),
            ({"video_urls": [INPUT]}, [("video", 10000)], "media", 10000, 1, 3.35),
            ({"task_type": "dubbing", "video_urls": [INPUT]}, [("video", 10000)], "media", 10000, 1, 2.25),
            ({"task_type": "separate", "audio_urls": [INPUT]}, [("audio", 60000)], "stems", 60000, 1, 1.15),
            (
                {
                    "task_type": "separate",
                    "prompt": "将这段音频拆成人声、音效和背景音乐三轨。",
                    "audio_urls": [INPUT],
                },
                [("audio", 60000)],
                "stems",
                180000,
                3,
                3.35,
            ),
        ]
        with patch.object(api, "request_api") as upstream, patch.object(routes, "Store") as store:
            for params, hints, source, ms, tracks, hold in samples:
                with self.subTest(params=params):
                    reply = self.client.post(
                        "/api/seed-audio/quote",
                        json={
                            "parameters": params,
                            "duration_hints": [{"kind": k, "url": INPUT, "duration_ms": d} for k, d in hints],
                        },
                    )
                    self.assertEqual(reply.status_code, 200, reply.json)
                    quote = reply.json["quote"]
                    self.assertEqual(
                        (
                            quote["estimate_source"],
                            quote["estimated_duration_ms"],
                            quote["estimated_tracks"],
                            quote["reserved_credits"],
                        ),
                        (source, ms, tracks, hold),
                    )
            store.assert_not_called()
            upstream.assert_not_called()
            server.require_authenticated_user.assert_not_called()

    def test_unknown_duration_blocks_platform_only_and_long_media_requires_trimming(self):
        params = {"prompt": "配声", "video_urls": [INPUT]}
        with (
            patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
            patch.object(routes, "Store") as store,
            patch.object(api, "submit", return_value=TASK) as submit,
        ):
            store.return_value.jobs.return_value = []
            store.return_value.begin.return_value = {"existing": False}
            store.return_value.apply.return_value = {"job": {"request_id": self.rid}}
            reply = self.send(params, PLATFORM, expected_reserved_credits=0.5)
            self.assertEqual((reply.status_code, reply.json["code"]), (422, "SEED_AUDIO_DURATION_REQUIRED"))
            submit.assert_not_called()
            store.return_value.begin.assert_not_called()
            quote = self.client.post(
                "/api/seed-audio/quote",
                json={
                    "parameters": params,
                    "duration_hints": [{"kind": "video", "url": INPUT, "duration_ms": 360001}],
                },
            )
            self.assertEqual((quote.status_code, quote.json["code"]), (422, "SEED_AUDIO_DURATION_LIMIT"))
            self.assertIn("裁剪", quote.json["error"])
            self.assertEqual(self.send(params, KEY).status_code, 202)
            self.assertIsNone(store.return_value.begin.call_args.args[-1])

    def test_platform_checks_quote_before_reserving_and_reuses_original_snapshot(self):
        params = {"prompt": "配声", "video_urls": [INPUT]}
        hints = [{"kind": "video", "url": INPUT, "duration_ms": 10000}]
        payload = {"parameters": params, "duration_hints": hints}
        quote = self.client.post("/api/seed-audio/quote", json=payload).json["quote"]
        with (
            patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
            patch.object(routes, "Store") as stores,
            patch.object(api, "submit", return_value=TASK) as submit,
        ):
            store = stores.return_value
            store.jobs.return_value = []
            store.begin.return_value = {"existing": False}
            job = {
                "request_id": self.rid,
                "status": "submitted",
                "reserved_credits": quote["reserved_credits"],
            }
            store.apply.return_value = {"job": job}
            for extra in ({}, {"expected_reserved_credits": 0.5}):
                rejected = self.send(params, PLATFORM, duration_hints=hints, **extra)
                self.assertEqual(
                    (rejected.status_code, rejected.json["code"], rejected.json["submission_unknown"]),
                    (409, "SEED_AUDIO_QUOTE_CHANGED", False),
                )
                self.assertEqual(rejected.json["reserved_credits"], quote["reserved_credits"])
            submit.assert_not_called()
            store.begin.assert_not_called()
            started = self.send(params, PLATFORM, duration_hints=hints, expected_reserved_credits=3.35)
            self.assertEqual(started.status_code, 202, started.json)
            self.assertEqual(store.begin.call_args.args[-1], quote)
            self.assertNotIn("duration_hints", submit.call_args.args[1])
            store.jobs.return_value = [{**job, "request_fingerprint": store.begin.call_args.args[-2]}]
            replay = self.send(params, PLATFORM)
            self.assertTrue(replay.json["idempotent"])
            self.assertEqual(replay.json["job"]["reserved_credits"], 3.35)
            submit.assert_called_once()
            store.begin.assert_called_once()

    def test_supabase_begin_supplies_confirmed_estimate_and_maps_database_price_changes(self):
        with (
            patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
            patch.object(seed_audio_store, "SupabaseGateway") as gateway,
        ):
            db = gateway.return_value
            db.rpc.return_value = {"ok": False, "code": "AUDIO_QUOTE_CHANGED", "reserved_credits": 4}
            store = seed_audio_store.Store()
            quote = {"estimated_duration_ms": 10000, "estimate_source": "media", "reserved_credits": 3.5}
            with self.assertRaises(api.MusicError) as raised:
                store.begin(
                    "user-fixture",
                    "fixture",
                    self.rid,
                    "platform",
                    "generate",
                    "reference-video",
                    "f" * 64,
                    quote,
                )
            self.assertEqual(
                (
                    raised.exception.code,
                    raised.exception.status,
                    raised.exception.uncertain,
                    raised.exception.reserved_credits,
                ),
                ("SEED_AUDIO_QUOTE_CHANGED", 409, False, 4),
            )
            args = db.rpc.call_args.args[1]
            self.assertEqual(
                [
                    args[k]
                    for k in ("p_estimated_duration_ms", "p_estimate_source", "p_expected_reserved_credits")
                ],
                [10000, "media", 3.5],
            )

    def test_unknown_and_explicit_rejection_never_resubmit(self):
        for uncertain, status in [(True, "submission_unknown"), (False, "failed")]:
            self.rid = str(uuid4())
            with patch.object(
                api, "submit", side_effect=api.MusicError("SEED_AUDIO_TEST", "试片", 502, uncertain)
            ) as submit:
                self.assertEqual(self.send().json["submission_unknown"], uncertain)
                replay = self.send()
                self.assertEqual(replay.json["job"]["status"], status)
                self.assertTrue(replay.json["idempotent"])
                submit.assert_called_once()

    def test_persisting_provider_id_retries_only_the_database(self):
        store = Mock()
        store.jobs.return_value = []
        store.begin.return_value = {"existing": False}
        saved = {"job": {"request_id": self.rid, "status": "submitted"}}
        store.apply.side_effect = [routes.SupabaseError("unavailable", "temporary"), saved]
        with (
            patch.object(routes, "Store", return_value=store),
            patch.object(api, "submit", return_value=TASK) as submit,
        ):
            reply = self.send()
        self.assertEqual(reply.status_code, 202)
        submit.assert_called_once()
        self.assertEqual(store.apply.call_count, 2)
        self.assertEqual(store.apply.call_args_list[0], store.apply.call_args_list[1])

    def test_platform_settlement_passes_provider_cost_and_hides_pending_outputs(self):
        job = {
            "request_id": self.rid,
            "provider_task_id": TASK,
            "model": api.MODEL,
            "task_type": "separate",
            "status": "submitted",
            "billing_status": "reserved",
        }
        store = Mock()
        store.jobs.return_value = [job]
        store.apply.side_effect = [
            {"job": job, "billing_pending": True},
            {"job": {**job, "billing_status": "settled"}, "balance": 27},
        ]
        data = {"id": TASK, "status": "completed", "result": output()}
        with (
            patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
            patch.object(routes, "Store", return_value=store),
            patch.object(api, "request_api", side_effect=[data, {**data, "cost": "0.125"}]),
        ):
            for _ in range(2):
                result = self.client.get("/api/seed-audio/tasks/" + self.rid, headers=PLATFORM)
                self.assertEqual(result.status_code, 200, result.json)
                if "result" not in result.json:
                    self.assertTrue(result.json["billing_pending"])
            self.assertEqual(result.json["credit_balance"], 27)
            self.assertEqual(store.apply.call_args.kwargs["cost"], Decimal("0.125"))
            self.assertEqual(store.apply.call_args.kwargs["duration"], 9210)

    def test_background_rotates_eight_stalled_tasks_before_rechecking_them(self):
        store = Mock(path=None)
        jobs = [
            {
                "id": index,
                "request_id": str(uuid4()),
                "owner_scope": "user-fixture",
                "provider_task_id": f"task_fixture_{index}",
                "status": "processing",
                "billing_status": "reserved",
            }
            for index in range(9)
        ]
        by_request = {job["request_id"]: job for job in jobs}
        last_checked = dict.fromkeys(by_request, -1)
        attempts = []

        def eligible(method, table, *, params):
            self.assertEqual(params["order"], "last_checked_at.asc.nullsfirst,created_at.asc,id.asc")
            return sorted(
                (job for job in jobs if job["status"] == "processing"),
                key=lambda job: (last_checked[job["request_id"]], job["id"]),
            )[: int(params["limit"])]

        def apply(owner, rid, event, **usage):
            job = by_request[rid]
            if event == "checked":
                last_checked[rid] = max(last_checked.values()) + 1
            else:
                self.assertEqual(event, "completed")
                self.assertEqual(job["id"], 8)
                job.update(status="completed", billing_status="settled")
            return {"job": job}

        def provider(method, path, key):
            index = int(path.rsplit("_", 1)[-1])
            attempts.append(index)
            if index % 3 == 0:
                raise api.MusicError("NOT_FOUND", "expired", 404)
            if index % 3 == 1:
                raise api.MusicError("TIMEOUT", "temporary", 502)
            return {
                "id": jobs[index]["provider_task_id"],
                "status": "completed",
                "result": output() if index == 8 else {},
            }

        store.db._request.side_effect = eligible
        store.apply.side_effect = apply
        with (
            patch.dict("os.environ", {"SEED_AUDIO_RECONCILE_SECRET": "fixture"}),
            patch.object(routes, "Store", return_value=store),
            patch.object(api, "request_api", side_effect=provider),
        ):
            for _ in range(2):
                reply = self.client.post(
                    "/api/seed-audio/reconcile", headers={"Authorization": "Bearer fixture"}
                )
                self.assertEqual(reply.status_code, 200, reply.json)
        self.assertEqual(attempts[:9], list(range(9)))
        self.assertTrue(all(job["billing_status"] == "reserved" for job in jobs[:8]))
        self.assertEqual(jobs[8]["billing_status"], "settled")

    def test_checked_updates_only_timestamp_on_existing_local_record(self):
        store = seed_audio_store.Store()
        store.begin("test-owner", None, self.rid, "own_key", "generate", "text", "3" * 64)
        original = store.apply("test-owner", self.rid, "failed", error="EXAMPLE")["job"]
        with store.connect() as conn:
            conn.execute("alter table seed_audio_jobs drop column last_checked_at")
        updated = store.apply("test-owner", self.rid, "checked")["job"]
        self.assertTrue(updated.pop("last_checked_at"))
        original.pop("last_checked_at")
        self.assertEqual(original, updated)

    def test_voice_operations_and_ownership(self):
        good = base64.b64encode(wav()).decode()
        with patch.object(api, "request_api", return_value=VOICE) as upstream:
            malformed = self.client.post(
                "/api/seed-audio/voices", json={"file": base64.b64encode(wav(1)).decode()}, headers=KEY
            )
            self.assertEqual(malformed.status_code, 400)
            upstream.assert_not_called()
            created = self.client.post(
                "/api/seed-audio/voices", json={"file": good, "description": "样本"}, headers=KEY
            )
            self.assertEqual(created.status_code, 201, created.json)
            self.assertEqual(upstream.call_args.kwargs["files"]["file"], ("voice.wav", wav(), "audio/wav"))
            self.assertEqual(upstream.call_args.kwargs["files"]["description"], (None, "样本"))
            self.assertEqual(
                self.client.get("/api/seed-audio/voices/voice-fixture", headers=KEY).json["voice"][
                    "reference"
                ],
                VOICE["reference"],
            )
            upstream.return_value = {"items": [VOICE], "total": 1}
            self.assertEqual(
                self.client.get("/api/seed-audio/voices?page=2&page_size=8", headers=KEY).json["total"], 1
            )
            self.assertEqual(upstream.call_args.kwargs["params"], {"page": 2, "page_size": 8})
            self.assertEqual(
                self.client.delete("/api/seed-audio/voices/voice-fixture", headers=KEY).status_code, 200
            )
        with (
            patch.dict("os.environ", {"SEED_AUDIO_LOCAL_DB": ""}),
            patch.object(routes, "Store") as store,
            patch.object(api, "request_api") as upstream,
        ):
            store.return_value.voice_ids.return_value = {"voice-mine"}
            for method in ("get", "delete"):
                self.assertEqual(
                    getattr(self.client, method)(
                        "/api/seed-audio/voices/voice-other", headers=PLATFORM
                    ).status_code,
                    404,
                )
            store.return_value.jobs.return_value = []
            self.assertEqual(
                self.send(
                    {"prompt": "测试", "audio_urls": ["file://voice-other"]},
                    PLATFORM,
                    expected_reserved_credits=0.3,
                ).status_code,
                404,
            )
            upstream.assert_not_called()

    def test_local_upload_is_owner_bound_and_cloud_storage_url_is_signed(self):
        sample = wav()
        fields = {"kind": "audio", "size": len(sample), "filename": "sample.wav", "content_type": "audio/wav"}
        ticket = self.client.post("/api/seed-audio/references/uploads", json=fields, headers=KEY).json
        from urllib.parse import urljoin, urlsplit

        for browser in ("http://127.0.0.1:4330/", "http://localhost:4330/"):
            self.assertEqual(
                urlsplit(urljoin(browser, ticket["signed_url"])).netloc, urlsplit(browser).netloc
            )
        self.assertEqual(self.client.put(ticket["signed_url"], data=sample).status_code, 204)
        body = {"upload_ticket": ticket["upload_ticket"]}
        with patch.object(api, "request_api", return_value={"url": INPUT}) as upload:
            self.assertEqual(
                self.client.post(
                    "/api/seed-audio/references/complete",
                    json=body,
                    headers={**KEY, "X-Music-Api-Key": "other"},
                ).status_code,
                403,
            )
            upload.assert_not_called()
            complete = self.client.post("/api/seed-audio/references/complete", json=body, headers=KEY)
            self.assertEqual(complete.status_code, 200, complete.json)
            self.assertEqual(complete.json["reference"]["duration_ms"], 3000)
            self.assertEqual(upload.call_args.args[:2], ("POST", "/uploads/audios"))
            receipt = complete.json["reference"]["duration_receipt"]
            params = {"task_type": "separate", "audio_urls": [INPUT]}
            inputs = {
                "reference_receipts": [receipt],
                "duration_hints": [{"kind": "audio", "url": INPUT, "duration_ms": 1}],
            }
            quote = self.client.post("/api/seed-audio/quote", json={"parameters": params, **inputs})
            self.assertEqual(quote.json["quote"]["estimated_duration_ms"], 3000)
            with self.assertRaises(api.MusicError):
                References(server).pricing_durations(inputs, params, {}, owner="wrong-owner")
            wrong = self.client.post(
                "/api/seed-audio/quote",
                json={
                    "parameters": {**params, "audio_urls": [INPUT + "-other"]},
                    "reference_receipts": [receipt],
                },
            )
            self.assertEqual(wrong.status_code, 422)
        with (
            patch.object(server, "SUPABASE_STORAGE_ENABLED", True),
            patch.object(server, "SUPABASE_STORAGE_SERVICE_KEY", "fixture-only"),
            patch.object(server, "_supabase_create_signed_upload", return_value={"signed_url": INPUT}),
        ):
            response = self.client.post("/api/seed-audio/references/uploads", json=fields, headers=KEY)
            self.assertEqual(response.status_code, 200, response.json)
            self.assertEqual(response.json["signed_url"], INPUT)
            cap = self.client.get("/api/seed-audio/config").json["upload_limits"]["video"]
            self.assertEqual(cap, 50 << 20)
            oversized = {"kind": "video", "filename": "clip.mp4", "size": cap + 1}
            response = self.client.post("/api/seed-audio/references/uploads", json=oversized, headers=KEY)
            self.assertEqual(response.status_code, 400)
            self.assertEqual(response.json["code"], "SEED_AUDIO_INVALID")
            self.assertIn("50 MB", response.json["error"])
