export function taskPollDelay(attempt, base = 4000) {
  if (base === 0) return 0;
  if (attempt < 2) return base;
  return Math.max(base, attempt < 4 ? 8000 : 15000);
}

export function waitForTaskPoll(delay, deadline, signal) {
  const page = globalThis.document;
  const due = Date.now() + delay;
  return new Promise(resolve => {
    let timer;
    const finish = ready => {
      clearTimeout(timer);
      page?.removeEventListener?.("visibilitychange", check);
      globalThis.window?.removeEventListener?.("online", check);
      signal?.removeEventListener("abort", check);
      resolve(ready);
    };
    function check() {
      clearTimeout(timer);
      const now = Date.now();
      if (signal?.aborted || now >= deadline) return finish(false);
      const canQuery = page?.visibilityState !== "hidden" && globalThis.navigator?.onLine !== false;
      if (canQuery && now >= due) return finish(true);
      timer = setTimeout(check, Math.min(deadline, canQuery ? due : deadline) - now);
    }
    page?.addEventListener?.("visibilitychange", check);
    globalThis.window?.addEventListener?.("online", check);
    signal?.addEventListener("abort", check, {once: true});
    // Preserve asynchronous yielding even when a caller supplies zero delay.
    timer = setTimeout(check, Math.min(delay, Math.max(0, deadline - Date.now())));
  });
}

export function startVisibleTaskPolling(query) {
  let timer, attempt = 0, due = Date.now() + 1500, stopped = false, running = false;
  function arm() {
    clearTimeout(timer);
    if (!stopped && !running && document.visibilityState === "visible" && navigator.onLine !== false) {
      timer = setTimeout(tick, Math.max(0, due - Date.now()));
    }
  }
  async function tick() {
    if (stopped || document.visibilityState !== "visible" || navigator.onLine === false) return;
    running = true;
    try {
      if (await query()) attempt++;
    } catch {
      attempt++;
    } finally {
      running = false;
      due = Date.now() + taskPollDelay(Math.max(0, attempt - 1), 5000);
      arm();
    }
  }
  document.addEventListener("visibilitychange", arm);
  window.addEventListener("online", arm);
  window.addEventListener("offline", arm);
  arm();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", arm);
    window.removeEventListener("online", arm);
    window.removeEventListener("offline", arm);
  };
}
