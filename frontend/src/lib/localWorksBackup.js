import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from "@zip.js/zip.js/lib/zip-core-native.js";
import { importLocalWorks, snapshotLocalWorks } from "./localWorksStore.js";
import { notifyLocalWorks } from "./localWorksCapture.js";

const format = "posterflow.local-works";
const manifestName = "manifest.json";
const options = { useWebWorkers: false, level: 0 };

function mediaPath(index, filename) {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(filename)?.[1].toLowerCase() || "bin";
  return `media/${String(index + 1).padStart(6, "0")}.${extension}`;
}

export async function exportLocalWorksBackup(owner) {
  const records = await snapshotLocalWorks(owner);
  const writer = new ZipWriter(new BlobWriter("application/zip"), options);
  const works = [];
  for (const [index, { metadata, blob }] of records.entries()) {
    const path = mediaPath(index, metadata.filename);
    works.push({ path, metadata });
    await writer.add(path, new BlobReader(blob));
  }
  await writer.add(manifestName, new TextReader(JSON.stringify({ format, version: 1, works })));
  return writer.close();
}

function invalid() {
  return new Error("备份不完整或格式不受支持，请选择由本机作品库导出的完整 ZIP。");
}

export async function importLocalWorksBackup(owner, file) {
  const reader = new ZipReader(new BlobReader(file), options);
  const records = [];
  try {
    const entries = new Map();
    let bytes = 0;
    for (const entry of await reader.getEntries()) {
      bytes += entry.uncompressedSize;
      if (entry.directory || entry.encrypted || entry.compressionMethod !== 0 ||
          entry.uncompressedSize !== entry.compressedSize || bytes > file.size || entries.has(entry.filename)) throw invalid();
      entries.set(entry.filename, entry);
    }
    const manifest = entries.get(manifestName);
    if (!manifest) throw invalid();
    const data = JSON.parse(await manifest.getData(new TextWriter(), { checkSignature: true }));
    if (data?.format !== format || data.version !== 1 || !Array.isArray(data.works) || data.works.length !== entries.size - 1) throw invalid();
    const ids = new Set();
    for (const [index, {path, metadata}] of data.works.entries()) {
      const entry = entries.get(path);
      if (!metadata || !entry || path !== mediaPath(index, metadata.filename) ||
          entry.uncompressedSize !== metadata.size || ids.has(metadata.id)) throw invalid();
      ids.add(metadata.id);
      const blob = await entry.getData(new BlobWriter(metadata.type), { checkSignature: true });
      records.push({ metadata, blob });
    }
  } catch {
    throw invalid();
  } finally {
    await reader.close();
  }
  const result = await importLocalWorks(owner, records);
  if (result.added) notifyLocalWorks(owner);
  return result;
}
