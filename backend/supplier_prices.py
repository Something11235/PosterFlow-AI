"""Small in-process cache for display only. SQL snapshots rates when reserving a job."""
from threading import Lock
from time import monotonic

try:
    from backend.supabase_service import is_supabase_configured, SupabaseGateway, SupabaseError
except ModuleNotFoundError:
    from supabase_service import is_supabase_configured, SupabaseGateway, SupabaseError


_lock = Lock()
_snapshot = {}
_refresh_at = 0.0


def supplier_prices():
    global _snapshot, _refresh_at
    if not is_supabase_configured():
        return {}
    with _lock:
        if monotonic() >= _refresh_at:
            try:
                result = SupabaseGateway()._request("POST", "/rest/v1/rpc/get_supplier_prices", body={}, timeout=2)
                if isinstance(result, dict) and all(isinstance(result.get(key), dict)
                                                   for key in ("video", "ppt", "ai_chat", "canvas", "tavern")):
                    _snapshot = result
            except SupabaseError:
                # Don't block the editor during an outage or a rolling release.
                pass
            _refresh_at = monotonic() + 60
        return _snapshot
