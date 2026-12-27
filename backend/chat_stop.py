"""Interrupt one opted-in provider connection, including while it waits for headers."""
import threading


POLL_SECONDS = 5
_active = {}
_lock = threading.Lock()


def _key(ids):
    return ids["p_user_id"], ids["p_request_id"]


def signal(ids):
    # Only called once the database has accepted a stop for this account.
    with _lock:
        monitor = _active.get(_key(ids))
    if monitor:
        monitor.cancel()


class Monitor:
    """One owner per request. Neither the poller nor the stop POST may settle it."""

    def __init__(self, ids, check):
        self.key = _key(ids)
        self.check = check
        self.requested = False
        self._done = threading.Event()
        self._lock = threading.Lock()
        self._shutdown = None
        self._thread = threading.Thread(target=self._poll, name="chat-stop", daemon=True)

    def _poll(self):
        while not self._done.wait(POLL_SECONDS):
            if self.check():
                self.cancel()
                return

    def cancel(self):
        with self._lock:
            if self._done.is_set():
                return
            self.requested = True
            self._done.set()
            if self._shutdown:
                self._shutdown()

    def bind(self, shutdown):
        # Synchronize socket detachment with cancellation. A stop during DNS/TLS
        # must also prevent sending a paid request once connect() returns.
        with self._lock:
            self._shutdown = shutdown
            if shutdown and self.requested:
                shutdown()

    def __enter__(self):
        with _lock:
            _active[self.key] = self
        try:
            self._thread.start()
        except RuntimeError:
            # Thread pool exhausted: retain the local interrupt, still settle.
            self._thread = None
        return self

    def __exit__(self, *_):
        with self._lock:
            self._done.set()
            self._shutdown = None
        with _lock:
            _active.pop(self.key, None)
        if self._thread:
            # An in-flight, timeout-bounded database read must not hold up settlement.
            self._thread.join(timeout=0.05)
