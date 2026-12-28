// The chat connection can be behind another worker. Aborting the local
// reader alone would leave that worker draining the request for recovery.
export async function stopChatRequest(headers, rid, delays = [0, 400, 1200, 2400]) {
  const auth = new Headers({"Content-Type":"application/json"});
  const token = new Headers(headers).get("Authorization");
  if (token) auth.set("Authorization", token);
  for (const delay of delays) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    try {
      const result = await fetch("/api/chat/requests/" + encodeURIComponent(rid) + "/stop", {
        method:"POST", headers:auth, body:"{}", redirect:"error", cache:"no-store",
        credentials:"include", keepalive:true, signal:AbortSignal.timeout(5000),
      });
      // A very early stop can get to the ledger before the original POST.
      if (result.status === 404 || result.status >= 500) continue;
      if (!result.ok) break;
      const data = await result.json();
      return data.stop_requested || ["succeeded","failed"].includes(data.status) ? data : null;
    } catch { /* A stop is idempotent, never retry the generation. */ }
  }
  return null;
}

export function moveToFront(queue, id) {
  const chosen = queue.find(item => item.id === id);
  if (!chosen) return queue;
  return [chosen, ...queue.filter(item => item !== chosen)];
}

// Keep a waiting draft in memory only. No credentials, operational request
// ID or duplicate copy of the transcript goes into the queue.
export function waitingDraft(request, effort, custom, generation) {
  return {id:crypto.randomUUID(), request, effort, custom, generation};
}

export function shouldSendMessage(event) {
  return event.key==="Enter"&&!event.shiftKey&&!event.repeat&&!event.isComposing&&event.keyCode!==229;
}
