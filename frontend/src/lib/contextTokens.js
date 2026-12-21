export const TOKEN_LIMIT = 250000;
export const SEARCH_TOKENS = 8192;
export const IMAGE_TOKENS = 8192;
export const TEXT_BODY_LIMIT = 3000000;
export const REQUEST_BODY_LIMIT = 4300000;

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
