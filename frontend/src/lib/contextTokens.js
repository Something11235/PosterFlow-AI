import {CLAUDE_OPUS} from "./textModels.js";

export const TOKEN_LIMIT = 250000;
export const CLAUDE_TOKEN_LIMIT = 1000000;
export const SEARCH_TOKENS = 8192;
export const IMAGE_TOKENS = 8192;
export const TEXT_BODY_LIMIT = 3000000;
export const REQUEST_BODY_LIMIT = 4300000;

// A custom endpoint can reuse a catalog model ID without the platform's limits.
export const isPlatformClaude = turn => !turn?.custom && turn?.model === CLAUDE_OPUS;
export function inputTokenLimit(turn) {
  if (!isPlatformClaude(turn)) return TOKEN_LIMIT;
  const limit = turn.inputTokenLimit;
  return Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, CLAUDE_TOKEN_LIMIT) : CLAUDE_TOKEN_LIMIT;
}

const encoder = new TextEncoder();
export const jsonBytes = value => encoder.encode(JSON.stringify(value)).byteLength;

// A long context may hit the HTTP body cap before its token cap. Include
// escaping, and leave room for IDs, settings and the continuation envelope.
export function chatTransportRoom(turn, images = turn?.images ?? []) {
  return isPlatformClaude(turn) ? REQUEST_BODY_LIMIT - 1024 - images.reduce((n, image) => n + image.length, 0) : Infinity;
}

export function clipJsonText(text, bytes, fromEnd = false) {
  const part = n => fromEnd ? text.slice(text.length - n) : text.slice(0,n);
  let lo = 0, hi = Math.min(bytes, text.length);
  while (lo < hi) {
    const n = Math.ceil((lo + hi) / 2);
    if (jsonBytes(part(n)) <= bytes) lo = n;
    else hi = n - 1;
  }
  return part(lo).replace(fromEnd ? /^[\uDC00-\uDFFF]/ : /[\uD800-\uDBFF]$/, "");
}

let worker, serial = 0, idle;
const pending = new Map();
function dispose() {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(new Error("分词失败，请重试。"));
  }
  pending.clear();
}

export class ContextCounterUnavailable extends Error {}

function inWorker(job, timeout) {
  clearTimeout(idle);
  if (!worker) {
    const instance = new Worker(new URL("./contextWorker.js", import.meta.url), {type:"module", name:"posterflow-context"});
    worker = instance;
    const fail = () => { if (worker === instance) dispose(); };
    instance.onmessage = ({data}) => {
      if (worker !== instance) return;
      const task = pending.get(data.id);
      if (!task) return;
      if (data.error) { fail(); return; }
      pending.delete(data.id);
      clearTimeout(task.timer);
      task.resolve(data.result);
      if (!pending.size) idle = setTimeout(dispose, 90000);
    };
    instance.onerror = instance.onmessageerror = fail;
  }
  const current = worker;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (worker === current && pending.has(job.id)) dispose();
    }, timeout);
    pending.set(job.id, {resolve,reject,timer});
    try { current.postMessage(job); }
    catch { dispose(); }
  });
}

async function localMeasure(job) {
  const {measure} = await import("./contextCodec.js");
  return measure(job);
}

async function run(model, texts, limit, fromEnd) {
  const job = {id:++serial, model, texts, limit, fromEnd};
  if (typeof window === "undefined") return localMeasure(job);
  const small = texts.reduce((n,text)=>n + text.length,0) <= 131072;
  try {
    return await inWorker(job, small && !pending.size ? 12000 : 90000);
  } catch (error) {
    // Some browsers block module workers or imports within them. Try the very
    // same vocabulary on the page, but never freeze the UI on a huge document.
    if (!small) throw new ContextCounterUnavailable("分词组件不可用。", {cause:error});
    let timer;
    try {
      return await Promise.race([localMeasure(job),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(new Error("分词组件加载超时。")),12000);
      })]);
    } catch (cause) {
      throw new ContextCounterUnavailable("分词组件不可用。", {cause});
    } finally { clearTimeout(timer); }
  }
}

export function countTokens(model, texts) {
  return run(model, texts);
}

export function clipTokens(model, text, limit, fromEnd = false) {
  return run(model, [text], Math.max(0, Math.floor(limit)), fromEnd);
}
