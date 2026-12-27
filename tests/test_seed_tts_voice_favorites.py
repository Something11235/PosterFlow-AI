"""Voice preferences are account-scoped and do not contact a provider or charge credits."""
import unittest
from unittest.mock import Mock, call, patch

from backend import seed_audio as audio, seed_tts as tts, server
from backend.supabase_service import SupabaseError

ENDPOINT = "/api/seed-audio/voice-favorites"
RPC = "sync_seed_tts_voice_favorites"
USER = "11111111-1111-4111-8111-111111111111"
OTHER = "22222222-2222-4222-8222-222222222222"
FIRST, SECOND = list(tts.VOICES)[:2]


class SeedVoiceFavoriteTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.auth = self.enterContext(patch.object(server, "require_authenticated_user", return_value=Mock(id=USER)))
        self.rate = self.enterContext(patch.object(server, "enforce_rate_limit"))
        self.db = self.enterContext(patch.object(server, "SupabaseGateway")).return_value
        self.provider = self.enterContext(patch.object(audio, "request_api"))
        self.enterContext(patch.dict("os.environ", {"APIMART_AUDIO_API_KEY": "", "VOLCENGINE_TTS_API_KEY": ""}))

    def tearDown(self):
        self.provider.assert_not_called()

    def test_read_uses_signed_in_owner_and_hides_discontinued_voices(self):
        self.db.rpc.return_value = {"voice_ids": [FIRST, "old-voice"]}
        response = self.client.get(ENDPOINT + "?user_id=" + OTHER)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json, {"success": True, "voice_ids": [FIRST]})
        self.assertIn("no-store", response.headers["Cache-Control"])
        self.auth.assert_called_once()
        self.db.rpc.assert_called_once_with(RPC, {"p_user_id": USER, "p_add": [], "p_remove": []})

    def test_add_and_remove_are_idempotent_deltas(self):
        self.db.rpc.return_value = {"voice_ids": [SECOND]}
        result = self.client.post(ENDPOINT, json={"add": [SECOND, SECOND], "remove": [FIRST]})
        self.assertEqual(result.json, {"success": True, "voice_ids": [SECOND]})
        self.auth.return_value = Mock(id=OTHER)
        self.client.post(ENDPOINT, json={"add": [SECOND]})
        self.client.post(ENDPOINT, json={"remove": [SECOND]})
        self.assertEqual(self.db.rpc.call_args_list, [
            call(RPC, {"p_user_id": USER, "p_add": [SECOND], "p_remove": [FIRST]}),
            call(RPC, {"p_user_id": OTHER, "p_add": [SECOND], "p_remove": []}),
            call(RPC, {"p_user_id": OTHER, "p_add": [], "p_remove": [SECOND]}),
        ])

    def test_complete_existing_library_may_be_merged_without_replacing_remote_choices(self):
        self.db.rpc.return_value = {"voice_ids": sorted(tts.VOICES)}
        result = self.client.post(ENDPOINT, json={"add": list(tts.VOICES)})
        self.assertCountEqual(result.json["voice_ids"], tts.VOICES)
        self.db.rpc.assert_called_once_with(RPC, {"p_user_id": USER, "p_add": sorted(tts.VOICES), "p_remove": []})

    def test_invalid_changes_are_rejected_before_rpc(self):
        for bad in ([], {"user_id": OTHER}, {"add": FIRST}, {"remove": None}, {"add": ["not-a-voice"]},
                    {"add": ["file://voice-id"]}, {"remove": [{}]}, {"add": [FIRST], "remove": [FIRST]},
                    {"add": [FIRST] * (len(tts.VOICES) + 1)}):
            with self.subTest(bad=bad):
                self.assertEqual(self.client.post(ENDPOINT, json=bad).status_code, 400)
        self.assertEqual(self.client.post(ENDPOINT, json={}, headers={"Origin": "https://other.invalid"}).status_code, 403)
        self.db.rpc.assert_not_called()

    def test_login_and_active_profile_are_required(self):
        self.auth.side_effect = SupabaseError("AUTH_REQUIRED", "login", 401)
        self.assertEqual(self.client.get(ENDPOINT).status_code, 401)
        self.assertEqual(self.client.post(ENDPOINT, json={"add": [FIRST]}).status_code, 401)
        self.db.rpc.assert_not_called()
        self.auth.side_effect = None
        self.db.rpc.return_value = {"code": "ACCOUNT_UNAVAILABLE"}
        self.assertEqual(self.client.get(ENDPOINT).status_code, 403)

    def test_transient_failure_never_returns_a_false_empty_library(self):
        self.db.rpc.side_effect = [SupabaseError("DOWN", "private database error"), {}, {"voice_ids": [None]}]
        for _ in range(3):
            result = self.client.get(ENDPOINT)
            self.assertEqual(result.status_code, 503)
            self.assertEqual(result.json["code"], "SEED_TTS_FAVORITES_UNAVAILABLE")
            self.assertNotIn("voice_ids", result.json)
            self.assertNotIn("private database error", result.json["error"])
