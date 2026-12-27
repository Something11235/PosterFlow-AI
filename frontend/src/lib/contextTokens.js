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
  for (const request of pending.values()) request.reject(new Error("分词失败，请重试。"));
  pending.clear();
}

async function run(model, texts, limit, fromEnd) {
  const job = {id:++serial, model, texts, limit, fromEnd};
  if (typeof window === "undefined") {
    const {measure} = await import("./contextCodec.js");
    return measure(job);
  }
  clearTimeout(idle);
  if (!worker) {
    worker = new Worker(new URL("./contextWorker.js", import.meta.url), {type:"module", name:"posterflow-context"});
    worker.onmessage = ({data}) => {
      const task = pending.get(data.id);
      if (!task) return;
      pending.delete(data.id);
      if (data.error) task.reject(new Error("无法计算上下文，请重试。"));
      else task.resolve(data.result);
      if (!pending.size) idle = setTimeout(dispose, 90000);
    };
    worker.onerror = worker.onmessageerror = dispose;
  }
  return new Promise((resolve, reject) => {
    pending.set(job.id, {resolve,reject});
    try { worker.postMessage(job); }
    catch { dispose(); }
  });
}

export function countTokens(model, texts) {
  return run(model, texts);
}

export function clipTokens(model, text, limit, fromEnd = false) {
  return run(model, [text], Math.max(0, Math.floor(limit)), fromEnd);
}
