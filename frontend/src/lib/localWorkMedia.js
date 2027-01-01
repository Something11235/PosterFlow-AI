import { fetchImageBlob } from "./client.js";
import { queueLocalWork } from "./localWorksCapture.js";
import { detectLocalWorkMime } from "./localWorksStore.js";

// Only creation controls belong in the archive. In particular, URLs, provider
// headers, receipts, reference files and billing configuration are never copied.
const controls = new Set(("size custom_width custom_height resolution quality count output_format " +
  "mj_speed mj_hd mj_thinking mj_tile mj_raw mj_action mj_stylize mj_chaos mj_seed mj_iw mj_weird mj_sref mj_sw " +
  "duration requested_duration length bpm seed generate_audio return_last_frame nsfw_check watermark " +
  "draft is_draft workflow imageMode task aspect_ratio generation_type audio safety_tolerance omni_reference_task_type " +
  "version custom instrumental style negative_tags operation strength auto_lyrics style_weight " +
  "weirdness_constraint audio_weight vocal_gender variety audio_format reference_count web_search").split(" "));

export function workParameters(values = {}) {
  const result = {};
  for (const [key, value] of Object.entries(values || {})) {
    if (!controls.has(key)) continue;
    if (typeof value === "string") result[key] = value.slice(0, 1000);
    else if (typeof value === "boolean" || Number.isFinite(value)) result[key] = value;
  }
  if (values?.tools?.some?.(tool => tool?.type === "web_search")) result.web_search = true;
  return result;
}

function workTitle(text, fallback) {
  return String(text || "").trim().split(/\r?\n/, 1)[0].slice(0, 70) || fallback;
}

export function workDate(value) {
  const timestamp = new Date(value ?? Date.now());
  return (Number.isFinite(timestamp.getTime()) ? timestamp : new Date()).toISOString();
}

export function captureImageTask(owner, task, imageOptions, historical = false) {
  if (!task?.id || task.status !== "completed") return;
  if (historical && !(new Date(task.createdAt).getTime() > 0)) return;
  (task.images || []).forEach((image, index) => {
    const filename = image?.filename;
    if (typeof filename !== "string" || filename.startsWith("_thumb_") || !/^[\w.-]+\.(png|gif|jpe?g|webp|avif)$/i.test(filename)) return;
    void queueLocalWork(owner, { id: `image:${task.id}:${index + 1}`, kind: "image", filename, historical,
      title: workTitle(task.prompt, "生成图片"), prompt: task.prompt, model: task.model,
      parameters: workParameters(task.parameters), createdAt: workDate(task.createdAt),
      loadBlob: async () => checkedMediaBlob(await fetchImageBlob(filename, { ...imageOptions, variant: "original" }), "image"),
    });
  });
}

const mediaError = (code, message) => Object.assign(new Error(message), { code });
const remoteReadFailed = () => mediaError("LOCAL_MEDIA_FETCH_FAILED", "未能读取媒体原文件。请检查网络后重试；外部服务若限制跨域读取，可在原任务中打开下载链接。");

export async function checkedMediaBlob(blob, kind) {
  const b = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const type = detectLocalWorkMime(kind, b, blob.type);
  if (!type) throw mediaError("LOCAL_MEDIA_INVALID", "下载结果与预期的媒体文件格式不符。");
  return blob.type === type ? blob : blob.slice(0, blob.size, type);
}

export async function readWorkMedia(kind, urls) {
  let lastError = remoteReadFailed();
  for (const raw of new Set(urls.filter(Boolean))) {
    let target;
    try { target = new URL(raw); } catch { continue; }
    if (target.protocol !== "https:" || target.username || target.password) continue;
    const controller = new AbortController();
    let timer;
    const progress = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), 120000); };
    progress();
    try {
      const response = await fetch(target.href, { credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal });
      if (!response.ok || !response.body) throw remoteReadFailed();
      // Let the browser spool large files; the timer measures a stall, not the
      // total transfer time. Browsers without TransformStream still read the file.
      let file = response;
      if (typeof TransformStream === "function") {
        const stream = response.body.pipeThrough(new TransformStream({
          transform(chunk, sink) { progress(); sink.enqueue(chunk); },
        }));
        file = new Response(stream, {headers:response.headers});
        progress();
      } else clearTimeout(timer);
      return await checkedMediaBlob(await file.blob(), kind);
    } catch (error) {
      lastError = error instanceof TypeError || error.name === "AbortError" ? remoteReadFailed() : error;
    } finally { clearTimeout(timer); controller.abort(); }
  }
  throw lastError;
}

// The media picker also refreshes already-completed jobs when browsing history.
// Only a real transition from an observed nonterminal job is a fresh delivery.
export function isHistoricalMediaQuery(previousJob) {
  return !["submitting", "submitted", "pending", "processing", "unknown", "submission_unknown"].includes(previousJob?.status);
}

export function captureDeliveredMedia(owner, kind, data, submitted, historical = false) {
  const job = data?.job;
  if (!job?.request_id || job.status !== "completed" || (kind === "video" && job.operation !== "generate")) return;
  if (historical && !(new Date(job.created_at).getTime() > 0)) return;
  const metadata = data.creation || {};
  const prompt = submitted?.prompt || metadata.prompt || "";
  const parameters = workParameters({ ...workParameters(job), ...metadata.parameters, ...submitted?.parameters });
  const model = submitted?.model || job.model;
  const items = kind === "audio" ? data.tracks : data.videos;
  (items || []).forEach((item, index) => {
    const number = kind === "audio" ? item.audio_index || index + 1 : index + 1;
    const wantsWav = kind === "audio" && parameters.audio_format === "wav";
    const urls = kind === "audio" ? (wantsWav ? [item.wav_url, item.audio_url] : [item.audio_url, item.wav_url]) : [item.url, ...(item.download_urls || [])];
    if (!urls.some(Boolean)) return;
    const title = workTitle(item.title || prompt, kind === "audio" ? "生成音乐" : "生成视频");
    void queueLocalWork(owner, { id: `${kind}:${job.request_id}:${number}`, kind, title, prompt, model, parameters, historical,
      createdAt: workDate(job.created_at), filename: title + "-" + number + (kind === "audio" ? (wantsWav ? ".wav" : ".mp3") : ".mp4"),
      loadBlob: () => readWorkMedia(kind, urls),
    });
  });
}
