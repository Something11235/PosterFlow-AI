import hashlib
import json
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from backend import server


class UsageNoticeTests(unittest.TestCase):
    root = Path(__file__).resolve().parents[1]
    document = json.loads((root / "frontend/src/lib/usageNotice.json").read_text(encoding="utf-8"))
    snapshot = json.dumps(document, ensure_ascii=False, separators=(",", ":"))
    digest = hashlib.sha256(snapshot.encode()).hexdigest()
    path = "/api/account/usage-notice/" + document["version"]

    def test_published_snapshot_matches_rendered_text(self):
        migrations = self.root.joinpath("supabase/migrations").glob("*usage_notice*.sql")
        self.assertTrue(any(f"$document${self.snapshot}$document$, '{self.digest}'" in f.read_text(encoding="utf-8") for f in migrations))

    def test_guest_cannot_confirm_an_account(self):
        client = server.app.test_client()
        client.set_cookie(server.AUTH_COOKIE_NAME, "stale-cookie")
        self.assertEqual(client.post(self.path).status_code, 401)

    def test_verified_identity_and_server_time(self):
        client = server.app.test_client()
        gateway = Mock()
        actor = Mock(id="server-verified")
        headers = {"Authorization": "Bearer account-token", "X-Notice-SHA256": self.digest}
        with patch.object(server, "authenticate_access_token", return_value=actor), patch.object(server, "SupabaseGateway", return_value=gateway):
            for method, timestamp in (("GET", None), ("POST", "2026-11-29T12:00:00Z")):
                gateway.rpc.return_value = {"user_id": actor.id, "version": self.document["version"], "accepted_at": timestamp}
                result = client.open(self.path, method=method, headers=headers, json={"user_id": "other", "accepted_at": "1990-01-01"})
                self.assertEqual(result.get_json(), gateway.rpc.return_value)
                self.assertTrue(result.cache_control.no_store)
                gateway.rpc.assert_called_with("account_usage_notice", {"p_user_id": actor.id, "p_version": self.document["version"], "p_digest": self.digest, "p_accept": method == "POST"})
            gateway.rpc.return_value = None
            self.assertEqual(client.post(self.path, headers=headers).status_code, 409)
