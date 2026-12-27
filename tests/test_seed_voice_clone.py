"""No real keys, network, database, storage or user audio."""
import base64
import io
import json
import unittest
import uuid
import wave
from unittest.mock import Mock, patch

import requests
from werkzeug.datastructures import FileStorage
from werkzeug.test import encode_multipart

from backend import seed_tts as tts, seed_tts_jobs, seed_voice_clone as clone, server
from backend.supabase_service import SupabaseError
from tests.test_seed_tts import MP3, READY, FINAL, audio, lines, response


ROOT = "/api/seed-audio/clone/"
KEY = "user-voice-test-key"
HEADERS = {"X-Voice-Api-Key": KEY}
SLOT = "S_demo_slot1"
DEMO = "https://x.bytespeech.com/sample?signature=abc"
READY_SLOT = {"speaker_id": SLOT, "status": 2, "speaker_status": [{"model_type": 5, "demo_audio": DEMO}]}
PROMPT = {"speaker_id": SLOT, "consent": True, "confirm_cost": True,
          "prompt": "测试", "language_code": "zh-CN-x-sichuan", "speed": 1.2, "volume": 0.75}


def sample(seconds=10, channels=1, rate=24000, width=2):
    raw = io.BytesIO()
    with wave.open(raw, "wb") as out:
        out.setparams((channels, width, rate, 0, "NONE", "not compressed"))
        out.writeframes(bytes(int(seconds * rate) * channels * width))
    return raw.getvalue()


def voice(payload=READY_SLOT, status=200):
    return response([json.dumps(payload).encode()], status)


class VoiceCloneTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.auth = self.enterContext(patch.object(server, "require_authenticated_user", return_value=Mock(id="owner")))
        self.limit = self.enterContext(patch.object(server, "enforce_rate_limit"))
        self.gateway = self.enterContext(patch.object(server, "SupabaseGateway"))
        self.platform = self.enterContext(patch.object(seed_tts_jobs, "key", return_value="platform-key"))
        self.save = self.enterContext(patch.object(server, "_supabase_put"))
        self.http = self.enterContext(patch.object(clone.requests, "post", return_value=voice()))

    def tearDown(self):
        self.gateway.assert_not_called()
        self.platform.assert_not_called()
        self.save.assert_not_called()

    def register(self, raw=None, headers=HEADERS, **fields):
        with io.BytesIO(sample() if raw is None else raw) as input_audio:
            recording = FileStorage(input_audio, "sample.wav")
            boundary, data = encode_multipart({"sample": recording, "language": "0", "consent": "true",
                                               "speaker_id": SLOT, **fields})
        return self.client.post(ROOT + "register", data=data, headers=headers,
                                content_type="multipart/form-data; boundary=" + boundary)

    def status(self, speaker=SLOT, headers=HEADERS):
        return self.client.post(ROOT + "status", json={"speaker_id": speaker}, headers=headers)

    def speak(self, **fields):
        return self.client.post(ROOT + "synthesize", json={**PROMPT, **fields}, headers=HEADERS)

    def test_register_prepaid_exact_sample_and_only_personal_key(self):
        raw = sample(seconds=60)
        with patch("werkzeug.formparser.SpooledTemporaryFile") as disk:
            result = self.register(raw, language="1")
        self.assertEqual(result.json, {"speaker_id": SLOT, "ready": True, "failed": False, "demo_audio": DEMO})
        disk.assert_not_called()
        self.assertIn("private", result.headers["Cache-Control"])
        self.assertIn("no-store", result.headers["Cache-Control"])
        self.limit.assert_called_once_with("voice-clone-register", "owner", 5, 60)
        self.http.assert_called_once()
        call = self.http.call_args
        self.assertEqual(call.args[0], "https://voice.cn-beijing.volces.com/api/v3/tts/voice_clone")
        self.assertFalse(call.kwargs["allow_redirects"])
        self.assertTrue(call.kwargs["stream"])
        self.assertEqual(call.kwargs["headers"]["X-Api-Key"], KEY)
        self.assertEqual(uuid.UUID(call.kwargs["headers"]["X-Api-Request-Id"]).version, 4)
        self.assertEqual(call.kwargs["json"], {"speaker_id": SLOT, "language": 1,
                         "audio": {"format": "wav", "data": base64.b64encode(raw).decode()}})

    def test_postpaid_name_created_by_server_and_resolved_via_lookup(self):
        self.http.return_value = voice({"speaker_id": "custom_speaker_id", "status": 1})
        result = self.register(speaker_id="")
        name = result.json["speaker_id"]
        self.assertRegex(name, r"^PFVoice[0-9a-f]{32}$")
        self.assertFalse(result.json["ready"])
        payload = self.http.call_args.kwargs["json"]
        self.assertEqual(payload["speaker_id"], "custom_speaker_id")
        self.assertEqual(payload["custom_speaker_id"], name)
        self.http.return_value = voice()
        self.assertEqual(self.status(name).json["speaker_id"], SLOT)
        self.assertEqual(self.http.call_args.args[0], "https://voice.cn-beijing.volces.com/api/v3/tts/get_voice")
        self.assertEqual(self.http.call_args.kwargs["json"], {"speaker_id": "custom_speaker_id", "custom_speaker_id": name})
        self.assertEqual(self.register(speaker_id=name).status_code, 400)

    def test_bad_wav_headers_durations_and_form_data_never_sent(self):
        valid = sample()
        for raw in (b"RIFF", b"not audio", valid[:-1], valid + b"extra", sample(9.9), sample(60.01),
                    sample(channels=2), sample(rate=16000), sample(width=1),
                    valid[:34] + b"\x0f\x00" + valid[36:]):
            self.assertEqual(self.register(raw).status_code, 400)
        for fields in ({"language": "2"}, {"language": "zh"}, {"consent": "false"},
                       {"speaker_id": "S_../path"}):
            self.assertEqual(self.register(**fields).status_code, 400)
        self.assertEqual(self.register(consent=["true", "false"]).status_code, 413)
        self.assertEqual(self.register(bytes(clone.MAX_FORM_BYTES)).status_code, 413)
        self.http.assert_not_called()

    def test_auth_origin_and_personal_key_are_required_for_each_action(self):
        for action in ("register", "status", "synthesize"):
            def send(headers):
                return self.client.post(ROOT + action, headers=headers, json={})
            for headers in ({}, {"X-Music-Api-Key": "other"}, {**HEADERS, "X-Billing-Mode": "platform"},
                            {**HEADERS, "X-Voice-Endpoint": "https://untrusted.example"}):
                self.assertEqual(send(headers).status_code, 400)
            for headers in ({"Origin": "https://untrusted.example"}, {"Sec-Fetch-Site": "cross-site"}):
                self.assertEqual(send({**HEADERS, **headers}).status_code, 403)
            self.auth.side_effect = SupabaseError("AUTH_REQUIRED", "登录后再试", 401)
            self.assertEqual(send(HEADERS).status_code, 401)
            self.auth.side_effect = None
            self.limit.side_effect = server.ProviderError("RATE_LIMITED", "稍后再试", 429)
            self.assertEqual(send(HEADERS).status_code, 429)
            self.limit.side_effect = None
        self.http.assert_not_called()

    def test_status_only_returns_matching_3_0_demo_over_https(self):
        for status in (0, 1, 2, 3, 4):
            self.http.return_value = voice({**READY_SLOT, "status": status, "speaker_status": [
                {"model_type": 4, "demo_audio": DEMO}, {"model_type": 5, "demo_audio": "http://insecure.invalid"}]})
            self.assertEqual(self.status().json, {"speaker_id": SLOT, "ready": status in (2, 4), "failed": status in (0, 3)})
        self.http.return_value = voice({**READY_SLOT, "speaker_status": [{"model_type": 5, "demo_audio": DEMO + KEY}]})
        self.assertNotIn("demo_audio", self.status().json)

    def test_ineligible_or_different_voice_cannot_be_synthesized(self):
        for fields in ({"status": 1}, {"status": 0}, {"status": False}, {"speaker_id": "S_another"},
                       {"speaker_status": [{"model_type": 4}]}, {"speaker_id": "../../url"}):
            self.http.reset_mock()
            self.http.return_value = voice({**READY_SLOT, **fields})
            self.assertGreaterEqual(self.speak().status_code, 400)
            self.http.assert_called_once()

    def test_confirmations_are_booleans_and_legacy_voice_allowlist_stays_strict(self):
        for fields in ({"consent": 1}, {"consent": False}, {"confirm_cost": "true"}, {"confirm_cost": False},
                       {"speaker_id": next(iter(tts.VOICES))}, {"speaker_id": "S_..%2f"}, {"voice_id": SLOT},
                       {"speed": False}, {"volume": 3}, {"language_code": "?"}, {"prompt": ""}, {"prompt": "x" * 10001}):
            self.assertEqual(self.speak(**fields).status_code, 400)
        with self.assertRaises(clone.MusicError):
            tts.synthesize(KEY, {"voice_id": SLOT, "prompt": "test"}, uuid.uuid4())
        self.http.assert_not_called()

    def test_activated_voice_rechecked_then_mp3_streamed_including_large_output(self):
        records = [READY, *[audio(MP3) for _ in range(320)], FINAL]
        self.http.side_effect = [voice({"speaker_id": SLOT, "status": 4, "speaker_status": [{"model_type": 5}]}),
                                 response([lines(*records)])]
        result = self.speak()
        self.assertEqual(result.mimetype, "audio/mpeg")
        self.assertTrue(result.is_streamed)
        self.assertNotIn("Content-Length", result.headers)
        chunks = list(result.response)
        self.assertLessEqual(max(map(len, chunks)), 65536)
        self.assertGreater(sum(map(len, chunks)), 5 * 1024 * 1024)
        self.assertEqual(b"".join(chunks), MP3 * 320)
        check, synth = self.http.call_args_list
        self.assertEqual(check.kwargs["json"], {"speaker_id": SLOT})
        self.assertEqual(synth.args[0], f"https://voice.cn-beijing.volces.com/api/v3/text-to-speech/{SLOT}/streaming")
        self.assertEqual(synth.kwargs["json"]["model_id"], tts.MODEL)
        self.assertEqual(synth.kwargs["json"]["language_code"], "zh-CN-x-sichuan")
        self.assertEqual(synth.kwargs["json"]["voice_settings"], {"speed": 1.2, "volume": 0.75})
        for call in (check, synth):
            self.assertEqual(call.kwargs["headers"]["X-Api-Key"], KEY)
            self.assertFalse(call.kwargs["allow_redirects"])

    def test_unknown_replies_redirects_and_errors_never_echo_or_retry(self):
        self.http.side_effect = [voice({"code": 45001123, "message": KEY}, 400), voice(READY_SLOT, 307),
                                 response([b"x" * (clone.MAX_REPLY_BYTES + 1)]), requests.Timeout(KEY),
                                 voice(), response([lines(READY, audio(MP3))])]
        with self.assertNoLogs(level="WARNING"):
            for send in (self.status, self.status, self.status, self.register, self.speak):
                result = send()
                self.assertEqual(result.status_code, 502)
                self.assertTrue(result.json["error"])
                self.assertNotIn(KEY, result.get_data(as_text=True))
        self.assertEqual(self.http.call_count, 6)
