import { generationFetch } from "./generationQueue.js";
import { userCredits } from "./credits.js";
import { textBalanceMessage, textChargeNote } from "./textBilling.js";
import { PPT_MODEL_NAMES } from "./pptProject.js";

export const ASSIST_MODEL_NAME = PPT_MODEL_NAMES["gpt-6.3-astra"];

const modelName = id => PPT_MODEL_NAMES[id] ?? id;

export function canvasTextReceipt({ model, requested_model, billing }) {
  const switched = requested_model && requested_model !== model;
  const label = model ? `回复模型 ${modelName(model)}${switched ? `（由 ${modelName(requested_model)} 自动切换）` : ""}` : "";
  const charged = userCredits(billing?.charged_credits, false, "");
  const cost = billing?.status === "refunded" ? "预留积分已退回" : charged && `实扣 ${charged} 积分`;
  return [label, cost].filter(Boolean).join(" · ");
}

export function canvasTextFailure(result, fallback = "AI 文本任务未完成。") {
  const reason = textBalanceMessage(result.error?.code || result.error_code || result.code) || result.error?.message || fallback;
  const charge = result.billing?.status === "refunded" && /已退|已释放|未扣/.test(reason) ? "" : textChargeNote(result.billing);
  return [reason, charge].filter(Boolean).join(" ");
}

// A long original remains local. Only the continuation is stored as the
// assistant result (up to 6000 characters), including after a status lookup.
export const ASSIST_MEDIA_INPUT = 32000;
export function prepareMediaAssist(input) {
  if (!["image", "video"].includes(input.kind) || input.action !== "complete" ||
      (input.maxLength && input.maxLength < 6000) || (input.text?.length || 0) < 3000) return input;
  return {...input, appendOnly:true};
}

export function assembledTextReply(input, data) {
  if (!input?.appendOnly || input.action !== "complete" || data.status !== "succeeded" || !data.prompt?.trim()) return data;
  return {...data, prompt:input.text + "\n" + data.prompt.trim()};
}

export function canvasTextPayload(input, requestId) {
  if (input.action === "image-analysis") {
    const payload = { request_id: requestId, mode: "reverse", image: input.image };
    if (input.reverseOptions) {
      const { focus, target, language, note, width, height } = input.reverseOptions;
      payload.options = { focus, target, language, note, width, height };
    }
    return payload;
  }
  if (input.action === "split") return {
    request_id: requestId, script: input.reviewedScript ?? input.script.trim(),
    ...(input.shot_count ? { shot_count: input.shot_count } : {}),
  };
  return {
    request_id: requestId, mode: input.action, target: input.kind, text: input.text || "",
    context: input.context || [input.title, input.description, input.camera].filter(Boolean).join("\n"),
    target_model: input.target_model || "",
    ...(input.appendOnly && { continuation_only: true }),
    ...(input.fieldLabel && { field_label: input.fieldLabel }),
    ...(input.maxLength && { max_length: input.maxLength }),
  };
}

export async function fetchCanvasText(headers, task, submit = false, signal) {
  const action = task.input?.action;
  const route = action === "image-analysis" ? action : action === "split" ? "storyboard" : "prompt";
  const path = submit ? route : "requests/" + encodeURIComponent(task.id);
  const res = await generationFetch("/api/canvas-ai/" + path, {
    method: submit ? "POST" : "GET", signal,
    headers: submit ? { ...headers, "Content-Type": "application/json" } : headers,
    body: submit ? JSON.stringify(canvasTextPayload(task.input, task.id)) : undefined,
    // Model failover can use the full 300-second function window. A status lookup only reads the stored row.
    cache: "no-store",
  }, submit ? 320000 : 20000);
  const data = await res.json().catch(() => null);
  if (data?.request_id === task.id && ["failed", "succeeded", "processing"].includes(data.status)) return assembledTextReply(task.input, data);
  const code = data?.error?.code || data?.code;
  if (["CANVAS_AI_BALANCE_EXHAUSTED", "CANVAS_AI_BUDGET_UNAVAILABLE"].includes(code) && (!data.request_id || data.request_id === task.id)) {
    return { request_id: task.id, status: "failed", error: { code }, billing: data.billing };
  }
  const error = new Error(textBalanceMessage(code) || data?.error?.message || data?.message || "暂时无法查询 AI 任务。");
  error.code = code;
  error.status = res.status;
  error.notSubmitted = data?.submission === "not_submitted" || error.code === "MODEL_PAUSED" || error.code === "INSUFFICIENT_CREDITS";
  throw error;
}

export function finishCanvasText(project, task, result) {
  if (project.textRequest?.id !== task.id || result.request_id !== task.id || result.status === "processing") return project;
  if (result.status === "failed") {
    return { ...project, textRequest: null, textError: canvasTextFailure(result) };
  }
  if (result.status !== "succeeded" || (task.input.action === "split" ? !result.shots?.length : !result.prompt?.trim())) {
    throw new Error("AI 结果不完整，请查询原任务。");
  }
  return { ...project, textRequest: null, textError: "",
    textProposal: { id: task.id, input: task.input, model: result.model, requested_model: result.requested_model, billing: result.billing,
      ...(task.input.action === "split" ? { shots: result.shots } : { text: result.prompt }) } };
}
