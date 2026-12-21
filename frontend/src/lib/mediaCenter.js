import { SEED_TTS_MODEL } from "./audioModels.js";
const operations = {
  music: { inspo: "参考音频创作", upload_cover: "音频改编", flow_cover: "音频改编" },
  audio: { tts: "语音合成", text: "文字配音", reference: "参考生成", "reference-video": "视频配声", separate: "音轨分离", dubbing: "视频翻配" },
};

export function audioTaskLabel(job) {
  if (job.model === SEED_TTS_MODEL) return "语音合成";
  return operations.audio[job.price_kind] || operations.audio[job.task_type] || "声音创作";
}

function title(type, job) {
  if (type === "audio") {
    const label = audioTaskLabel(job);
    if (job.model === SEED_TTS_MODEL && job.characters > 0) return label + " · " + job.characters + " 个计费字符";
    if (job.duration_ms > 0) return label + " · " + Math.ceil(job.duration_ms / 1000) + " 秒";
    return label;
  }
  if (type === "music") return operations.music[job.operation] || "音乐生成";
  if (job.operation === "asset_review") return "视频素材审核";
  return job.is_draft ? "视频样片" : "视频生成";
}

const finished = status => ["completed", "failed", "not_submitted"].includes(status);

// A GET for an individual task may finish before an older list request.
export function freshMediaJobs(current, incoming) {
  const terminal = new Set(current.filter(job => finished(job.status)).map(job => job.request_id));
  return incoming.filter(job => !terminal.has(job.request_id) || finished(job.status));
}

function mediaStatus(type, job, queryFailed) {
  if (job.billing_status === "awaiting_balance") return "unknown";
  if (job.status === "completed") return "completed";
  if (finished(job.status)) return "failed";
  if (queryFailed) return "unknown";
  if (job.status === "submitting" || ["submitted", "processing", "pending"].includes(job.status) && (job.provider_task_id || type === "audio")) return "running";
  return "unknown";
}

function failureReason(job) {
  const reason = job.failure_reason;
  if (typeof reason === "string" && reason.trim() && !/https?:|data:|bearer\s|sk-|api[_ -]?key|token=|[\w+/=-]{32}/i.test(reason)) {
    return reason.trim().slice(0, 120);
  }
  return job.status === "not_submitted" ? "请求未受理，请核对创作参数。" : "服务未返回可显示的原因，请在原任务中核对。";
}

// The task center never receives form values, service credentials or media URLs.
export function mediaRow(type, job, { mode, hasDraft, queryFailed }) {
  const status = mediaStatus(type, job, queryFailed);
  const custom = (job.billing_mode || mode) === "own_key";
  const review = job.operation === "asset_review";
  const canRetry = status === "failed" && !review && Boolean(hasDraft);
  let hint;
  if (job.billing_status === "awaiting_balance") hint = "请补足积分后查询原任务。";
  else if (status === "unknown") hint = "尚未确认结果，请查询原任务，避免重复生成。";
  else if (status === "failed" && !canRetry) hint = review ? "请返回视频创作重新选择审核素材。" : "当前会话没有原参数，请在创作页重新填写。";
  return {
    type, id: job.request_id, title: title(type, job), status, createdAt: job.created_at,
    model: job.model, billing: custom ? "custom" : "platform",
    refund: !custom && job.billing_status === "refunded" ? "refunded" : undefined,
    error: status === "failed" ? failureReason(job) : undefined,
    canQuery: job.status !== "submitting" && job.status !== "not_submitted", canRetry, hint,
  };
}

export function mediaActionBlock(row, job, mode, ready) {
  if (!["custom", "platform"].includes(row.billing)) return "无法确认原计费方式，请在原工作区查看。";
  const custom = row.billing === "custom";
  if (custom !== (mode === "own_key") || (job?.billing_mode && job.billing_mode !== mode)) {
    return custom ? "请先切换至原自定义服务，再打开这项任务。" : "请先切换至平台积分服务，再打开这项任务。";
  }
  if (!ready) return custom ? "请先应用原自定义服务的设置。" : "请先登录并完成账号验证。";
  // Only the server's list can confirm that this key/endpoint owns a saved ID.
  if (custom && !job) return "请等待原自定义服务的任务列表加载，未找到时请核对服务设置。";
  return "";
}
