import { test } from "node:test";
import assert from "node:assert/strict";
import { dominantColors, imageGeometry, reversePreview, reverseTarget, analysisDimensions, clearAnalysisTask, readAnalysisTask, rememberAnalysisTask } from "../src/lib/imageAnalysis.js";
import { canvasTextPayload, fetchCanvasText } from "../src/lib/creationCanvasText.js";

test("reverse prompt bounds image dimensions without upscaling or losing narrow edges", () => {
  assert.deepEqual(analysisDimensions(4032, 3024), [1536, 1152]);
  assert.deepEqual(analysisDimensions(1, 6000), [1, 1536]);
  assert.deepEqual(analysisDimensions(400, 500), [400, 500]);
  for (const width of [0, NaN, Infinity, -2, 1.3]) assert.throws(() => analysisDimensions(width, 1));
});

test("ratio comes from original pixels, restricted choices come from the active model", () => {
  const ratios = ["portrait_9_16", "landscape_16_9", "square_1_1"];
  assert.deepEqual(imageGeometry(3840, 2160, ratios), { ratio: "16:9", nearest: "landscape_16_9", exact: true });
  assert.deepEqual(imageGeometry(1080, 1921, ratios), { ratio: "1080:1921", nearest: "portrait_9_16", exact: false });
  assert.equal(imageGeometry(42, 7, []).nearest, "");
});

test("extract dominant colors locally and exclude transparent pixels", () => {
  assert.deepEqual(dominantColors([0,0,0,0]), []);
  assert.deepEqual(dominantColors([255,0,0,255, 0,255,0,255, 253,0,0,255, 0,0,0,0]),
    [{hex:"#FE0000", percent:67}, {hex:"#00FF00", percent:33}]);
});

test("only explicit reverse settings go to the vision endpoint", () => {
  assert.equal(reverseTarget("midjourney-v9"), "mj");
  assert.equal(reverseTarget("midjourney-niji-8"), "mj");
  assert.equal(reverseTarget("gemini-nano-banana-3"), "natural");
  assert.equal(reverseTarget("seedream-5-5"), "seedream");
  assert.equal(reverseTarget("private-model-id"), "general");
  const options = {focus:"layout", language:"en", target:"general", width:18, height:9, note:"留白"};
  const request = canvasTextPayload({action:"image-analysis", image:"pixels", text:"private draft",
    reverseOptions:{...options, fileName:"private", prompt:"private", model:"private"}}, "id");
  assert.deepEqual(request, {request_id:"id", mode:"reverse", image:"pixels", options});
});

test("reverse preview follows the selected settings without interpreting content as template markup", () => {
  const options = { focus:"remix", target:"mj", language:"en", note:"夜景，保留 $target 和 <Logo>" };
  assert.match(reversePreview(options).system, /选图后显示/);
  const { system, user } = reversePreview({...options, width:2400, height:1350});
  assert.match(system, /原图宽高比为 16:9/);
  assert.match(system, /任务：创意改写/);
  assert.match(system, /逗号分隔.*使用英文/);
  assert.doesNotMatch(system, /\$|<Logo>/);
  assert.equal(user, "请根据图片生成最终绘画提示词。\n补充要求：" + options.note);
  const style = reversePreview({...options, focus:"style", language:"zh", target:"general", note:""});
  assert.match(style.system, /任务：风格提取/);
  assert.match(style.system, /使用简体中文/);
  assert.doesNotMatch(style.user, /补充要求/);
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
