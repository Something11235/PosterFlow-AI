import test from "node:test";
import assert from "node:assert/strict";
import { BlobReader, BlobWriter, ZipReader } from "@zip.js/zip.js/lib/zip-core-native.js";
import { downloadWorks } from "../src/lib/worksDownload.js";

const png = label => new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), label], { type: "image/png" });
const original = png("local");
const local = { id: "1", filename: "Sun.png", type: original.type, size: original.size, kind: "image", createdAt: "2026-12-01T12:00:00Z" };
const temp = { id: "2", temporary: true };
const active = () => true;

function browser(t) {
  const state = { key: "library", blob: original, saved: [] };
  // Only read-only settings and file lookups used by localWorksStore.
  const db = { close() {}, transaction() {
    const tx = { objectStore: name => ({ get([owner, id]) {
      const request = { result: name === "settings" ? { key: state.key } : owner === "a" && id === local.id ? state.blob : null };
      queueMicrotask(() => { request.onsuccess(); tx.oncomplete(); });
      return request;
    } }) };
    return tx;
  } };
  const saved = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } } });
  globalThis.window = { showSaveFilePicker: async ({ suggestedName }) => {
    state.name = suggestedName;
    return { createWritable: async () => ({ write: blob => state.saved.push(blob), close() {} }) };
  } };
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, "indexedDB", saved);
    else delete globalThis.indexedDB;
    delete globalThis.window;
  });
  return state;
}

test("single downloads keep the original bytes and stay scoped to the requested account", async t => {
  const state = browser(t);
  assert.equal(await downloadWorks("a", [local], active, state.key), "saved");
  assert.equal(state.name, local.filename);
  assert.equal(state.saved[0], original);
  await assert.rejects(downloadWorks("b", [local], active, state.key), /原件缺失/);
  assert.equal(state.saved.length, 1);
});

test("a mixed ZIP includes only the selected original files and preserves colliding names", async t => {
  const state = browser(t);
  const fetchFile = async work => ({ filename: "../sun.PNG", blob: png(work.id) });
  assert.equal(await downloadWorks("a", [local, temp, { ...temp, id: "3" }], active, state.key, fetchFile), "saved");
  const reader = new ZipReader(new BlobReader(state.saved[0]), { useWebWorkers: false });
  try {
    const entries = await reader.getEntries();
    assert.deepEqual(entries.map(entry => entry.filename), ["Sun.png", "sun (2).png", "sun (3).png"]);
    for (const [index, label] of ["local", "2", "3"].entries()) {
      const blob = await entries[index].getData(new BlobWriter(), { checkSignature: true });
      assert.deepEqual(await blob.arrayBuffer(), await png(label).arrayBuffer());
    }
  } finally { await reader.close(); }
});

test("missing, truncated and mislabeled files cannot produce a successful or partial download", async t => {
  const state = browser(t);
  for (const blob of [null, new Blob([]), png("x"), new Blob(["<html></html>"], { type: "image/png" })]) {
    state.blob = blob;
    await assert.rejects(downloadWorks("a", [temp, local], active, state.key, () => ({ filename: "x.png", blob: original })), /原件缺失|文件内容/);
  }
  for (const blob of [null, new Blob([])]) {
    await assert.rejects(downloadWorks("a", [temp], active, null, () => ({ filename: "x.png", blob })), /原图/);
  }
  await assert.rejects(downloadWorks("a", [temp], active, null, () => ({ filename: "_thumb_x.png", blob: original })), /原图/);
  assert.equal(state.saved.length, 0);
});

test("closing the collection or switching locations while loading a batch stops the download", async t => {
  const state = browser(t);
  let current = true;
  await assert.rejects(downloadWorks("a", [local, temp], () => current, state.key, () => {
    current = false;
    return { filename: "x.png", blob: original };
  }), /已关闭/);
  await assert.rejects(downloadWorks("a", [local, temp], active, state.key, () => {
    state.key = "new-location";
    return { filename: "x.png", blob: original };
  }), /保存位置/);
  assert.equal(state.saved.length, 0);
});

test("the native picker opens immediately and cancelling does not fetch the temporary original", async t => {
  const state = browser(t);
  let opened = false;
  window.showSaveFilePicker = async () => { opened = true; throw new DOMException("", "AbortError"); };
  const result = downloadWorks("a", [temp], active, null, () => assert.fail("unexpected fetch"));
  assert.ok(opened);
  assert.equal(await result, "cancelled");
  assert.equal(state.saved.length, 0);
});

test("a full disk never reports a completed save", async t => {
  browser(t);
  window.showSaveFilePicker = async () => ({ createWritable: async () => { throw new DOMException("", "QuotaExceededError"); } });
  await assert.rejects(downloadWorks("a", [local], active), /存储空间/);
});

test("single temporary file and ZIP size guard work without a local file read", async t => {
  const state = browser(t);
  assert.equal(await downloadWorks("a", [temp], active, null, () => ({ filename: "file.png", blob: original })), "saved");
  assert.equal(state.saved[0], original);
  await assert.rejects(downloadWorks("a", [{ ...local, size: 257 * 1024 * 1024 }, temp], active, null, () => assert.fail("unexpected fetch")), /分批/);
  await assert.rejects(downloadWorks("a", [], active), /100/);
  await assert.rejects(downloadWorks("a", Array(101).fill(local), active), /100/);
  assert.equal(state.saved.length, 1);
});
