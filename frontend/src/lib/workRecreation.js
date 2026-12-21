import { restoreCommunityImage } from "./communityImage.js";
import { workParameters } from "./localWorkMedia.js";
import { buildMusicParameters, musicFromProfile, musicModelConfig } from "./music.js";
import { musicHistorySnapshot, musicSnapshotFields, restoreCommunityMusic } from "./musicHistory.js";
import { buildAudioOperationParameters, musicOperations } from "./musicReferences.js";
import { defaultSeedance25 } from "./seedance25.js";
import { buildVideoParameters, defaultVideoForModel, restoreCommunityVideo } from "./video.js";

const unavailable = "原模型与当前服务不匹配，已填入文字，请重新确认模型与参数。";
const missing = "原参数未记录，已填入文字，请核对后生成。";
const partial = "部分参数不兼容，已保留文字，请重新核对设置。";
const ready = "已恢复创作设置，请核对模型和费用后生成。";
const references = "已填入创作设置，请重新添加参考素材后生成。";

// Imported backups can contain arbitrary JSON. Apply the capture allowlist
// again before decoding editor-specific values. Trust only the visible prompt.
const switches = new Set(["mj_hd", "mj_tile", "mj_raw", "generate_audio", "return_last_frame", "nsfw_check", "watermark", "draft",
  "is_draft", "audio", "custom", "instrumental", "auto_lyrics", "web_search"]);
function recordedControls(entry) {
  if (!entry.localWork) return entry.parameters || {};
  const values = workParameters({ ...entry.parameters, tools: null });
  for (const [name, value] of Object.entries(values)) {
    if (switches.has(name) !== (typeof value === "boolean")) delete values[name];
  }
  return values;
}

export function imageWorkDraft(entry, currentModel, service) {
  const p = recordedControls(entry);
  const model = entry.model || p.model;
  if (!model) return { notice: missing };
  if (service.billingMode === "own_key" && model !== currentModel) return { notice: unavailable };
  const settings = restoreCommunityImage({ kind: "prompt", model, parameters: p }, currentModel, service);
  if (settings.model !== model) return { notice: unavailable };
  if (settings.outputFormat === "svg") {
    settings.count = 1;
    if (settings.resolution === "4K") settings.resolution = "2K";
  }
  const adjusted = ((p.size || p.aspect_ratio) && !settings.size) ||
    (p.count && p.count !== settings.count) || (p.resolution && p.resolution !== settings.resolution) ||
    (p.output_format && p.output_format !== settings.outputFormat);
  return { settings, notice: p.reference_count > 0 ? references : adjusted ? partial : Object.keys(p).length ? ready : missing };
}

export function videoWorkDraft(entry, profile) {
  const p = recordedControls(entry);
  const model = entry.model || p.model;
  const prompt = entry.prompt || p.prompt || "";
  const current = profile.mode === "own_key" && profile.model;
  if (!model || defaultVideoForModel(model).model !== model || (current && current !== model)) {
    const base = current && defaultVideoForModel(current).model === current ? defaultVideoForModel(current) : defaultSeedance25();
    return { values: { ...base, prompt }, notice: model ? unavailable : missing };
  }
  const values = restoreCommunityVideo({ parameters: {
    ...p, model, prompt, duration: p.duration ?? p.requested_duration,
    draft: p.draft ?? p.is_draft ?? (p.workflow === "draft"),
    web_search: p.web_search === true || (Array.isArray(p.tools) && p.tools.some(t => t?.type === "web_search")),
  } });
  try {
    buildVideoParameters(values);
  } catch {
    return { values: { ...defaultVideoForModel(model), prompt }, notice: partial };
  }
  const needsSource = p.reference_count > 0 || ['frame','reference'].includes(p.generation_type) || p.draft_request_id || p.continue_request_id || p.link_url ||
    ["edit", "extend", "image_to_video", "reference_to_video"].includes(p.omni_reference_task_type || p.task);
  return { values, notice: needsSource ? references : p.resolution ? ready : missing };
}

export function musicWorkDraft(entry, profile) {
  const p = recordedControls(entry);
  const model = entry.model || p.model;
  const text = entry.prompt || "";
  const fields = entry.localWork ? musicSnapshotFields(text) : {};
  const saved = musicFromProfile(profile);
  const fallback = notice => {
    const flow = saved.model === "flowmusic" || saved.parameter_format === "flowmusic";
    return { values: { ...saved, [flow ? "sound_prompt" : "prompt"]: text }, notice };
  };
  if (!model) return fallback(missing);
  // Re-open a custom model only if the user still has that exact model and
  // format selected. Its connection and version come from the active profile.
  const custom = saved.model === "custom" && model === saved.custom_model;
  const format = custom ? saved.parameter_format : model;
  if (!["suno", "flowmusic"].includes(format) || (p.parameter_format && p.parameter_format !== format) ||
      (!custom && profile.mode === "own_key" && model !== saved.model)) return fallback(unavailable);
  const parameters = { ...fields, ...p, model: format, parameter_format: format };
  if (!parameters.prompt && !parameters.sound_prompt && !parameters.lyrics && !Object.keys(fields).length && text !== musicHistorySnapshot(parameters).prompt) {
    const key = format === "flowmusic" && p.operation !== "flow_cover" ? "sound_prompt" : "prompt";
    parameters[key] = text;
  }
  const values = restoreCommunityMusic({ parameters });
  if (model === "flowmusic" && Number.isFinite(p.strength)) values.strength = String(p.strength);
  if (custom) Object.assign(values, musicModelConfig(saved));
  else if (profile.mode === "own_key") values.version = saved.version;
  const operation = values.operation || "generate";
  if (!musicOperations(values.model).includes(operation)) return fallback(partial);
  try {
    if (operation === "generate") buildMusicParameters(values, { allowCustom: custom });
    else buildAudioOperationParameters(values, operation);
  } catch {
    return fallback(partial);
  }
  const adjusted = custom ? (p.version || "") !== (saved.custom_version || "") : p.version !== values.version;
  return { values, notice: operation !== "generate" ? references : adjusted ? partial : ready };
}
