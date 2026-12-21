"""Synchronous speech, owner-scoped storage and billing through Flask, fully offline."""
import hashlib
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import ANY, Mock, call, patch

from backend import seed_audio as audio, seed_audio_routes as routes, seed_audio_store, seed_tts as tts, server
from backend.supabase_service import SupabaseError
from tests.test_seed_tts import MP3, RID, READY, FINAL, audio as audio_chunk, lines, response

ROOT = "/api/seed-audio"
USER = "11111111-1111-4111-8111-111111111111"
OWNER = "user-" + USER
PATH = f"posterflow/{OWNER}/seed-tts/{RID}/speech.mp3"
SIGNED = "https://storage.example.invalid/signed-speech.mp3"
TTS_KEY = "synthetic-voice"
AUDIO_KEY = "synthetic-audio"
PERSONAL = {"X-Billing-Mode": "own_key", "X-Music-Api-Key": "personal-audio"}
PARAMS = {"model": tts.MODEL, "prompt": "你好，world!", "language_code": "zh", "speed": 1.25}


def finish(success, reason=None):
    return call("finish_seed_tts_job", {
        "p_owner": OWNER, "p_request_id": RID, "p_success": success, "p_error_code": reason,
    })


class SeedTtsRouteTests(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict("os.environ", {
            "SEED_AUDIO_LOCAL_DB": "", "APIMART_AUDIO_API_KEY": AUDIO_KEY,
            "APIMART_MUSIC_API_KEY": "", "VOLCENGINE_TTS_API_KEY": TTS_KEY,
            "SEED_AUDIO_RECONCILE_SECRET": "synthetic-reconcile",
        }))
        self.enterContext(patch.object(server, "SUPABASE_STORAGE_ENABLED", True))
        self.enterContext(patch.object(server, "SUPABASE_STORAGE_SERVICE_KEY", "synthetic-storage"))
        self.enterContext(patch.object(routes, "is_supabase_configured", return_value=True))
        self.enterContext(patch.object(server, "enforce_rate_limit"))
        self.enterContext(patch.object(server, "optional_authenticated_user", return_value=Mock(id=USER)))
        self.auth = self.enterContext(patch.object(server, "require_authenticated_user", return_value=Mock(id=USER)))
        self.account = self.enterContext(patch.object(server, "SupabaseGateway")).return_value
        self.account.rpc.return_value = {"email_verified": True, "profile": {"status": "active"}}
        self.db = self.enterContext(patch.object(seed_audio_store, "SupabaseGateway")).return_value
        self.put = self.enterContext(patch.object(server, "_supabase_put"))
        self.files = self.enterContext(patch.object(server, "_supabase_list", return_value=[]))
        self.sign = self.enterContext(patch.object(server, "_supabase_create_signed_url", return_value=SIGNED))
        self.apimart = self.enterContext(patch.object(audio, "request_api"))
        stream = response([lines(READY, audio_chunk(MP3), FINAL)])
        self.http = self.enterContext(patch.object(tts.requests, "post", return_value=stream))
        self.client = server.app.test_client()
        now = datetime.now(timezone.utc)
        self.hold = dict(request_id=RID, owner_scope=OWNER, model=tts.MODEL, task_type="tts", price_kind="tts",
                         billing_mode="platform", status="submitting", billing_status="reserved",
                         reserved_credits=0.05, charged_credits=0, pricing_profile={"characters": 11},
                         created_at=now.isoformat())
        self.stale = dict(self.hold, created_at=(now - timedelta(minutes=16)).isoformat())
        self.done = dict(self.hold, status="completed", billing_status="settled", charged_credits=0.05)
        self.refund = dict(self.hold, status="failed", billing_status="refunded")
        self.started = {"ok": True, "existing": False, "job": self.hold, "balance": 9.95}
        self.settled = {"ok": True, "job": self.done, "balance": 9.95}

    def send(self, headers=None, params=PARAMS, expected=0.05):
        return self.client.post(ROOT + "/generations", headers=headers, json={
            "request_id": RID, "parameters": params, "expected_reserved_credits": expected,
        })

    def query(self, headers=None):
        return self.client.get(ROOT + "/tasks/" + RID, headers=headers)

    def test_quote_counts_han_twice_and_never_holds_funds(self):
        for text, chars, price in (("你好，world!", 11, 0.05), ("汉" * 528, 1056, 0.55), ("汉" * 10000, 20000, 9.5)):
            result = self.client.post(ROOT + "/quote", json={"parameters": dict(PARAMS, prompt=text)})
            self.assertEqual(result.json["quote"], {"characters": chars, "reserved_credits": price})
        self.db.rpc.assert_not_called()
        self.http.assert_not_called()
        self.apimart.assert_not_called()

    def test_mismatched_quote_and_invalid_controls_are_rejected_before_reservation(self):
        for expected in (None, True, "0.05", 0.5, 1, 0):
            result = self.send(expected=expected)
            self.assertEqual(result.status_code, 409)
            self.assertEqual(result.json["code"], "SEED_AUDIO_QUOTE_CHANGED")
            self.assertEqual(result.json["reserved_credits"], 0.05)
        for extra in ({"prompt": "   "}, {"voice_id": "unknown"}, {"endpoint": "override"}, {"speed": 10}):
            self.assertEqual(self.send(params={**PARAMS, **extra}).json["code"], "SEED_TTS_INVALID")
        self.db.rpc.assert_not_called()
        self.http.assert_not_called()

    def test_tts_rejects_personal_key_mixed_mode_and_unverified_or_frozen_accounts(self):
        for headers in (PERSONAL, {"X-Billing-Mode": "own_key"}, {"X-Music-Api-Key": "personal"},
                        {"X-Music-Endpoint": "https://example.invalid/api"}):
            self.assertEqual(self.send(headers=headers).status_code, 400)
        self.account.rpc.return_value = {"email_verified": False}
        self.assertEqual(self.send().json["code"], "EMAIL_UNVERIFIED")
        self.account.rpc.return_value = {"email_verified": True, "profile": {"status": "frozen"}}
        self.assertEqual(self.send().json["code"], "ACCOUNT_FROZEN")
        self.auth.side_effect = SupabaseError("AUTH_REQUIRED", "login", 401)
        self.assertEqual(self.send().status_code, 401)
        self.db.rpc.assert_not_called()
        self.http.assert_not_called()
        self.apimart.assert_not_called()

    def test_unconfigured_tts_cannot_fall_back_to_an_audio_or_music_key(self):
        with patch.dict("os.environ", {"VOLCENGINE_TTS_API_KEY": "", "APIMART_MUSIC_API_KEY": "music"}):
            config = self.client.get(ROOT + "/config").json
            self.assertFalse(config["tts_configured"])
            self.assertTrue(config["platform_configured"])
            self.assertEqual(self.send().json["code"], "SEED_TTS_NOT_CONFIGURED")
        with patch.object(server, "SUPABASE_STORAGE_ENABLED", False):
            self.assertFalse(self.client.get(ROOT + "/config").json["tts_configured"])
            self.assertEqual(self.send().json["code"], "SEED_TTS_NOT_CONFIGURED")
        self.db.rpc.assert_not_called()
        self.apimart.assert_not_called()
        self.http.assert_not_called()

    def test_tts_only_installation_delivers_after_private_save_and_settlement(self):
        steps = Mock()
        for item, name in ((self.db.rpc, "ledger"), (self.http, "stream"), (self.put, "put"), (self.sign, "sign")):
            steps.attach_mock(item, name)
        self.db.rpc.side_effect = [self.started, self.settled]
        with patch.dict("os.environ", {"APIMART_AUDIO_API_KEY": ""}):
            config = self.client.get(ROOT + "/config").json
            self.assertTrue(config["tts_configured"])
            self.assertFalse(config["platform_configured"])
            self.assertNotIn(TTS_KEY, str(config))
            self.assertEqual(self.send(params={"prompt": "legacy"}).json["code"], "SEED_AUDIO_NOT_CONFIGURED")
            result = self.send()
        self.assertEqual(result.status_code, 200, result.json)
        self.assertEqual([item[0] for item in steps.mock_calls], ["ledger", "stream", "put", "ledger", "sign"])
        begin, settled = self.db.rpc.call_args_list
        self.assertEqual(begin, call("begin_seed_tts_job", dict(
            p_owner=OWNER, p_user_id=USER, p_request_id=RID, p_fingerprint=ANY,
            p_characters=11, p_expected_reserved_credits=0.05,
        )))
        self.assertRegex(begin.args[1]["p_fingerprint"], r"^[a-f0-9]{64}$")
        self.assertEqual(settled, finish(True))
        self.http.assert_called_once()
        self.assertEqual(self.http.call_args.kwargs["headers"]["X-Api-Key"], TTS_KEY)
        self.assertEqual(self.http.call_args.kwargs["json"]["text"], PARAMS["prompt"])
        self.assertNotIn(AUDIO_KEY, str(self.http.call_args))
        self.apimart.assert_not_called()
        self.put.assert_called_once_with(PATH, MP3, "audio/mpeg")
        self.sign.assert_called_once_with(PATH, expires_in=3600)
        self.assertEqual(result.json["job"]["characters"], 11)
        self.assertEqual(result.json["job"]["charged_credits"], 0.05)
        self.assertEqual(result.json["result"]["audios"][0]["url"], SIGNED)
        self.assertEqual(result.headers["Cache-Control"], "private, no-store")
        for private in (TTS_KEY, OWNER, PARAMS["prompt"], "pricing_profile"):
            self.assertNotIn(private, str(result.json))
        for private in (TTS_KEY, SIGNED, PARAMS["prompt"]):
            self.assertNotIn(private, str(self.db.mock_calls))

    def test_legacy_seed_audio_uses_only_its_dedicated_apimart_key(self):
        audio_job = dict(self.hold, model=audio.MODEL, price_kind="text", task_type="generate", status="submitted")
        self.db._request.return_value = []
        self.db.rpc.return_value = {"ok": True, "job": audio_job}
        self.apimart.return_value = [{"task_id": "task_legacy_audio"}]
        result = self.send(params={"prompt": "试音"}, expected=0.3)
        self.assertEqual(result.status_code, 202, result.json)
        self.assertEqual(self.apimart.call_args.args[2].key, AUDIO_KEY)
        self.assertEqual([c.args[0] for c in self.db.rpc.call_args_list],
                         ["begin_seed_audio_job", "apply_seed_audio_job"])
        self.http.assert_not_called()

    def test_ledger_rejection_does_not_synthesize(self):
        for code in ("INSUFFICIENT_CREDITS", "AUDIO_REQUEST_CONFLICT", "AUDIO_QUOTE_CHANGED"):
            self.db.rpc.return_value = {"ok": False, "code": code, "reserved_credits": 1}
            result = self.send()
            self.assertEqual(result.status_code, 409)
            if code == "AUDIO_QUOTE_CHANGED":
                self.assertEqual(result.json["reserved_credits"], 1)
        self.http.assert_not_called()
        self.put.assert_not_called()

    def test_retry_only_the_final_ledger_write_never_the_provider_or_upload(self):
        self.db.rpc.side_effect = [self.started, SupabaseError("UNAVAILABLE", "temporary", 503), self.settled]
        result = self.send()
        self.assertEqual(result.json["job"]["billing_status"], "settled")
        self.assertEqual(self.db.rpc.call_args_list[1:], [finish(True), finish(True)])
        self.put.assert_called_once()
        self.http.assert_called_once()

    def test_incomplete_audio_provider_rejection_and_private_upload_failure_request_refunds(self):
        for code, wire in (
            ("SEED_TTS_PROVIDER_FAILED", response([lines(READY, audio_chunk(MP3))])),
            ("SEED_TTS_ACCESS", response([], status=403)),
            ("SEED_TTS_SAVE_FAILED", response([lines(READY, audio_chunk(MP3), FINAL)])),
        ):
            with self.subTest(code=code):
                self.http.return_value = wire
                self.put.reset_mock()
                self.put.side_effect = RuntimeError("private-error") if code == "SEED_TTS_SAVE_FAILED" else None
                self.db.rpc.side_effect = [self.started, {"ok": True, "job": dict(self.refund, error_code=code)}]
                result = self.send()
                self.assertEqual(self.db.rpc.call_args, finish(False, code))
                self.assertEqual(result.json["job"]["billing_status"], "refunded")
                self.assertIn("退回", result.json["job"]["failure_reason"])
                self.assertNotIn("private-error", str(result.json))
                self.assertNotIn("result", result.json)
                if code != "SEED_TTS_SAVE_FAILED":
                    self.put.assert_not_called()
        self.sign.assert_not_called()

    def test_permission_rejection_is_actionable_and_persists_on_query(self):
        code = "SEED_TTS_MODEL_ACCESS"
        failed = dict(self.refund, error_code=code)
        self.http.return_value = response([lines({"event": "error", "error": {
            "code": "model_access_denied", "message": "private-error",
        }})], status=403)
        self.db.rpc.side_effect = [self.started, {"ok": True, "job": failed}]
        self.db._request.return_value = [failed]
        for result in (self.send(), self.query()):
            reason = result.json["job"]["failure_reason"]
            self.assertIn("Seed TTS 3.0 调用权限", reason)
            self.assertIn("已退回积分", reason)
            self.assertNotIn("private-error", str(result.json))
        self.assertEqual(self.db.rpc.call_args, finish(False, code))
        self.http.assert_called_once()
        self.put.assert_not_called()
        legacy = routes.public(dict(failed, error_code="SEED_TTS_PROVIDER_REJECTED"))
        self.assertNotIn("检查文本", legacy["failure_reason"])

    def test_replay_and_refresh_only_sign_settled_results_even_after_key_removal(self):
        self.db.rpc.return_value = {**self.settled, "existing": True}
        result = self.send()
        self.assertTrue(result.json["idempotent"])
        self.assertEqual(result.json["result"]["audios"][0]["url"], SIGNED)
        self.db.rpc.assert_called_once()
        self.db._request.return_value = [self.done]
        with patch.dict("os.environ", {"VOLCENGINE_TTS_API_KEY": "", "APIMART_AUDIO_API_KEY": ""}):
            self.sign.side_effect = RuntimeError("private-error")
            result = self.query()
            self.assertIn("warning", result.json)
            self.assertNotIn("result", result.json)
            self.assertNotIn("private-error", str(result.json))
            self.sign.side_effect = None
            self.assertEqual(self.query().json["result"]["audios"][0]["url"], SIGNED)
        self.http.assert_not_called()
        self.put.assert_not_called()
        self.apimart.assert_not_called()

    def test_owner_filter_and_key_scope_isolate_history_and_query(self):
        self.db._request.return_value = [self.done]
        result = self.client.get(ROOT + "/tasks")
        self.assertEqual(result.json["jobs"][0]["characters"], 11)
        self.assertNotIn("owner_scope", result.json["jobs"][0])
        self.assertEqual(self.db._request.call_args.kwargs["params"]["owner_scope"], "eq." + OWNER)
        self.db._request.return_value = []
        self.assertEqual(self.query(PERSONAL).status_code, 404)
        params = self.db._request.call_args.kwargs["params"]
        self.assertEqual(params["request_id"], "eq." + RID)
        digest = hashlib.sha256(PERSONAL["X-Music-Api-Key"].encode()).hexdigest()
        self.assertEqual(params["owner_scope"], f"eq.{OWNER}-{digest}")
        self.sign.assert_not_called()
        self.apimart.assert_not_called()
        self.http.assert_not_called()

    def test_recover_only_expired_submissions_by_their_exact_private_filename(self):
        self.db._request.return_value = [self.hold]
        self.assertEqual(self.query().json["job"]["status"], "submitting")
        self.db.rpc.assert_not_called()
        self.files.assert_not_called()
        self.db._request.return_value = [self.stale]
        self.files.return_value = [{"name": "other.mp3"}]
        self.db.rpc.return_value = {"ok": True, "job": dict(self.refund, error_code="SEED_TTS_TIMEOUT")}
        self.assertEqual(self.query().json["job"]["billing_status"], "refunded")
        self.db.rpc.assert_called_once_with("finish_seed_tts_job", {
            "p_owner": OWNER, "p_request_id": RID, "p_success": False, "p_error_code": "SEED_TTS_TIMEOUT",
        })
        self.sign.assert_not_called()
        self.files.return_value = [{"name": "speech.mp3"}]
        self.db.rpc.return_value = self.settled
        self.assertEqual(self.query().json["result"]["audios"][0]["url"], SIGNED)
        self.files.assert_called_with(PATH.rsplit("/", 1)[0])
        self.assertEqual(self.db.rpc.call_args, finish(True))
        self.http.assert_not_called()

    def test_reconciler_resolves_stale_tts_without_apimart_submission_or_playback_links(self):
        self.db._request.return_value = [self.stale]
        self.files.return_value = [{"name": "speech.mp3"}]
        self.db.rpc.return_value = self.settled
        with patch.dict("os.environ", {"APIMART_AUDIO_API_KEY": "", "VOLCENGINE_TTS_API_KEY": ""}):
            self.assertEqual(self.client.post(ROOT + "/reconcile").status_code, 401)
            self.db._request.assert_not_called()
            result = self.client.post(ROOT + "/reconcile", headers={"Authorization": "Bearer synthetic-reconcile"})
        self.assertEqual(result.json["checked"], 1, result.json)
        filters = self.db._request.call_args.kwargs["params"]
        self.assertEqual((filters["model"], filters["status"]), ("eq." + tts.MODEL, "eq.submitting"))
        self.assertTrue(filters["created_at"].startswith("lt."))
        self.assertEqual(self.db.rpc.call_args, finish(True))
        self.http.assert_not_called()
        self.apimart.assert_not_called()
        self.sign.assert_not_called()
