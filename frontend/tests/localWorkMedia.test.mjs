import assert from "node:assert/strict";
import test from "node:test";
import { isHistoricalMediaQuery, readWorkMedia, workDate, workParameters } from "../src/lib/localWorkMedia.js";
import { createImageTaskStore } from "../src/lib/imageTasks.js";

test("download uses the next original after a restricted CDN response and sends no site credentials", async t => {
  const calls = [];
  const bytes = Uint8Array.from([0, 0, 0, 24, ...Buffer.from("ftypisom"), 0, 0, 0, 0]);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push([url, init]);
    return calls.length === 1
      ? new Response("<html>download expired</html>", {headers:{"Content-Type":"text/html"}})
      : new Response(bytes, {headers:{"Content-Type":"application/octet-stream"}});
  });
  const original = await readWorkMedia("video", [
    "https://user:secret@private.invalid/video", "https://first.invalid/original", "https://second.invalid/original",
  ]);
  assert.deepEqual(calls.map(([url]) => url), ["https://first.invalid/original", "https://second.invalid/original"]);
  for (const [, init] of calls) {
    assert.equal(init.credentials, "omit"); assert.equal(init.referrerPolicy, "no-referrer");
    assert.equal(init.headers, undefined); assert.equal(init.method || "GET", "GET");
  }
  assert.equal(original.type, "video/mp4");
  assert.deepEqual(new Uint8Array(await original.arrayBuffer()), bytes);
});

test("blocks HTML mislabeled as audio and gives a retryable, URL-free CORS failure", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => Promise.resolve(new Response("<html>error", {headers:{"Content-Type":"audio/mpeg"}})));
  await assert.rejects(readWorkMedia("audio", ["https://example.invalid/original"]), {code:"LOCAL_MEDIA_INVALID"});
  fetch.mock.mockImplementation(() => Promise.reject(new TypeError("private-signed-url")));
  await assert.rejects(readWorkMedia("audio", ["https://example.invalid/private"]), error => error.code === "LOCAL_MEDIA_FETCH_FAILED" && !error.message.includes("private"));
});

test("actual image controls survive a reload and task recovery while private data stays outside the snapshot", () => {
  let saved;
  const storage = {getItem: () => saved, setItem: (_, data) => {saved = data;}};
  const parameters = {resolution:"2K", size:"3:2", seed:0, return_last_frame:false, api_key:"secret", link_url:"https://private.invalid/"};
  const first = createImageTaskStore(3, "test-owner", {storage});
  first.start("test-request", {prompt:"A poster", model:"demo", parameters});
  const restored = createImageTaskStore(3, "test-owner", {storage});
  const task = restored.getSnapshot()[0];
  restored.importJobs([{id:task.id, createdAt:task.createdAt, status:"completed", images:[{filename:"original.png"}]}]);
  assert.deepEqual(restored.getSnapshot()[0].parameters, {size:"3:2",resolution:"2K"});
  assert.equal(restored.getSnapshot()[0].prompt, "A poster");
  assert.deepEqual(workParameters(parameters), {resolution:"2K",size:"3:2",seed:0,return_last_frame:false});
  assert.doesNotMatch(saved, /secret|private\.invalid/);
  assert.equal(workDate(1700000000000), "2023-11-14T22:13:20.000Z");
});

test("opening a completed music/video job is historical but a pending job delivering its original is current", () => {
  for (const state of [undefined, {}, {status:"completed"}, {status:"failed"}]) assert.equal(isHistoricalMediaQuery(state), true);
  for (const status of ["submitted","pending","processing","submission_unknown"]) assert.equal(isHistoricalMediaQuery({status}), false);
});
