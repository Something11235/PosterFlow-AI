import unittest
from unittest.mock import Mock, patch
from backend import server


class AdminMusicTests(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self.gateway = Mock()
        self.gateway.admin_console_snapshot.return_value = {"metrics": {"daily_active_users": 1}, "usage": []}
        self.gateway.admin_music_overview.return_value = {"activity": {"daily_active_users": 2}, "metrics": {"credits": 2}, "jobs": []}
        self.gateway.admin_ai_chat_overview.return_value = {"metrics": {"credits": "0.0123"}, "models": [], "jobs": []}
        self.gateway.admin_studio_overview.return_value = {"metrics": {"free": 3, "demo": 1, "credits": "0.1123"}, "jobs": []}
        self.gateway.admin_ppt_overview.return_value = {"metrics": {"credits": "0.0106"}, "models": [], "jobs": []}
        self.gateway.admin_audio_overview.return_value = {"metrics": {"credits": "3.5", "reserved": "2"}, "jobs": []}

    def test_console_keeps_legacy_data_and_includes_music_with_same_filters(self):
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console?from=2026-10-11&to=2026-10-23&search=someone")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["music"]["metrics"]["credits"], 2)
        self.assertEqual(self.gateway.admin_console_snapshot.call_args, self.gateway.admin_music_overview.call_args)
        self.assertEqual(response.json["ai_chat"]["metrics"]["credits"], "0.0123")
        self.assertEqual(response.json["3d"]["metrics"]["free"], 3)
        self.assertEqual(response.json["game"]["metrics"]["credits"], "0.1123")
        self.assertEqual(self.gateway.admin_console_snapshot.call_args, self.gateway.admin_ai_chat_overview.call_args)
        self.assertIn("no-store", response.headers["Cache-Control"])
        self.assertEqual(response.json["ppt"]["metrics"]["credits"], "0.0106")
        self.assertEqual(self.gateway.admin_console_snapshot.call_args, self.gateway.admin_ppt_overview.call_args)
        self.assertEqual(response.json["audio"]["metrics"], {"credits": "3.5", "reserved": "2"})
        self.assertEqual(self.gateway.admin_console_snapshot.call_args, self.gateway.admin_audio_overview.call_args)

    def test_non_admin_cannot_read_any_music_or_usage_data(self):
        with patch.object(server, "require_admin_user", side_effect=server.ProviderError("ADMIN_REQUIRED", "没有管理员权限", 403)):
            response = self.client.get("/api/admin/console")
        self.assertEqual(response.status_code, 403)
        self.gateway.admin_music_overview.assert_not_called()
        self.gateway.admin_ai_chat_overview.assert_not_called()
        self.gateway.admin_ppt_overview.assert_not_called()
        self.gateway.admin_audio_overview.assert_not_called()

    def test_initial_overview_only_runs_fast_and_media_reports(self):
        from threading import Event
        started = Event()
        def media(*_):
            started.set()
            return {"image_jobs": [], "jobs": []}
        def overview(*_):
            self.assertTrue(started.wait(2))
            return {"metrics": {"registered_users": 19}, "users": [], "usage": ["duplicate"]}
        self.gateway.admin_music_overview.side_effect = media
        self.gateway.admin_overview_fast.side_effect = overview
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console?section=overview")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["metrics"]["registered_users"], 19)
        self.assertNotIn("usage", response.json)
        self.assertIn("image_jobs", response.json["music"])
        self.gateway.admin_studio_overview.assert_not_called()
        self.gateway.admin_console_snapshot.assert_not_called()
        self.gateway.admin_ai_chat_overview.assert_not_called()
        self.gateway.admin_ppt_overview.assert_not_called()
        self.gateway.admin_audio_overview.assert_not_called()

    def test_overview_recovers_legacy_image_history_if_media_unavailable(self):
        self.gateway.admin_music_overview.side_effect = server.SupabaseError("UNAVAILABLE", "internal secret", 503)
        self.gateway.admin_overview_fast.return_value = {"metrics": {}}
        self.gateway.admin_console_snapshot.return_value = {"usage": [{"id": "image"}]}
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console?section=overview")
        self.assertEqual(response.json["usage"], [{"id": "image"}])
        self.assertIn("music_error", response.json)

    def test_only_requested_tab_runs_and_admin_is_rechecked(self):
        self.gateway.admin_profile.side_effect = [
            {"role": "admin", "status": "active"}, {"role": "user", "status": "active"},
            {"role": "admin", "status": "frozen"}, {"role": "admin", "status": "active", "deleted_at": "2026-01-01"},
        ]
        with patch.object(server, "require_authenticated_user", return_value=Mock(id="admin")), \
             patch.object(server, "ADMIN_USER_IDS", set()), patch.object(server, "SupabaseGateway", return_value=self.gateway):
            response = self.client.get("/api/admin/console?section=ai_chat&search=owner")
            self.assertEqual(response.status_code, 200)
            self.assertIn("ai_chat", response.json)
            self.assertNotIn("music", response.json)
            for _ in range(3):
                self.assertEqual(self.client.get("/api/admin/console?section=ai_chat").status_code, 403)
        self.assertEqual(self.gateway.admin_profile.call_count, 4)
        self.gateway.account_snapshot.assert_not_called()
        self.gateway.admin_ai_chat_overview.assert_called_once()
        self.assertEqual(self.gateway.admin_ai_chat_overview.call_args.args[2], "owner")
        self.gateway.admin_console_snapshot.assert_not_called()
        self.gateway.admin_overview_fast.assert_not_called()
        self.gateway.admin_music_overview.assert_not_called()
        self.gateway.admin_audio_overview.assert_not_called()
        self.gateway.admin_ppt_overview.assert_not_called()

    def test_studio_reports_are_isolated_and_require_active_admin(self):
        for section in ("3d", "game"):
            with self.subTest(section=section):
                self.gateway.reset_mock()
                url = "/api/admin/console?section=" + section + "&search=alice"
                with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
                    response = self.client.get(url)
                self.assertEqual(response.status_code, 200)
                self.assertIn("no-store", response.headers["Cache-Control"])
                self.assertEqual(set(response.json), {"success", "from", "to", section})
                args = self.gateway.admin_studio_overview.call_args.args
                self.assertEqual((args[0], args[3], args[4]), (section, "alice", 100))
                self.gateway.admin_ai_chat_overview.assert_not_called()
                self.gateway.admin_overview_fast.assert_not_called()
                with patch.object(server, "require_admin_user", side_effect=server.ProviderError("ADMIN_REQUIRED", "禁止访问", 403)):
                    self.assertEqual(self.client.get(url).status_code, 403)
                self.gateway.admin_studio_overview.assert_called_once()

    def test_studio_rpc_bounds_and_bad_response(self):
        from datetime import date
        gateway = Mock()
        gateway.rpc.return_value = {"metrics": None}
        for kind in ("3d", "unknown"):
            with self.assertRaises(server.SupabaseError):
                server.SupabaseGateway.admin_studio_overview(gateway, kind, date(2026, 12, 1), date(2026, 12, 2), "a"*165, 999)
        gateway.rpc.assert_called_once_with("get_admin_studio_overview", {
            "p_kind": "3d", "p_from": "2026-12-01", "p_to": "2026-12-02", "p_search": "a"*160, "p_limit": 100,
        })

    def test_invalid_section_or_date_never_loads_reports(self):
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            for query in ["section=bogus", "section=ai_chat&from=2000-01-01", "section=ppt&to=bad"]:
                self.assertEqual(self.client.get("/api/admin/console?" + query).status_code, 400)
        self.gateway.admin_ai_chat_overview.assert_not_called()
        self.gateway.admin_overview_fast.assert_not_called()
        self.gateway.admin_ppt_overview.assert_not_called()

    def test_chat_failure_is_local_to_chat_overview(self):
        self.gateway.admin_ai_chat_overview.side_effect = server.SupabaseError("UNAVAILABLE", "internal secret", 503)
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console")
        self.assertEqual(response.status_code, 200)
        self.assertIn("ai_chat_error", response.json)
        self.assertNotIn("ai_chat", response.json)
        self.assertIn("music", response.json)
        self.assertIn("ppt", response.json)
        self.assertNotIn("internal secret", response.get_data(as_text=True))

    def test_chat_rpc_bounds_and_malformed_data(self):
        from datetime import date
        gateway = Mock()
        gateway.rpc.return_value = {"metrics": None}
        with self.assertRaises(server.SupabaseError):
            server.SupabaseGateway.admin_ai_chat_overview(gateway, date(2026, 12, 1), date(2026, 12, 2), "a" * 170, 900)
        gateway.rpc.assert_called_once_with("get_admin_ai_chat_overview", {
            "p_from": "2026-12-01", "p_to": "2026-12-02", "p_search": "a" * 160, "p_limit": 100,
        })

    def test_audio_failure_is_local_to_audio_overview(self):
        self.gateway.admin_audio_overview.side_effect = server.SupabaseError("UNAVAILABLE", "internal secret", 503)
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console")
        self.assertEqual(response.status_code, 200)
        self.assertIn("audio_error", response.json)
        self.assertIn("ppt", response.json)
        self.assertNotIn("internal secret", response.get_data(as_text=True))

    def test_ppt_failure_is_local_to_ppt_overview(self):
        self.gateway.admin_ppt_overview.side_effect = server.SupabaseError("UNAVAILABLE", "internal secret", 503)
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console")
        self.assertEqual(response.status_code, 200)
        self.assertIn("ppt_error", response.json)
        self.assertNotIn("ppt", response.json)
        self.assertIn("music", response.json)
        self.assertNotIn("internal secret", response.get_data(as_text=True))

    def test_music_failure_is_reported_without_hiding_old_admin_controls(self):
        self.gateway.admin_music_overview.side_effect = server.SupabaseError("UNAVAILABLE", "internal secret", 503)
        with patch.object(server, "require_admin_user", return_value=(Mock(id="admin"), self.gateway)):
            response = self.client.get("/api/admin/console?from=2026-10-11&to=2026-10-23")
        self.assertEqual(response.status_code, 200)
        self.assertIn("music_error", response.json)
        self.assertIn("metrics", response.json)
        self.assertNotIn("internal secret", response.get_data(as_text=True))
