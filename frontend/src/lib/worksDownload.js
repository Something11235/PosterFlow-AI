import { saveBrowserFile } from "./browserSave.js";
import { normalizeMetadata, prepareRecord, requireKey } from "./localWorksMetadata.js";
import { getLocalWorkBlob, getLocalWorksLocation } from "./localWorksStore.js";

const ZIP_LIMIT = 256 * 1024 * 1024;
const tooLarge = () => new Error("所选原件合计超过 256 MB，请分批下载或单独下载大文件。");

function uniqueName(filename, used) {
  const dot = filename.lastIndexOf(".");
  let name = filename;
  for (let n = 2; used.has(name.normalize().toLowerCase()); n++) {
    name = filename.slice(0, dot) + " (" + n + ")" + filename.slice(dot);
  }
  used.add(name.normalize().toLowerCase());
  return name;
}

async function readOriginal(owner, work, loadTemporary) {
  if (work.temporary) {
    const image = await loadTemporary(work);
    const blob = image?.blob;
    if (!(blob instanceof Blob) || !blob.size || !image.filename || /(?:^|[\\/])_thumb_/i.test(image.filename)) {
      throw new Error("未能读取临时原图，请刷新后重试。");
    }
    // Check the original against its expected format before writing any bytes.
    const metadata = { id: work.id, kind: "image", type: /\.gif$/i.test(image.filename) ? "image/gif" : "image/png", size: blob.size,
      filename: image.filename, createdAt: new Date().toISOString() };
    return prepareRecord({ metadata, blob });
  }
  const blob = await getLocalWorkBlob(owner, work.id);
  if (!(blob instanceof Blob) || !blob.size || blob.size !== work.size) {
    throw new Error("「" + work.filename + "」原件缺失或不完整，请检查保存位置或从备份恢复。");
  }
  return prepareRecord({ metadata: work, blob });
}

async function archive(works, read) {
  // Avoid loading the ZIP code for single downloads. Only read one original
  // at a time and store the already-compressed media without recompressing it.
  const { BlobReader, BlobWriter, ZipWriter } = await import("@zip.js/zip.js/lib/zip-core-native.js");
  const output = new BlobWriter("application/zip");
  const writer = new ZipWriter(output, { level: 0, useWebWorkers: false });
  const used = new Set();
  let total = 0;
  try {
    for (const work of works) {
      const { metadata, blob } = await read(work);
      total += blob.size;
      if (total > ZIP_LIMIT) throw tooLarge();
      await writer.add(uniqueName(metadata.filename, used), new BlobReader(blob));
    }
    return await writer.close();
  } catch (error) {
    await output.writable.abort(error).catch(() => {});
    throw error;
  }
}

export async function downloadWorks(owner, works, isCurrent, locationKey, loadTemporary) {
  requireKey(owner);
  if (!works.length || works.length > 100) throw new Error("每次请选择 1 至 100 件作品。");
  const local = works.filter(work => !work.temporary);
  const batch = works.length > 1;
  if (batch && local.reduce((sum, work) => sum + work.size, 0) > ZIP_LIMIT) throw tooLarge();
  if (local.length < works.length && !loadTemporary) throw new Error("无法读取临时原图，请刷新后重试。");
  const filename = batch ? "PosterFlow-作品.zip" : works[0].temporary ? (works[0].gif ? "PosterFlow-原图.gif" : "PosterFlow-原图.png") : normalizeMetadata(works[0]).filename;
  function checkCurrent() {
    if (!isCurrent()) throw new Error("作品库已关闭或已切换，请重新选择。");
  }
  async function checkLocation() {
    if (local.length) {
      const { key } = await getLocalWorksLocation(owner);
      if (locationKey == null) locationKey = key;
      if (key !== locationKey) throw new Error("保存位置已切换，请刷新作品后重新选择。");
    }
    checkCurrent();
  }

  checkCurrent();
  // Keep the native picker in the original click. A cancellation must not
  // trigger even a single network request for a temporary image.
  return saveBrowserFile(filename, async () => {
    await checkLocation();
    const read = async work => {
      checkCurrent();
      const original = await readOriginal(owner, work, loadTemporary);
      checkCurrent();
      return original;
    };
    const result = batch ? await archive(works, read) : (await read(works[0])).blob;
    await checkLocation();
    return result;
  }).catch(error => {
    if (error?.name === "AbortError") return "cancelled";
    if (error instanceof DOMException || error instanceof RangeError) {
      throw new Error("保存未完成，请检查存储空间、文件权限，或减少所选作品后重试。", { cause: error });
    }
    throw error;
  });
}
