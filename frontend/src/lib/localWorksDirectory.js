import { normalizeMetadata, prepareRecord } from "./localWorksMetadata.js";

const format = "posterflow.works-directory";
const manifest = "manifest.json";
const backup = "manifest.backup.json";
const writeLock = ".posterflow-writer";
const filePattern = /^(?:[^<>:"/\\|?*\p{Cc}\p{Cf}]{1,48}--)?pf-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.[a-z0-9]+$/u;

function unavailable(message, cause) {
  return Object.assign(new Error(message, { cause }), { code: "LOCAL_DIRECTORY_UNAVAILABLE" });
}
function permissionError(cause) {
  return Object.assign(new Error("此文件夹的权限已失效，请重新授权后重试。", { cause }), { code: "LOCAL_DIRECTORY_PERMISSION" });
}

export function canChooseLocalWorksDirectory() {
  return globalThis.isSecureContext === true && typeof globalThis.showDirectoryPicker === "function";
}
export function pickDirectory() {
  if (!canChooseLocalWorksDirectory()) throw unavailable("此浏览器未提供文件夹选择功能。");
  return globalThis.showDirectoryPicker({ id: "posterflow-local-works", mode: "readwrite" });
}
export async function directoryPermission(root) {
  try { return await root.queryPermission({ mode: "readwrite" }); }
  catch { return "denied"; }
}
export async function grantDirectory(root) {
  try { if (await root.requestPermission({ mode: "readwrite" }) === "granted") return; }
  catch (error) { throw permissionError(error); }
  throw permissionError();
}

async function lookup(directory, name) {
  try { return await directory.getFileHandle(name); }
  catch (error) { if (error.name === "NotFoundError") return null; throw error; }
}

async function writeFile(handle, contents) {
  const writer = await handle.createWritable({ mode: "exclusive" });
  try { await writer.write(contents); await writer.close(); }
  catch (error) { await writer.abort().catch(() => {}); throw error; }
}

async function accountTag(owner) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(owner));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function decode(text, tag) {
  const data = JSON.parse(text);
  if (data.format !== format || data.version !== 1 || data.owner !== tag) {
    throw Object.assign(unavailable("该目录清单属于另一账户、其他应用或版本。"), { foreign: true });
  }
  if (!Array.isArray(data.works) || !Array.isArray(data.deleted)) throw new Error("清单损坏");
  const ids = new Set();
  const paths = new Set();
  const works = data.works.map(({ metadata, file }) => {
    metadata = normalizeMetadata(metadata);
    if (ids.has(metadata.id) || paths.has(file) || !filePattern.test(file) ||
        !file.endsWith("." + metadata.filename.split(".").pop())) throw new Error("清单中的文件编号无效");
    ids.add(metadata.id); paths.add(file);
    return { metadata, file };
  });
  if (!data.deleted.every(id => typeof id === "string")) throw new Error("删除记录无效");
  return { format, version: 1, owner: tag, works, deleted: data.deleted };
}

async function readCatalog(dir, tag) {
  let lastError;
  for (const name of [manifest, backup]) {
    const handle = await lookup(dir, name);
    if (!handle) continue;
    const text = await (await handle.getFile()).text();
    try { return decode(text, tag); }
    catch (error) {
      if (error.foreign) throw error;
      lastError = error;
    }
  }
  throw unavailable("文件夹清单缺失或损坏，请检查原目录或从 ZIP 备份恢复。", lastError);
}

async function withDirectory(root, owner, initialize, operation) {
  if (await directoryPermission(root) !== "granted") throw permissionError();
  try {
    const tag = await accountTag(owner);
    const library = await root.getDirectoryHandle("PosterFlow 作品库", { create: initialize });
    const dir = await library.getDirectoryHandle("pf-" + tag, { create: initialize });
    if (initialize && !await lookup(dir, manifest) && !await lookup(dir, backup)) {
      // Never adopt a pre-existing directory that contains unrelated files.
      for await (const _name of dir.keys()) throw unavailable("作品库专属子目录非空且缺少清单，请选择其他位置。");
      const empty = JSON.stringify({ format, version: 1, owner: tag, works: [], deleted: [] });
      await writeFile(await dir.getFileHandle(backup, { create: true }), empty);
      await writeFile(await dir.getFileHandle(manifest, { create: true }), empty);
    }
    return await operation(dir, tag);
  } catch (cause) {
    if (cause.code === "LOCAL_DIRECTORY_UNAVAILABLE" || cause.code === "LOCAL_DIRECTORY_PERMISSION") throw cause;
    if (cause.name === "NotAllowedError" || cause.name === "SecurityError") throw permissionError(cause);
    throw unavailable("无法读写所选作品文件夹，请检查目录、磁盘空间和其他正在使用它的应用。", cause);
  }
}

export function initializeDirectory(root, owner) {
  return withDirectory(root, owner, true, async (dir, tag) => { await readCatalog(dir, tag); });
}

async function directoryBlob(dir, entry) {
  const media = await dir.getDirectoryHandle("media");
  const file = await (await media.getFileHandle(entry.file)).getFile();
  // Files can be replaced outside PosterFlow. Verify the type and file size
  // again before handing the bytes to the browser preview or download link.
  const record = await prepareRecord({ metadata: entry.metadata, blob: file.slice(0, file.size, entry.metadata.type) });
  return record.blob;
}

export function directoryRead(root, owner, operation, id) {
  return withDirectory(root, owner, false, async (dir, tag) => {
    const catalog = await readCatalog(dir, tag);
    if (operation === "list") return catalog.works.map(row => row.metadata);
    if (operation === "snapshot") {
      const rows = [];
      for (const entry of catalog.works) {
        const blob = await directoryBlob(dir, entry);
        // A File can become unreadable if the underlying file is later removed.
        rows.push({ metadata: entry.metadata, blob: await new Response(blob, { headers: { "Content-Type": blob.type } }).blob() });
      }
      return rows;
    }
    const entry = catalog.works.find(row => row.metadata.id === id);
    if (operation === "has") return Boolean(entry);
    if (operation === "captured") return Boolean(entry) || catalog.deleted.includes(id);
    return entry ? directoryBlob(dir, entry) : null;
  });
}

async function publish(dir, oldCatalog, catalog) {
  // createWritable replaces the target only on successful close. Save the
  // previous complete manifest first so a truncated file is recoverable.
  const backupHandle = await dir.getFileHandle(backup, { create: true });
  await writeFile(backupHandle, JSON.stringify(oldCatalog));
  const contents = JSON.stringify(catalog);
  await writeFile(await dir.getFileHandle(manifest, { create: true }), contents);
  // The new manifest is now authoritative. Failure to refresh its mirror
  // must never roll a committed import back or unlink its original files.
  try { await writeFile(backupHandle, contents); return true; }
  catch { return false; }
}

export function directoryWrite(root, owner, operation) {
  return withDirectory(root, owner, false, async (dir, tag) => {
    // The browser's Web Lock serializes our tabs. An exclusive native file
    // writer also excludes another origin using this same directory.
    const lockHandle = await dir.getFileHandle(writeLock, { create: true });
    const lock = await lockHandle.createWritable({ mode: "exclusive" });
    try {
      const previous = await readCatalog(dir, tag);
      const catalog = { ...previous, works: [...previous.works], deleted: [...previous.deleted] };
      if (operation.deleteId !== undefined) {
        const entry = catalog.works.find(item => item.metadata.id === operation.deleteId);
        if (!entry) return;
        catalog.works = catalog.works.filter(item => item !== entry);
        if (!catalog.deleted.includes(operation.deleteId)) catalog.deleted.push(operation.deleteId);
        const mirrored = await publish(dir, previous, catalog);
        // Once a deletion is committed, recovery must not resurrect the item.
        if (!mirrored) await writeFile(await dir.getFileHandle(backup), JSON.stringify(catalog));
        const media = await dir.getDirectoryHandle("media");
        try { await media.removeEntry(entry.file); }
        catch (error) { if (error.name !== "NotFoundError") throw error; }
        return;
      }
      const existing = new Set(catalog.works.map(entry => entry.metadata.id));
      const deleted = new Set(catalog.deleted);
      const newFiles = [];
      const media = await dir.getDirectoryHandle("media", { create: true });
      try {
        for (const { metadata, blob } of operation.records.values()) {
          if (existing.has(metadata.id) || (operation.automatic && deleted.has(metadata.id))) continue;
          const extension = metadata.filename.split(".").pop();
          const title = (metadata.title || metadata.filename.replace(/\.[^.]*$/, "")).replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, "-").trim();
          const label = Array.from(title).slice(0, 40).join("").replace(/^[. ]+|[. ]+$/g, "") || "作品";
          let file;
          do { file = label + "--pf-" + crypto.randomUUID() + "." + extension; } while (await lookup(media, file));
          const handle = await media.getFileHandle(file, { create: true });
          newFiles.push(file);
          await writeFile(handle, blob);
          catalog.works.push({ metadata, file });
          deleted.delete(metadata.id);
        }
        if (newFiles.length) {
          catalog.deleted = [...deleted];
          await publish(dir, previous, catalog);
        }
      } catch (error) {
        await Promise.all(newFiles.map(name => media.removeEntry(name).catch(() => {})));
        throw error;
      }
      return { added: newFiles.length, skipped: operation.count - newFiles.length };
    } finally { await lock.abort().catch(() => {}); }
  });
}
