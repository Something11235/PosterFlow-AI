"""Test the account marker route without network, user data or model calls."""
import unittest
from unittest.mock import Mock, call, patch

from backend import server
from backend.model_badges import MODEL_IDS
from backend.supabase_service import SupabaseError

ENDPOINT = "/api/favorites/"
RPC = "sync_account_favorites"
OWNER = "11111111-1111-4111-8111-111111111111"
OTHER = "22222222-2222-4222-8222-222222222222"
RID = "12345678-12ab-4cd3-afed-1234567890ab"


class AccountFavoriteTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.auth = self.enterContext(patch.object(server, "require_authenticated_user", return_value=Mock(id=OWNER)))
        self.rate = self.enterContext(patch.object(server, "enforce_rate_limit"))
        self.db = self.enterContext(patch.object(server, "SupabaseGateway")).return_value
        self.db.rpc.return_value = {"ids": []}

    def test_get_reads_only_authenticated_owners_ids_and_disallows_caching(self):
        self.db.rpc.return_value = {"ids": [RID], "private": "internal"}
        result = self.client.get(ENDPOINT + "chat?user_id=" + OTHER)
        self.assertEqual(result.json, {"success": True, "ids": [RID]})
        self.assertIn("no-store", result.headers["Cache-Control"])
        self.assertIn("private", result.headers["Cache-Control"])
        self.db.rpc.assert_called_once_with(RPC, {"p_user_id": OWNER, "p_scope": "chat", "p_add": [], "p_remove": []})
        self.auth.assert_called_once()
        self.rate.assert_called_once()

    def test_models_are_limited_to_catalog_and_separated_by_scope(self):
        self.db.rpc.return_value = {"ids": [*MODEL_IDS, "retired"]}
        for scope in ("models-platform", "models-own_key"):
            result = self.client.post(ENDPOINT + scope, json={"add": list(MODEL_IDS)})
            self.assertEqual(result.json, {"success": True, "ids": list(MODEL_IDS)})
            self.db.rpc.assert_called_with(RPC, {
                "p_user_id": OWNER, "p_scope": scope, "p_add": list(MODEL_IDS), "p_remove": [],
            })

    def test_work_keys_include_history_aliases_comparison_media_and_projects(self):
        rows = [f"file:{kind}:{RID}:1" for kind in ("image", "video", "audio")]
        rows += [f"history:{kind}:{RID}" for kind in ("image", "video", "music")]
        rows += [f"{kind}:{RID}" for kind in ("audio", "3d", "game", "canvas", "ppt")]
        rows += [f"ppt:guest-original-{RID}"]
        self.db.rpc.return_value = {"ids": rows}
        self.assertEqual(self.client.post(ENDPOINT + "works", json={"add": rows}).json,
                         {"success": True, "ids": rows})

    def test_deltas_preserve_order_and_are_bound_to_the_current_user(self):
        url = ENDPOINT + "tavern"
        a, b = "tavern-xiyue", "character-" + RID
        self.client.post(url, json={"add": [a, b, a], "remove": ["old", "old"]})
        self.auth.return_value = Mock(id=OTHER)
        self.client.post(url, json={"remove": [a]})
        self.assertEqual(self.db.rpc.call_args_list, [
            call(RPC, {"p_user_id": OWNER, "p_scope": "tavern", "p_add": [a, b], "p_remove": ["old"]}),
            call(RPC, {"p_user_id": OTHER, "p_scope": "tavern", "p_add": [], "p_remove": [a]}),
        ])
        batch = [f"character-{i}" for i in range(300)]
        self.assertEqual(self.client.post(url, json={"add": batch}).status_code, 200)
        self.assertEqual(self.db.rpc.call_args.args[1]["p_add"], batch)

    def test_rejects_unknown_scopes_unsafe_keys_and_private_data_before_rpc(self):
        for scope, value in (
            ("models-own_key", "my-custom-model"), ("models-platform", "unknown"),
            ("chat", "user message"), ("chat", "session:" + RID), ("works", "ppt:initial"),
            ("works", f"file:image:{RID}:0"), ("works", "https://host/media"),
            ("works", "history:image:" + RID + "\n"), ("tavern", "a" * 101),
            ("tavern", {"id": "valid", "name": "private"}), ("tavern", "prompt text"),
            ("tavern", "用户私密资料"), ("voices", "system"), ("models-other", MODEL_IDS[0]),
        ):
            with self.subTest(scope=scope, value=value):
                result = self.client.post(ENDPOINT + scope, json={"add": [value]})
                self.assertEqual(result.status_code, 400)
                self.assertEqual(result.json["code"], "FAVORITES_INVALID")
        for bad in ([], {"user_id": OTHER}, {"scope": "chat"}, {"add": "a"}, {"remove": None},
                    {"add": ["a"], "remove": ["a"]}, {"add": ["a"] * 300, "remove": ["b"]}):
            self.assertEqual(self.client.post(ENDPOINT + "tavern", json=bad).status_code, 400)
        self.assertEqual(self.client.post(ENDPOINT + "chat", data="not json").status_code, 400)
        self.assertEqual(self.client.post(ENDPOINT + "chat", json={"add": ["a"*65536]}).status_code, 413)
        self.assertEqual(self.client.post(ENDPOINT + "chat", json={}, headers={"Origin": "https://other.invalid"}).status_code, 403)
        self.db.rpc.assert_not_called()

    def test_auth_and_limits(self):
        url = ENDPOINT + "chat"
        self.auth.side_effect = [SupabaseError("AUTH_REQUIRED", "login", 401),
                                 server.ProviderError("AUTH_REQUIRED", "login", 401)]
        self.assertEqual(self.client.get(url).status_code, 401)
        self.assertEqual(self.client.post(url, json={"add": [RID]}).status_code, 401)
        self.auth.side_effect = None
        self.rate.side_effect = server.ProviderError("RATE_LIMITED", "rate", 429)
        self.assertEqual(self.client.post(url, json={}).status_code, 429)
        self.db.rpc.assert_not_called()
        self.rate.side_effect = None
        for status, code in ((403, "ACCOUNT_UNAVAILABLE"), (409, "FAVORITES_LIMIT"), (400, "FAVORITES_INVALID")):
            self.db.rpc.return_value = {"code": code}
            result = self.client.post(url, json={"add": [RID]})
            self.assertEqual(result.status_code, status)
            self.assertEqual(result.json["code"], code)
            self.assertNotIn("ids", result.json)

    def test_unavailable_or_corrupt_data_does_not_clear_the_clients_collection(self):
        failures = [SupabaseError("DOWN", "private database error"), None, {}, {"ids": [False]},
                    {"ids": ["private database error"]}, {"ids": [], "code": "UNKNOWN"}]
        self.db.rpc.side_effect = failures
        for _ in failures:
            result = self.client.get(ENDPOINT + "chat")
            self.assertEqual(result.status_code, 503)
            self.assertEqual(result.json["code"], "FAVORITES_UNAVAILABLE")
            self.assertNotIn("ids", result.json)
            self.assertNotIn("private database error", result.json["error"])
