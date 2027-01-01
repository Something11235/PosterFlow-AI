import { combineSignals } from "./abortSignals.js";
// Only an explicit pre-submission ticket may resume a POST. A timeout, lost
// response or ordinary rate limit never causes an automatic generation retry.
const watchers = new Set();
let waiting = [];
export const queueSnapshot = () => waiting;
export function watchQueue(fn) {
  watchers.add(fn);
  return () => watchers.delete(fn);
}

function update(ticket, item) {
  const index = waiting.findIndex(row => row.ticket === ticket);
  waiting = waiting.slice();
  if (item) waiting[index < 0 ? waiting.length : index] = { ...item, ticket };
  else if (index >= 0) waiting.splice(index, 1);
  for (const notify of watchers) notify();
}

function pause(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    if (signal.aborted) done();
    else signal.addEventListener("abort", done, { once: true });
  });
}

function stopped(message, code = "QUEUE_EXPIRED") {
  return new Response(JSON.stringify({code, message, error:message, submission_unknown:false,
    generation_submitted:false, submission:"not_submitted", submission_phase:"validation"}),
    {status:409, headers:{"Content-Type":"application/json"}});
}

async function waitForSlot({ticket, lane, ahead}, init) {
  const cancel = new AbortController();
  const signal = combineSignals(init.signal, cancel.signal);
  const headers = new Headers({"Content-Type":"application/json"});
  const auth = new Headers(init.headers).get("Authorization");
  if (auth) headers.set("Authorization", auth);
  const check = action => fetch("/api/generation-queue/" + action, {
    method:"POST", credentials:init.credentials || "same-origin", cache:"no-store", redirect:"error",
    headers, body:JSON.stringify({ticket, lane}),
    signal:action === "poll" ? combineSignals(signal, AbortSignal.timeout(12000)) : AbortSignal.timeout(5000),
    keepalive:action === "cancel",
  });
  let admitted = false;
  const until = Date.now() + 15 * 60 * 1000;
  try {
    let misses = 0;
    while (!signal.aborted && Date.now() < until) {
      update(ticket, {lane, ahead, reconnecting:misses > 0, cancel:() => cancel.abort()});
      await pause(Math.min(10000, 2200 + ahead * 550 + misses * 1500) + Math.random() * 500, signal);
      if (signal.aborted || Date.now() >= until) break;
      try {
        const response = await check("poll");
        if (response.status === 401 || response.status === 403) return stopped("请重新登录，本次排队尚未提交。");
        if (!response.ok) throw new Error();
        const state = await response.json();
        if (signal.aborted) break;
        if (state.state === "ready") {
          admitted = true;
          return null;
        }
        if (state.state !== "waiting") break;
        ahead = state.ahead;
        misses = 0;
      } catch {
        if (++misses >= 3) break;
      }
    }
    return signal.aborted ? stopped("已取消排队，未扣积分。","QUEUE_CANCELLED")
      : stopped("排队已结束，任务未提交，未扣积分。请稍后重试。");
  } finally {
    update(ticket);
    if (!admitted) void check("cancel").catch(() => {});
  }
}

export async function generationFetch(url, init, timeoutMs) {
  // Each network request gets its own timeout. Waiting consumes no model time.
  const send = options => {
    if (!timeoutMs) return fetch(url, options);
    const deadline = AbortSignal.timeout(timeoutMs);
    return fetch(url, {...options, signal:combineSignals(options.signal, deadline)});
  };
  let response = await send(init);
  while (init.method === "POST" && response.status === 429) {
    const note = await response.clone().json().catch(() => null);
    if (note?.code !== "GENERATION_QUEUED" || note.generation_submitted !== false ||
        !note.ticket || !Number.isInteger(note.ahead) || note.ahead < 0) break;
    const stop = await waitForSlot(note, init);
    if (stop) return stop;
    const headers = new Headers(init.headers);
    headers.set("X-Generation-Ticket", note.ticket);
    if (note.request_id && !headers.has("X-Request-Id")) headers.set("X-Request-Id", note.request_id);
    response = await send({...init, headers});
  }
  return response;
}
