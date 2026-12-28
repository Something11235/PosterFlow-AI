import { MAX_REFERENCE_IMAGES } from "./provider.js";
import { MAX_REFERENCE_FILE_BYTES, prepareReferenceImage, REFERENCE_UPLOAD_TYPES } from "./referenceImage.js";
export { MAX_REFERENCE_FILE_BYTES, REFERENCE_FILE_ACCEPT } from "./referenceImage.js";
const SUPPORTED_TYPES = new Set(REFERENCE_UPLOAD_TYPES);
const sourceKeys = new WeakMap();

// File objects change when the same local file is selected again. Metadata
// identifies repeat selections without reading every image into memory.
export function referenceFileKey(file) {
  return sourceKeys.get(file) ?? JSON.stringify([file.name, file.size, file.lastModified ?? 0, file.type]);
}

export async function prepareReferenceBatch(current, incoming, limit, signal, { maxBytes, maxTotalBytes = Infinity } = {}) {
  const keys = new Set(current.map(referenceFileKey));
  let totalBytes = current.reduce((total, file) => total + file.size, 0);
  const batch = { files: [], duplicates: 0, oversized: 0, totalOverflow: 0, unsupported: 0, unreadable: 0, overflow: 0 };
  // Decode serially so multiple camera photos don't occupy memory together.
  for (const file of incoming) {
    if (signal?.aborted) break;
    const key = referenceFileKey(file);
    if (keys.has(key)) { batch.duplicates++; continue; }
    if (current.length + batch.files.length >= limit) { batch.overflow++; continue; }
    try {
      const normalized = await prepareReferenceImage(file, { signal, maxBytes });
      if (totalBytes + normalized.size > maxTotalBytes) { batch.totalOverflow++; continue; }
      totalBytes += normalized.size;
      sourceKeys.set(normalized, key);
      batch.files.push(normalized);
      keys.add(key);
    } catch (error) {
      if (error.code === "REFERENCE_IMAGE_TOO_LARGE") batch.oversized++;
      else if (error.code === "REFERENCE_IMAGE_UNSUPPORTED") batch.unsupported++;
      else batch.unreadable++;
    }
  }
  return batch;
}

export function appendReferenceFiles(current, incoming, limit = MAX_REFERENCE_IMAGES, { maxBytes = MAX_REFERENCE_FILE_BYTES, maxTotalBytes = Infinity } = {}) {
  const files = [...current], keys = new Set(current.map(referenceFileKey));
  const result = { files, added: 0, duplicates: 0, oversized: 0, totalOverflow: 0, unsupported: 0, overflow: 0 };
  let totalBytes = current.reduce((total, file) => total + file.size, 0);
  for (const file of incoming) {
    if (!SUPPORTED_TYPES.has(String(file.type || "").toLowerCase())) { result.unsupported++; continue; }
    if (file.size > maxBytes) { result.oversized++; continue; }
    const key = referenceFileKey(file);
    if (keys.has(key)) { result.duplicates++; continue; }
    if (files.length >= limit) { result.overflow++; continue; }
    if (totalBytes + file.size > maxTotalBytes) { result.totalOverflow++; continue; }
    totalBytes += file.size;
    files.push(file); keys.add(key); result.added++;
  }
  return result;
}

export function referenceBatchFeedback(result, spec) {
  const messages = [];
  if (result.added) messages.push(`已添加 ${result.added} 张参考图`);
  if (result.duplicates) messages.push(`已跳过 ${result.duplicates} 张重复图片`);
  if (result.oversized) messages.push(`${result.oversized} 张超过 ${spec.maxBytes / 1024 / 1024} MB，未添加`);
  if (result.totalOverflow) messages.push(`参考图合计最多 ${spec.maxTotalBytes / 1024 / 1024} MB，另外 ${result.totalOverflow} 张未添加`);
  if (result.unsupported) messages.push(`${result.unsupported} 张格式无法识别，请使用 PNG、JPG、WebP、GIF 或 HEIC/HEIF`);
  if (result.unreadable) messages.push(`${result.unreadable} 张图片读取失败，请从相册导出为 JPG 或 PNG 后重试`);
  if (result.overflow) messages.push(`当前模型最多支持 ${spec.limit} 张，另外 ${result.overflow} 张未添加`);
  return { text: messages.join("；"), warning: Boolean(result.oversized || result.unsupported || result.overflow || result.totalOverflow || result.unreadable) };
}

// Only explicit, valid @图N references are affected. Ordinary prose and
// out-of-range references remain untouched. A null index clears all references.
export function removeReferenceMentions(prompt, removedIndex, previousCount) {
  return prompt.replace(/@图([1-9]\d*)/g, (mention, digits) => {
    const number = Number(digits);
    if (number > previousCount) return mention;
    if (removedIndex === null || number === removedIndex + 1) return "";
    return number > removedIndex + 1 ? `@图${number - 1}` : mention;
  });
}
