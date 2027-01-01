import {inLauncher} from "./launcher.js";
import { getAutoSaveSince, hasCapturedLocalWork, putCapturedWork } from "./localWorksStore.js";
import { prepareOfflineLibrary } from "./offlineLibrary.js";

const listeners = new Map();
const jobs = new Map();
const failures = new Map();
const waiting = [];
let running = 0;
let activeOwner = null;
let channel;
let standaloneWindow = false;

export function isInstalledApp() {
  if (typeof window === "undefined") return false;
  if (inLauncher()) return true;
  const mode = name => window.matchMedia?.(`(display-mode: ${name})`).matches;
  if (navigator.standalone || mode("standalone") || mode("minimal-ui") ||
      (mode("fullscreen") && new URLSearchParams(location.search).get("launch") === "pwa")) standaloneWindow = true;
  return standaloneWindow;
}

// Keep only the identity of the active library for an offline launch. Session
// tokens, server URLs and download credentials are never needed by that page.
const ownerKey = "posterflow.local-works.owner.v1";
export function offlineLocalWorksOwner() {
  try { return localStorage.getItem(ownerKey) || "guest"; }
  catch { return "guest"; }
}
export function activateLocalWorksOwner(owner) {
  const previousOwner = activeOwner;
  activeOwner = owner || "guest";
  try {
    if (activeOwner === "guest") localStorage.removeItem(ownerKey);
    else localStorage.setItem(ownerKey, activeOwner);
  } catch { /* The online library can still use IndexedDB. */ }
  if (previousOwner && previousOwner !== activeOwner) {
    for (const job of jobs.values()) if (job.owner === previousOwner) job.cancelled = true;
    for (const [key, failure] of failures) if (failure.owner === previousOwner) failures.delete(key);
    emit(previousOwner);
  }
}
export function onOfflineOwnerChange(callback) {
  const handler = event => {
    if (event.key === ownerKey || event.key === null) callback(offlineLocalWorksOwner());
  };
  window.addEventListener("storage", handler);
  return () => window.removeEventListener("storage", handler);
}

function emit(owner) {
  for (const listener of listeners.get(owner) || []) listener();
}
function changesChannel() {
  if (!channel && typeof window !== "undefined" && "BroadcastChannel" in window) {
    try {
      channel = new BroadcastChannel("posterflow.local-works.changes.v1");
      channel.onmessage = event => emit(event.data);
    } catch { /* Local notifications still work in restricted contexts. */ }
  }
  return channel;
}
export function notifyLocalWorks(owner) {
  emit(owner);
  changesChannel()?.postMessage(owner);
}
export function subscribeLocalWorks(owner, listener) {
  changesChannel();
  if (!listeners.has(owner)) listeners.set(owner, new Set());
  listeners.get(owner).add(listener);
  return () => {
    const group = listeners.get(owner);
    group?.delete(listener);
    if (!group?.size) listeners.delete(owner);
  };
}
export function getCaptureStatus(owner) {
  return {
    pending: [...jobs.values()].filter(job => job.owner === owner && job.saving).length,
    failures: [...failures.values()].filter(job => job.owner === owner)
      .map(({ work, message }) => ({ id: work.id, title: work.title, message })),
  };
}

async function capture(job) {
  const { owner, key } = job;
  let enabled = false;
  try {
    if (!ownerIsCurrent(job)) return;
    const enabledSince = await getAutoSaveSince(owner);
    if (enabledSince === null) return;
    enabled = true;
    if (job.work.historical && !(Date.parse(job.work.createdAt) >= enabledSince)) return;
    if (await hasCapturedLocalWork(owner, job.work.id) || !ownerIsCurrent(job)) return;
    const work = job.work;
    job.saving = true;
    emit(owner);
    const blob = await work.loadBlob();
    if (!ownerIsCurrent(job)) return;
    const { id, kind, title, prompt, model, parameters, createdAt, filename } = work;
    const metadata = { id, kind, title, prompt, model, parameters, createdAt, filename, type: blob.type, size: blob.size };
    if (await putCapturedWork(owner, metadata, blob)) {
      notifyLocalWorks(owner);
      void prepareOfflineLibrary();
    }
  } catch (error) {
    if (ownerIsCurrent(job)) {
      let message = enabled ? "原文件读取或保存失败。请检查网络、链接有效期和设备空间后重试。" : "浏览器未能读取本机存储设置，请检查存储权限后重试。";
      if (error?.code === "LOCAL_MEDIA_FETCH_FAILED") message = "暂时无法下载原文件，请检查网络并在链接有效期内重试。";
      if (error?.code === "LOCAL_MEDIA_TOO_LARGE") message = "当前设备无法读取这么大的原文件，请下载原件另存。";
      if (error?.code === "LOCAL_MEDIA_INVALID") message = "下载的文件不是可识别的原始媒体，请检查作品来源。";
      if (error?.code === "LOCAL_DIRECTORY_PERMISSION" || error?.name === "NotAllowedError") message = "请在「保存位置」重新授权作品文件夹，然后重试保存。";
      if (error?.code === "LOCAL_DIRECTORY_UNAVAILABLE") message = "无法写入作品文件夹，请检查磁盘连接和可用空间，然后重试。";
      if ([error?.name, error?.cause?.name].includes("QuotaExceededError")) message = "设备存储空间不足，请腾出空间后重试。";
      failures.set(key, { owner, work: job.work, message });
    }
  } finally {
    jobs.delete(key);
    emit(owner);
  }
}
function ownerIsCurrent(job) {
  return !job.cancelled && (activeOwner === null || activeOwner === job.owner);
}
function pump() {
  while (running < 2 && waiting.length) {
    const job = waiting.shift();
    running++;
    capture(job).finally(() => { running--; job.resolve(); pump(); });
  }
}

// A caller can report the same recovered task after a refresh or from another
// workspace. No additional generation is triggered, and the database makes the
// final insert idempotent across application windows.
export function queueLocalWork(owner, work) {
  if (!isInstalledApp() || !owner || !work?.id || typeof work.loadBlob !== "function") return Promise.resolve();
  const key = JSON.stringify([owner, work.id]);
  const queued = jobs.get(key);
  if (queued) {
    if (!work.historical || queued.work.historical) queued.work = work;
    return queued.promise;
  }
  if (failures.has(key)) {
    failures.get(key).work = work;
    return Promise.resolve();
  }
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  const job = { key, owner, work, promise, resolve, saving: false };
  jobs.set(key, job);
  waiting.push(job);
  pump();
  return promise;
}
export function retryLocalWork(owner, id) {
  const key = JSON.stringify([owner, id]);
  const failure = failures.get(key);
  failures.delete(key);
  emit(owner);
  return failure ? queueLocalWork(owner, failure.work) : Promise.resolve();
}
