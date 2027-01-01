// Keep cancellation alive while fetch reads the body, including after headers.
// Older WebKit supports AbortSignal.timeout but has no AbortSignal.any.
export function combineSignals(signal, other) {
  if (!signal || signal === other) return other;
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, other]);
  if (signal.aborted) return signal;
  if (other.aborted) return other;

  const controller = new AbortController();
  function abort(event) {
    signal.removeEventListener("abort", abort);
    other.removeEventListener("abort", abort);
    controller.abort(event.target.reason);
  }
  signal.addEventListener("abort", abort, {once: true});
  other.addEventListener("abort", abort, {once: true});
  return controller.signal;
}
