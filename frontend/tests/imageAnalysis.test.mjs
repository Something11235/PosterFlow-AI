import { test } from "node:test";
import assert from "node:assert/strict";
import { analysisDimensions, clearAnalysisTask, readAnalysisTask, rememberAnalysisTask } from "../src/lib/imageAnalysis.js";
import { fetchCanvasText } from "../src/lib/creationCanvasText.js";

test("reverse prompt bounds image dimensions without upscaling or losing narrow edges", () => {
  assert.deepEqual(analysisDimensions(4032, 3024), [1536, 1152]);
  assert.deepEqual(analysisDimensions(1, 6000), [1, 1536]);
  assert.deepEqual(analysisDimensions(400, 500), [400, 500]);
  for (const width of [0, NaN, Infinity, -2, 1.3]) assert.throws(() => analysisDimensions(width, 1));
});

test("tab recovery stores only the request ID and never clears another user's or a newer task", t => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const items = new Map();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  } });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, "sessionStorage", saved);
    else delete globalThis.sessionStorage;
  });
  const id = crypto.randomUUID();
  rememberAnalysisTask("first", { id, input: { image: "private" } });
  assert.deepEqual([...items.values()], [id]);
  assert.equal(readAnalysisTask("second"), null);
  assert.deepEqual(readAnalysisTask("first"), { id });
  const next = crypto.randomUUID();
  rememberAnalysisTask("first", { id: next });
  clearAnalysisTask("first", id);
  clearAnalysisTask("second", next);
  assert.deepEqual(readAnalysisTask("first"), { id: next });
  clearAnalysisTask("first", next);
  assert.equal(readAnalysisTask("first"), null);
});

test("reverse prompt sends only the selected image once and retrieves an interrupted reply by ID", async t => {
  const id = crypto.randomUUID();
  const image = "data:image/jpeg;base64,AAAA";
  const input = { action: "image-analysis", mode: "style", image, text: "private draft", target_model: "other" };
  const request = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "POST") {
      assert.equal(url, "/api/canvas-ai/image-analysis");
      assert.deepEqual(JSON.parse(options.body), { request_id: id, mode: "reverse", image });
      return Response.json({ request_id: id, status: "processing" });
    }
    assert.equal(options.method, "GET");
    assert.equal(url, "/api/canvas-ai/requests/" + id);
    assert.equal(options.body, undefined);
    return Response.json({ request_id: id, status: "succeeded", prompt: "结果" });
  });
  assert.equal((await fetchCanvasText({}, { id, input }, true)).status, "processing");
  assert.equal((await fetchCanvasText({}, { id })).prompt, "结果");
  assert.equal(request.mock.callCount(), 2);
});
