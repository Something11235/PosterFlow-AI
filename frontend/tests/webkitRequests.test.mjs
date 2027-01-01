import test from "node:test";
import assert from "node:assert/strict";
import {getEventListeners} from "node:events";
import {generationFetch, queueSnapshot, watchQueue} from "../src/lib/generationQueue.js";

const url = "/api/chat/messages";
const options = signal => ({method: "POST", body: "hello", signal});
function without(t, object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  Object.defineProperty(object, key, {configurable: true, value: undefined});
  t.after(() => descriptor ? Object.defineProperty(object, key, descriptor) : delete object[key]);
}

test("older WebKit sends once and forwards stop after response headers", async t => {
  without(t, AbortSignal, "any");
  const stop = new AbortController();
  let active;
  const fetcher = t.mock.method(globalThis, "fetch", async (_, {signal}) => {
    active = signal;
    signal.throwIfAborted();
    return new Response("ok");
  });
  const response = await generationFetch(url, options(stop.signal), 10000);
  assert.equal(response.ok, true);
  assert.equal(active.aborted, false);
  stop.abort(new DOMException("stop", "AbortError"));
  assert.equal(active.reason, stop.signal.reason);
  assert.equal(fetcher.mock.callCount(), 1);
  assert.equal(getEventListeners(stop.signal, "abort").length, 0);
});

test("deadline, pre-cancel and network errors never reissue a POST without a queue ticket", async t => {
  without(t, AbortSignal, "any");
  const timeout = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => timeout.signal);
  const fetcher = t.mock.method(globalThis, "fetch", async (_, {signal}) => {
    signal.throwIfAborted();
    timeout.abort(new DOMException("expired", "TimeoutError"));
    signal.throwIfAborted();
    throw new Error("missing deadline");
  });
  const first = new AbortController();
  first.abort();
  await assert.rejects(generationFetch(url, options(first.signal), 90), {name: "AbortError"});
  const second = new AbortController();
  await assert.rejects(generationFetch(url, options(second.signal), 90), {name: "TimeoutError"});
  assert.equal(second.signal.aborted, false);
  assert.equal(getEventListeners(second.signal, "abort").length, 0);
  assert.equal(fetcher.mock.callCount(), 2);
});

test("WebKit without Response.json releases a cancelled ticket without resubmission", async t => {
  without(t, Response, "json");
  without(t, AbortSignal, "any");
  const paths = [];
  t.mock.method(globalThis, "fetch", async path => {
    paths.push(path);
    return new Response(JSON.stringify({code: "GENERATION_QUEUED", generation_submitted: false,
      ticket: "t", lane: "chat", ahead: 0}), {status: 429});
  });
  const stop = new AbortController();
  t.after(watchQueue(() => queueSnapshot()[0]?.cancel()));
  const response = await generationFetch(url, options(stop.signal));
  assert.equal(response.status, 409);
  assert.match(response.headers.get("content-type"), /application\/json/);
  const result = await response.json();
  assert.equal(result.code, "QUEUE_CANCELLED");
  assert.equal(result.generation_submitted, false);
  assert.equal(result.submission_unknown, false);
  assert.deepEqual(paths, [url, "/api/generation-queue/cancel"]);
  assert.deepEqual(queueSnapshot(), []);
  assert.equal(getEventListeners(stop.signal, "abort").length, 0);
});
