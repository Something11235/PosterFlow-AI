import test from "node:test";
import assert from "node:assert/strict";
import { generationFetch, queueSnapshot, watchQueue } from "../src/lib/generationQueue.js";

const url = "/api/seed-audio/generations";
const init = { method:"POST", body:"private", headers:{"X-Other":"private"} };
const queued = () => Response.json({code:"GENERATION_QUEUED", generation_submitted:false,
  ticket:"ticket", lane:"tts", ahead:2, request_id:"rid"}, {status:429});

test("queue polls only the ticket, claims once, and keeps the original body", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (path, opts) => {
    calls.push(path);
    if (calls.length === 1) return queued();
    if (path.endsWith("/poll")) {
      assert.deepEqual(JSON.parse(opts.body), {lane:"tts", ticket:"ticket"});
      assert.equal(opts.headers.has("X-Other"), false);
      return Response.json({state:"ready"});
    }
    assert.equal(opts.headers.get("X-Generation-Ticket"), "ticket");
    assert.equal(opts.headers.get("X-Request-Id"), "rid");
    assert.equal(opts.body, init.body);
    return Response.json({ok:true});
  });
  assert.equal((await generationFetch(url, init)).status, 200);
  assert.deepEqual(calls,[url, "/api/generation-queue/poll", url]);
  assert.deepEqual(queueSnapshot(), []);
});

test("cancel stops before submitting any billable operation", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async path => { calls.push(path); return queued(); });
  const unsubscribe = watchQueue(() => queueSnapshot()[0]?.cancel());
  t.after(unsubscribe);
  const reply = await (await generationFetch(url,init)).json();
  assert.equal(reply.code, "QUEUE_CANCELLED");
  assert.equal(reply.generation_submitted, false);
  assert.deepEqual(calls,[url, "/api/generation-queue/cancel"]);
});

test("never resubmit ordinary rate limits or network failures", async t => {
  const fetcher = t.mock.method(globalThis, "fetch", async () => Response.json({}, {status:429}));
  assert.equal((await generationFetch(url, init)).status,429);
  fetcher.mock.mockImplementation(async () => { throw new Error("offline"); });
  await assert.rejects(generationFetch(url,init), /offline/);
  assert.equal(fetcher.mock.callCount(), 2);
});
