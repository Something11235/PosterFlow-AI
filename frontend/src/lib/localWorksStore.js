import { prepareRecord, requireKey } from "./localWorksMetadata.js";
import { directoryPermission, directoryRead, directoryWrite, grantDirectory, initializeDirectory, pickDirectory } from "./localWorksDirectory.js";
export { detectLocalWorkMime } from "./localWorksMetadata.js";
export { canChooseLocalWorksDirectory } from "./localWorksDirectory.js";

const databaseName = "posterflow-local-works";
const works = "works";
const files = "files";
const settings = "settings";
const mediaStores = [works, files];
let fileFormat;
let checkingFileFormat;

function storageError(cause) {
  const message = cause?.name === "QuotaExceededError"
    ? "浏览器存储空间不足，请导出备份、释放空间后重试。"
    : "本地作品库暂时不可用，请确认已允许浏览器保存网站数据后重试。";
  return new Error(message, { cause });
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    let request;
    try { request = indexedDB.open(databaseName, 1); }
    catch (error) { reject(storageError(error)); return; }
    let blocked = false;
    request.onblocked = () => { blocked = true; reject(new Error("其他页面正在使用本地作品库，请关闭后重试。")); };
    request.onupgradeneeded = () => {
      for (const name of [...mediaStores, settings]) request.result.createObjectStore(name);
    };
    request.onerror = () => reject(storageError(request.error));
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) { db.close(); return; }
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Each operation owns its connection. A retry always reopens it, and an IDB
// transaction is never held open while reading media bytes or fetching files.
async function access(owner, stores, mode, action) {
  requireKey(owner);
  const db = await openDatabase();
  try {
    const tx = db.transaction(stores, mode);
    const completed = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error("事务已中断"));
    });
    try {
      const [result] = await Promise.all([action(tx), completed]);
      return result;
    }
    catch (error) {
      try { tx.abort(); } catch { /* Already aborted. */ }
      await completed.catch(() => {});
      throw error;
    }
  } catch (error) { throw storageError(error); }
  finally { db.close(); }
}

// All work keys are [owner, stringId]. An array sorts after any string ID.
function ownerRange(owner) { return IDBKeyRange.bound([owner], [owner, []]); }
function newestFirst(a, b) { return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id); }
function storedBlob(value) {
  if (!value) return null;
  return value instanceof Blob ? value : new Blob([value.bytes], { type: value.type });
}

const locationHandles = new Map();
async function ownerLock(owner, mode, run) {
  requireKey(owner);
  return globalThis.navigator?.locks?.request
    ? navigator.locks.request("posterflow-local-works:" + owner, { mode }, run)
    : run();
}
function locationPreference(owner) {
  return access(owner, settings, "readonly", tx => read(tx.objectStore(settings).get([owner, "location"])));
}
function savePreference(owner, value) {
  return access(owner, settings, "readwrite", tx => read(tx.objectStore(settings).put(value, [owner, "location"])));
}
async function describeLocation(owner, preference) {
  if (preference?.kind === "directory") {
    locationHandles.set(owner, preference.handle);
    return { kind: "directory", name: preference.handle.name, permission: await directoryPermission(preference.handle),
      explicit: true, key: preference.key };
  }
  locationHandles.delete(owner);
  return { kind: "browser", name: "浏览器存储", permission: "granted", explicit: Boolean(preference), key: preference?.key || "browser" };
}
export async function getLocalWorksLocation(owner) {
  return describeLocation(owner, await locationPreference(owner));
}
export async function chooseLocalWorksDirectory(owner) {
  requireKey(owner);
  const handle = await pickDirectory(); // Call within the original user gesture.
  return ownerLock(owner, "exclusive", async () => {
    await initializeDirectory(handle, owner);
    const preference = { kind: "directory", handle, key: crypto.randomUUID() };
    await savePreference(owner, preference);
    return describeLocation(owner, preference);
  });
}
export async function reconnectLocalWorksDirectory(owner) {
  requireKey(owner);
  const handle = locationHandles.get(owner) || (await locationPreference(owner))?.handle;
  if (!handle) return getLocalWorksLocation(owner);
  await grantDirectory(handle);
  // Re-read the saved location in case a different tab changed it.
  return getLocalWorksLocation(owner);
}
export function useBrowserLocalWorks(owner) {
  return ownerLock(owner, "exclusive", async () => {
    const preference = { kind: "browser", key: crypto.randomUUID() };
    await savePreference(owner, preference);
    return describeLocation(owner, preference);
  });
}

function atLocation(owner, mode, folder, browser) {
  return ownerLock(owner, mode, async () => {
    const preference = await locationPreference(owner);
    return preference?.kind === "directory" ? folder(preference.handle) : browser();
  });
}

export function listLocalWorks(owner) {
  return atLocation(owner, "shared", async root => (await directoryRead(root, owner, "list")).sort(newestFirst),
    () => access(owner, works, "readonly", async tx => (await read(tx.objectStore(works).getAll(ownerRange(owner)))).sort(newestFirst)));
}

export function getLocalWorkBlob(owner, id) {
  return atLocation(owner, "shared", root => directoryRead(root, owner, "blob", requireKey(id)),
    () => access(owner, files, "readonly", async tx => storedBlob(await read(tx.objectStore(files).get([owner, requireKey(id)])))));
}

export function hasLocalWork(owner, id) {
  return atLocation(owner, "shared", root => directoryRead(root, owner, "has", requireKey(id)),
    () => access(owner, works, "readonly", async tx => Boolean(await read(tx.objectStore(works).count([owner, requireKey(id)])))));
}

export function hasCapturedLocalWork(owner, id) {
  requireKey(id);
  return atLocation(owner, "shared", root => directoryRead(root, owner, "captured", id),
    () => access(owner, [works, settings], "readonly", async tx => {
      const counts = await Promise.all([read(tx.objectStore(works).count([owner, id])), read(tx.objectStore(settings).count([owner, "deleted", id]))]);
      return counts.some(Boolean);
    }));
}

function autoSaveState(tx, owner) {
  const store = tx.objectStore(settings);
  return Promise.all([read(store.get(owner)), read(store.get([owner, "enabledSince"]))]);
}
export async function getAutoSaveSince(owner) {
  const [enabled, since] = await access(owner, settings, "readonly", tx => autoSaveState(tx, owner));
  if (enabled !== true) return null;
  if (Number.isFinite(since)) return since;
  // Earlier local settings contained only a boolean. Anchor the new cutoff
  // at first read so a migration cannot capture past works retroactively.
  return access(owner, settings, "readwrite", async tx => {
    const [stillEnabled, latest] = await autoSaveState(tx, owner);
    if (stillEnabled !== true) return null;
    if (Number.isFinite(latest)) return latest;
    const start = Date.now();
    await read(tx.objectStore(settings).put(start, [owner, "enabledSince"]));
    return start;
  });
}
export async function getAutoSave(owner) {
  return (await getAutoSaveSince(owner)) !== null;
}

export async function setAutoSave(owner, enabled) {
  if (typeof enabled !== "boolean") throw new Error("自动保存设置无效。");
  await ownerLock(owner, "exclusive", () => access(owner, settings, "readwrite", async tx => {
    const store = tx.objectStore(settings);
    const [previous, since] = await autoSaveState(tx, owner);
    const key = [owner, "enabledSince"];
    const dateRequest = enabled ? store.put(previous === true && Number.isFinite(since) ? since : Date.now(), key) : store.delete(key);
    await Promise.all([read(store.put(enabled, owner)), read(dateRequest)]);
  }));
}

export async function deleteLocalWork(owner, id) {
  const key = [owner, requireKey(id)];
  await atLocation(owner, "exclusive", root => directoryWrite(root, owner, { deleteId: id }),
    () => access(owner, [...mediaStores, settings], "readwrite", async tx => {
      if (!await read(tx.objectStore(works).count(key))) return;
      await Promise.all([read(tx.objectStore(works).delete(key)), read(tx.objectStore(files).delete(key)),
        read(tx.objectStore(settings).put(true, [owner, "deleted", id]))]);
    }));
}

async function saveRecords(owner, records, automatic) {
  requireKey(owner);
  if (!Array.isArray(records)) throw new Error("本地作品列表无效。");
  const unique = new Map();
  for (const record of records) {
    const prepared = await prepareRecord(record);
    if (!unique.has(prepared.metadata.id)) unique.set(prepared.metadata.id, prepared);
  }
  return atLocation(owner, "exclusive", async root => {
    if (automatic && !await getAutoSave(owner)) return { added: 0, skipped: records.length };
    return directoryWrite(root, owner, { automatic, records: unique, count: records.length });
  }, () => saveBrowserRecords(owner, unique, records.length, automatic));
}

function refusesBlob(error) {
  return ["DataCloneError", "UnknownError"].includes(error.cause?.name) && /blob|file data/i.test(error.cause.message);
}

async function discoverFileFormat(owner) {
  if (fileFormat) return;
  if (!checkingFileFormat) {
    // A single probe avoids a WebKit private-session hang when a first batch
    // tries to serialize several unsupported Blobs in the same transaction.
    checkingFileFormat = access(owner, files, "readwrite", async tx => {
      const store = tx.objectStore(files);
      const probe = "blob-format-probe"; // Real file keys are always arrays.
      await read(store.put(new Blob(["p"]), probe));
      await read(store.delete(probe));
    }).then(() => { fileFormat = "blob"; }, error => {
      if (!refusesBlob(error)) throw error;
      fileFormat = "bytes";
    }).finally(() => { checkingFileFormat = undefined; });
  }
  await checkingFileFormat;
}

async function saveBrowserRecords(owner, unique, count, automatic) {
  if (!unique.size || (automatic && !await getAutoSave(owner))) return { added: 0, skipped: count };
  const commit = () => access(owner, [...mediaStores, settings], "readwrite", async tx => {
    if (automatic && (await read(tx.objectStore(settings).get(owner))) !== true) return { added: 0, skipped: count };
    const metadataStore = tx.objectStore(works);
    const fileStore = tx.objectStore(files);
    const additions = await Promise.all(Array.from(unique.values(), async ({ metadata, blob }) => {
      const key = [owner, metadata.id];
      if (await read(metadataStore.count(key))) return 0;
      const deletedKey = [owner, "deleted", metadata.id];
      if (automatic && await read(tx.objectStore(settings).count(deletedKey))) return 0;
      await Promise.all([read(metadataStore.add(metadata, key)), read(fileStore.add(blob, key)), read(tx.objectStore(settings).delete(deletedKey))]);
      return 1;
    }));
    const added = additions.reduce((sum, n) => sum + n, 0);
    return { added, skipped: count - added };
  });
  await discoverFileFormat(owner);
  if (fileFormat === "blob") {
    try { return await commit(); }
    catch (error) {
      if (!refusesBlob(error)) throw error;
      fileFormat = "bytes";
    }
  }
  for (const record of unique.values()) record.blob = { bytes: await record.blob.arrayBuffer(), type: record.blob.type };
  return commit();
}

export function importLocalWorks(owner, records) {
  return saveRecords(owner, records, false);
}

export async function putLocalWork(owner, metadata, blob) {
  const result = await saveRecords(owner, [{ metadata, blob }], false);
  return result.added === 1;
}

export async function putCapturedWork(owner, metadata, blob) {
  const result = await saveRecords(owner, [{ metadata, blob }], true);
  return result.added === 1;
}

export function snapshotLocalWorks(owner) {
  return atLocation(owner, "shared", async root => (await directoryRead(root, owner, "snapshot")).sort((a, b) => newestFirst(a.metadata, b.metadata)),
    () => access(owner, mediaStores, "readonly", async tx => {
    const fileStore = tx.objectStore(files);
    const rows = await read(tx.objectStore(works).getAll(ownerRange(owner)));
    return Promise.all(rows.sort(newestFirst).map(async metadata => {
      const blob = storedBlob(await read(fileStore.get([owner, metadata.id])));
      if (!blob) throw new Error("本地作品缺少文件。");
      return { metadata, blob };
    }));
  }));
}
