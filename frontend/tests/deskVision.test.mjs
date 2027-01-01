import assert from "node:assert/strict";
import { test } from "node:test";
import { attachDeskVision } from "../src/lib/deskVision.js";
import { ASTRA, DEEPSEEK_FLASH, SOL } from "../src/lib/textModels.js";

const account = { owner: "user", authHeaders: { Authorization: "Bearer TEST_ONLY" } };
const image = "data:image/jpeg;base64,/9j/AA==";
const valid = { model: ASTRA, prompt: "指出计算器上的加号", image };
const success = { status: "succeeded", billing: { charged_credits: "0.0031" }, reply: '{"op":"point","id":1}' };
const tick = () => new Promise(resolve => setImmediate(resolve));
function setup(options = {}) {
  let seq = 0, ticket, request, refreshes = 0;
  const calls = [], stops = [], replies = [], claimed = [], page = new EventTarget();
  Object.assign(page, {
    top: page, location: { origin: "https://www.posterflow-ai.xyz" }, __PF_LAUNCHER__: 1,
    __PF_DESK_VISION__: 1, crypto: { randomUUID: () => "ticket-" + ++seq },
    __TAURI_INTERNALS__: { async invoke(cmd, args) {
      if (cmd === "assist_claim") {
        if (options.deny || claimed.includes(args.nonce)) throw new Error();
        claimed.push(args.nonce);
        return request;
      }
      assert.equal(cmd, "assist_reply");
      replies.push(args.result);
      if (args.result.ticket) ticket = args.result.ticket;
    } },
    ...options.page,
  });
  const detach = attachDeskVision({
    ...account, refreshAccount: () => { refreshes++; }, ...options.auth,
  }, page, {
    config: async () => [{ id: ASTRA }, { id: DEEPSEEK_FLASH }, { id: SOL, paused: true }, { id: "unknown" }],
    chat: async () => ({ async chatRequest(...args) {
      calls.push(args);
      return options.answer ? options.answer(...args) : success;
    } }),
    stop: async (...args) => stops.push(args),
  });
  function event(op, nonce = (++seq).toString(16).padStart(32, "0")) {
    page.dispatchEvent(Object.assign(new Event("posterflow:desk-vision"), { detail: { op, nonce, ...valid } }));
    return nonce;
  }
  async function run(op, params, nonce) {
    request = { op, ticket, ...params };
    event(op, nonce);
    await tick();
    return replies.at(-1);
  }
  return { event, run, detach, calls, stops, replies, claimed, refreshes: () => refreshes };
}

test("no listeners outside the official flagged top-level launcher account page", async () => {
  for (const page of [{ top: {} }, { location: { origin: "https://pfpreview.localhost" } },
    { __PF_DESK_VISION__: 0 }, { __PF_LAUNCHER__: 0 }, { __TAURI_INTERNALS__: {} }]) {
    const h = setup({ page });
    await h.run("models");
    assert.equal(h.detach, undefined);
    assert.equal(h.claimed.length, 0);
  }
});

test("a DOM event cannot supply an image or bypass a native one-shot claim", async () => {
  const h = setup({ deny: true });
  h.event("models", "bad");
  await h.run("analyze", valid);
  assert.deepEqual([h.claimed, h.replies, h.calls], [[], [], []]);
  const guest = setup({ auth: { owner: "guest" } });
  assert.match((await guest.run("models")).error, /登录/);
  assert.equal(guest.calls.length, 0);
});

test("model lookup is free and filters to enabled platform image readers, each analyzed frame needs a new native claim", async () => {
  const h = setup();
  const m = await h.run("models");
  assert.deepEqual(m.models.map(a => a.id), [ASTRA]);
  assert.equal(h.calls.length, 0);
  for (const fields of [{ model: SOL }, { ticket: "stale" }, { image: "file:///x" }, { image: image.repeat(34000) }, { prompt: "" }]) {
    assert.match((await h.run("analyze", { ...valid, ...fields })).error, /失效/);
  }
  assert.equal(h.calls.length, 0);
  const nonce = "a".repeat(32);
  assert.deepEqual(await h.run("analyze", { ...valid, auto_continue: true, apiKey: "do-not-use" }, nonce),
    { reply: success.reply, charge: .0031 });
  await h.run("analyze", valid, nonce);
  assert.equal(h.calls.length, 1);
  const [headers, , body, , custom] = h.calls[0];
  assert.deepEqual(headers, account.authHeaders);
  assert.equal(custom, null);
  assert.deepEqual(body, {
    model: ASTRA, images: [image], messages: [{ role: "user", content: valid.prompt }], auto_continue: false,
  });
  assert.equal(h.refreshes(), 1);
  assert.equal(JSON.stringify(h.replies).includes("TEST_ONLY"), false);
  h.detach();
  assert.equal(await h.run("models"), h.replies.at(-1));
  assert.equal(h.replies.length, 7);
});

test("stop and sign-out interrupt one request, ignore late replies and never submit a retry", async () => {
  for (const mode of ["stop", "sign-out"]) {
    let finish;
    const h = setup({ answer: () => new Promise(resolve => { finish = resolve; }) });
    await h.run("models");
    const nonce = "b".repeat(32);
    await h.run("analyze", valid, nonce);
    h.event("analyze", nonce);
    h.event("stop", "c".repeat(32));
    assert.equal(h.stops.length, 0);
    if (mode === "stop") h.event("stop", nonce);
    else h.detach();
    assert.equal(h.calls.length, 1);
    assert.equal(h.calls[0].at(-1).aborted, true);
    assert.deepEqual(h.stops[0], [account.authHeaders, h.calls[0][1]]);
    finish(success);
    await tick();
    assert.equal(h.replies.length, 1);
  }
});

test("partial answers, billing errors and transport errors cannot become proposals", async () => {
  for (const answer of [() => ({ ...success, stopped: true }), () => ({ ...success, status: "processing" }),
    () => ({ ...success, balance_exhausted: true }), () => { throw new Error("personal data"); }]) {
    const h = setup({ answer });
    await h.run("models");
    const result = await h.run("analyze", valid);
    assert.deepEqual(Object.keys(result), ["error"]);
    assert.doesNotMatch(result.error, /personal/);
    assert.equal(h.calls.length, 1);
    assert.equal(h.refreshes(), 1);
  }
});
