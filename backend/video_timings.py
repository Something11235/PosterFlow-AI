"""Anonymous display estimates only. Never used for polling, settlement or job state."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from datetime import datetime, timedelta, timezone
import logging
import re
from statistics import median
from threading import Lock
from time import monotonic

try:
    from backend.supabase_service import SupabaseError, SupabaseGateway, is_supabase_configured
except ModuleNotFoundError:
    from supabase_service import SupabaseError, SupabaseGateway, is_supabase_configured


ROW_LIMIT = 500
GROUP_LIMIT = 31
MIN_SAMPLES = 3
_worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="video-timings")


def timing_medians(rows, models):
    """Rows are newest first. Each bucket keeps its own recent sample."""
    groups = defaultdict(list)
    for row in rows[:ROW_LIMIT]:
        if not isinstance(row, dict):
            continue
        model = row.get("model")
        resolution = str(row.get("resolution")).strip().lower()
        duration = row.get("requested_duration")
        if (model not in models or not re.fullmatch(r"(?:[0-9]{3,4}p|[0-9]k|f?hd)", resolution)
                or type(duration) is not int or not -1 <= duration <= 120):
            continue
        try:
            start = datetime.fromisoformat(str(row.get("created_at")).replace("Z", "+00:00"))
            end = datetime.fromisoformat(str(row.get("settled_at")).replace("Z", "+00:00"))
            seconds = (end - start).total_seconds()
        except (TypeError, ValueError, OverflowError):
            continue
        # Settlement can be delayed until a user reopens the page or tops up.
        if not 5 <= seconds <= 3600:
            continue
        length = "auto" if duration <= 0 else str(duration)
        for key in ("*", resolution, f"*:{length}", f"{resolution}:{length}"):
            sample = groups[model, key]
            if len(sample) < GROUP_LIMIT:
                sample.append(seconds)
    result = {}
    for (model, key), sample in groups.items():
        if len(sample) >= MIN_SAMPLES:
            result.setdefault(model, {})[key] = round(median(sample))
    return result


class VideoTimingCache:
    def __init__(self, models):
        self.models = models
        self._lock = Lock()
        self._pending = None
        self._snapshot = None
        self._refresh_at = 0.0

    def _refresh(self):
        try:
            since = datetime.now(timezone.utc) - timedelta(days=90)
            rows = SupabaseGateway()._request("GET", "/rest/v1/video_jobs", params={
                "select": "model,resolution,requested_duration,created_at,settled_at",
                "operation": "eq.generate", "billing_mode": "eq.platform",
                "status": "eq.completed", "billing_status": "eq.settled",
                "created_at": "gte." + since.isoformat(), "settled_at": "not.is.null",
                "order": "created_at.desc,id.desc", "limit": str(ROW_LIMIT),
            }, timeout=2)
            if isinstance(rows, list):
                self._snapshot = timing_medians(rows, self.models)
                self._refresh_at = monotonic() + 20 * 60
        except SupabaseError:
            pass
        except Exception as error:
            # Keep configuration available even if the optional response is malformed.
            logging.getLogger(__name__).warning("Video timing refresh failed (%s)", type(error).__name__)

    def warm(self):
        """Overlap a single optional history read with the existing price lookup."""
        if not is_supabase_configured():
            return
        with self._lock:
            if self._pending is not None and not self._pending.done():
                return
            if monotonic() >= self._refresh_at:
                self._refresh_at = monotonic() + 5 * 60  # Failed or unavailable worker.
                try:
                    self._pending = _worker.submit(self._refresh)
                except RuntimeError:
                    pass

    def read(self):
        # A slow or unavailable history service must not hold up the editor.
        if self._snapshot is None and self._pending is not None:
            try:
                self._pending.result(timeout=0.25)
            except FutureTimeout:
                pass
        return self._snapshot or {}
