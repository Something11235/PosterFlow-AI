import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");

async function simulate(path, first, { method = "GET", headers, online = true, second = 200, cancel = false } = {}) {
  const location = new URL("https://example.org");
  const events = {};
  const calls = [];
  const controller = new AbortController();
  vm.runInNewContext(source, {
    self: { location, navigator: { onLine: online }, addEventListener(name, fn) { events[name] = fn; } },
    caches: { keys: async () => [], match: async () => undefined },
    URL, AbortController, Response, clearTimeout,
    setTimeout: (fn, ms) => setTimeout(fn, ms === 250 ? 0 : 30),
    async fetch(request, options) {
      calls.push(request.url);
      const value = calls.length === 1 ? first : second;
      if (cancel) controller.abort();
      if (value === "timeout") return new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason));
      });
      if (value === "reset") throw new TypeError("Connection reset");
      return value instanceof Response ? value : new Response(null, { status: value });
    },
  });
  let result;
  const url = new URL(path, location).href;
  const request = { method, url, mode: "navigate", headers: new Headers(headers), signal: controller.signal };
  events.fetch({ request, respondWith(promise) { result = promise; } });
  const response = await result;
  assert.ok(calls.every(call => call === url));
  return [calls.length, response?.status];
}

test("public navigation and hashed scripts/styles recover once on transient errors", async () => {
  for (const path of ["/", "/?area=image", "/assets/main-Ab_34567.js", "/assets/main-12345678.css"]) {
    for (const error of [502, 503, 504, "reset", "timeout"]) {
      assert.deepEqual(await simulate(path, error), [2, 200]);
    }
  }
  assert.deepEqual(await simulate("/", "timeout", { second: "timeout" }), [2, 503]);
  assert.deepEqual(await simulate("/", 502, { second: 504 }), [2, 504]);
});

test("do not replay authenticated flows, downloads, rate limits, user cancellation or offline requests", async () => {
  for (const path of ["/api/auth", "/api/health", "https://example.net/", "/assets/main-12345678.js?token=test"]) {
    assert.deepEqual(await simulate(path, 502), [0, undefined]);
  }
  assert.deepEqual(await simulate("/", 502, { method: "POST" }), [0, undefined]);
  for (const path of ["/?code=123", "/?area=image&token=1", "/assets/example.mp4", "/assets/script.js"]) {
    assert.deepEqual(await simulate(path, 502), [1, 502]);
  }
  assert.deepEqual(await simulate("/assets/main-12345678.js", 503, { headers: { Range: "bytes=0-4" } }), [1, 503]);
  for (const status of [200, 403, 404, 429]) assert.deepEqual(await simulate("/", status), [1, status]);
  assert.deepEqual(await simulate("/", new Response(null, { status: 503, headers: { "Retry-After": "60" } })), [1, 503]);
  assert.deepEqual(await simulate("/", "reset", { online: false }), [1, 503]);
  assert.deepEqual(await simulate("/", "reset", { cancel: true }), [1, 503]);
});
