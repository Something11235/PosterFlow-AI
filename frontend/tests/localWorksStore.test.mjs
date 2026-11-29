import assert from "node:assert/strict";
import test from "node:test";
import { detectLocalWorkMime, importLocalWorks, listLocalWorks, putLocalWork, setAutoSave } from "../src/lib/localWorksStore.js";

const png = new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)], { type: "image/png" });
const metadata = { id: "result:1", kind: "image", type: "image/png", size: png.size,
  createdAt: "2026-11-29T08:00:00+08:00", filename: "output.png" };

test("matches declared MIME and distinguishes ADTS from MPEG on unlabeled downloads", async () => {
  const mp3 = Uint8Array.of(255, 251, 144, 100);
  const adts = Uint8Array.of(255, 241, 80, 128, 0, 31, 252);
  assert.equal(detectLocalWorkMime("audio", adts, "application/octet-stream"), "audio/aac");
  assert.equal(detectLocalWorkMime("audio", mp3.buffer), "audio/mpeg");
  assert.equal(detectLocalWorkMime("audio", adts, "audio/mpeg"), "");
  assert.equal(detectLocalWorkMime("audio", mp3, "audio/mp3"), "audio/mpeg");
  assert.equal(detectLocalWorkMime("image", await png.arrayBuffer(), "text/html"), "");
  assert.equal(detectLocalWorkMime("image", new TextEncoder().encode("<svg/>")), "");
  assert.equal(detectLocalWorkMime("video", await png.arrayBuffer()), "");
});

test("rejects mislabeled media, active content and invalid metadata before writing", async () => {
  const text = new Blob(["<html>oops</html>"], { type: "application/octet-stream" });
  await assert.rejects(putLocalWork("a", { ...metadata, size: text.size }, text), /文件内容/);
  await assert.rejects(putLocalWork("a", { ...metadata, type: "image/svg+xml" }, png), /媒体类型/);
  await assert.rejects(putLocalWork("a", { ...metadata, kind: "audio" }, png), /媒体类型/);
  await assert.rejects(putLocalWork("a", { ...metadata, size: png.size + 1 }, png), /文件大小/);
  await assert.rejects(putLocalWork("a", { ...metadata, createdAt: "yesterday" }, png), /创建时间/);
  const cycle = {};
  cycle.cycle = cycle;
  await assert.rejects(putLocalWork("a", { ...metadata, parameters: cycle }, png), /JSON/);
  await assert.rejects(putLocalWork("a", { ...metadata, parameters: [] }, png), /生成参数/);
  await assert.rejects(importLocalWorks("a", [{ metadata, blob: png }, { metadata: {}, blob: null }]), /媒体文件/);
});

test("storage refusal and bad owner never create a guest fallback", async t => {
  let opened = 0;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: {
    open() { opened++; throw new DOMException("Blocked", "SecurityError"); },
  } });
  t.after(() => { if (saved) Object.defineProperty(globalThis, "indexedDB", saved); else delete globalThis.indexedDB; });
  await assert.rejects(listLocalWorks(" "), /账户/);
  await assert.rejects(setAutoSave("owner", "false"), /设置/);
  assert.equal(opened, 0);
  await assert.rejects(listLocalWorks("owner"), error => error.cause?.name === "SecurityError");
  await assert.rejects(listLocalWorks("owner"), /请确认已允许浏览器保存网站数据/);
  assert.equal(opened, 2);
});
