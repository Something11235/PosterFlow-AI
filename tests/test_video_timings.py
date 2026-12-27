import unittest
from datetime import datetime, timedelta, timezone
from threading import Event
from unittest.mock import Mock, patch

from flask import Flask

from backend import video_routes as routes, video_timings as timings


MODEL = routes.VIDEO_MODELS[0]


def row(seconds, **overrides):
    start = datetime.now(timezone.utc) - timedelta(hours=8)
    return {
        "model": MODEL, "resolution": "720P", "requested_duration": 5,
        "created_at": start.isoformat().replace("+00:00", "Z"),
        "settled_at": (start + timedelta(seconds=seconds)).astimezone(timezone(timedelta(hours=8))).isoformat(),
        **overrides,
    }


class VideoTimingTests(unittest.TestCase):
    def test_medians_separate_models_resolutions_and_auto_duration(self):
        rows = [row(t) for t in (60, 120, 90)]
        rows.extend(row(t, requested_duration=d) for t, d in ((150, -1), (160, 0), (180, -1)))
        rows.extend([row(210, resolution="4K"), row(300, resolution="4K")])
        rows.extend([row(330, model=routes.VIDEO_MODELS[1])] * 2)
        self.assertEqual(timings.timing_medians(rows, routes.VIDEO_MODELS), {
            MODEL: {"*": 155, "720p": 135, "720p:5": 90, "720p:auto": 160,
                    "*:5": 120, "*:auto": 160},
        })

    def test_all_models_and_resolution_shapes(self):
        for resolution in ("360p", "480P", "720p", "768p", "1080p", "2K", "4k", "HD", "FHD"):
            rows = [row(65, resolution=resolution, model=m) for m in routes.VIDEO_MODELS] * 3
            result = timings.timing_medians(rows, routes.VIDEO_MODELS)
            self.assertEqual(set(result), set(routes.VIDEO_MODELS))
            for estimates in result.values():
                self.assertEqual(estimates[resolution.lower() + ":5"], 65)

    def test_malformed_and_extreme_rows_do_not_count_toward_threshold(self):
        rows = [None, {}, row(-10), row(2), row(3601), row(120, created_at="bad"),
                row(120, settled_at=None), row(120, model="unrecognized"),
                row(120, resolution="private"), row(120, requested_duration=True),
                row(120, requested_duration=-2), row(120), row(120)]
        self.assertEqual(timings.timing_medians(rows, routes.VIDEO_MODELS), {})

    def test_each_group_uses_only_recent_rows(self):
        rows = [row(40)] * timings.GROUP_LIMIT + [row(130)] * timings.GROUP_LIMIT
        rows += [row(90, resolution="1080p")] * 3
        rows += [row(60)] * timings.ROW_LIMIT + [row(10, resolution="4K")] * 3
        result = timings.timing_medians(rows, routes.VIDEO_MODELS)[MODEL]
        self.assertEqual(result["*"], 40)
        self.assertEqual(result["720p:5"], 40)
        self.assertEqual(result["1080p:5"], 90)
        self.assertNotIn("4k", result)

    def test_config_only_exposes_cached_aggregate_and_keeps_rates(self):
        app = Flask(__name__)
        app.register_blueprint(routes.create_video_blueprint(Mock(), Mock(), [], Mock(available=True)))
        client = app.test_client()
        with patch.object(timings, "is_supabase_configured", return_value=True), \
                patch.object(routes, "supplier_prices", return_value={"video": {"test": 3}}), \
                patch.object(timings, "SupabaseGateway") as gateway:
            request = gateway.return_value._request
            request.return_value = [row(t, user_id="secret", history_prompt="private") for t in (60, 90, 300)]
            response = client.get("/api/video/config")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json["video_rates"], {"test": 3})
            self.assertEqual(response.json["video_timings"], {
                MODEL: {"*": 90, "720p": 90, "*:5": 90, "720p:5": 90},
            })
            self.assertEqual(client.get("/api/video/config").json, response.json)
            request.assert_called_once()
            self.assertEqual(request.call_args.args, ("GET", "/rest/v1/video_jobs"))
            params = request.call_args.kwargs["params"]
            self.assertEqual(params["select"], "model,resolution,requested_duration,created_at,settled_at")
            self.assertEqual(params["status"], "eq.completed")
            self.assertEqual(params["operation"], "eq.generate")
            self.assertEqual(params["billing_mode"], "eq.platform")
            self.assertEqual(params["billing_status"], "eq.settled")
            self.assertEqual(params["settled_at"], "not.is.null")
            self.assertEqual(params["order"], "created_at.desc,id.desc")
            self.assertEqual(int(params["limit"]), timings.ROW_LIMIT)

    @patch.object(timings, "is_supabase_configured", return_value=True)
    @patch.object(timings, "SupabaseGateway")
    @patch.object(timings, "monotonic")
    def test_cache_retains_last_success_and_backs_off_even_on_unexpected_errors(self, clock, gateway, _):
        cache = timings.VideoTimingCache(routes.VIDEO_MODELS)
        request = gateway.return_value._request
        request.side_effect = [ValueError("malformed"), [row(130)] * 3,
                               timings.SupabaseError("offline", "offline", 503), []]
        clock.return_value = 5
        with self.assertLogs(timings.__name__, "WARNING"):
            cache.warm()
            self.assertEqual(cache.read(), {})
        clock.return_value = 304
        cache.warm()
        self.assertEqual(request.call_count, 1)
        clock.return_value = 305
        cache.warm()
        self.assertEqual(cache.read()[MODEL]["*"], 130)
        clock.return_value = 1504
        cache.warm()
        self.assertEqual(request.call_count, 2)
        clock.return_value = 1505
        cache.warm()
        cache._pending.result(timeout=2)
        self.assertEqual(cache.read()[MODEL]["*"], 130)
        clock.return_value = 1804
        cache.warm()
        self.assertEqual(request.call_count, 3)
        clock.return_value = 1805
        cache.warm()
        cache._pending.result(timeout=2)
        self.assertEqual(cache.read(), {})

    @patch.object(timings, "SupabaseGateway")
    def test_no_query_without_database_and_slow_reads_are_coalesced(self, gateway):
        cache = timings.VideoTimingCache(routes.VIDEO_MODELS)
        with patch.object(timings, "is_supabase_configured", return_value=False):
            cache.warm()
            self.assertEqual(cache.read(), {})
            gateway.assert_not_called()
        release = Event()
        with patch.object(timings, "is_supabase_configured", return_value=True):
            request = gateway.return_value._request
            request.side_effect = lambda *a, **kw: [row(80)] * 3 if release.wait(3) else []
            try:
                cache.warm()
                cache.warm()
                self.assertEqual(cache.read(), {})
                self.assertFalse(cache._pending.done())
            finally:
                release.set()
                cache._pending.result(timeout=2)
            self.assertEqual(cache.read()[MODEL]["*"], 80)
            request.assert_called_once()

    def test_settled_timestamp_is_optional_for_existing_jobs(self):
        self.assertIsNone(routes.public_job({"status": "processing"})["settled_at"])
        job = row(120, status="completed")
        self.assertEqual(routes.public_job(job)["settled_at"], job["settled_at"])
