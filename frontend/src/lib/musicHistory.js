import { defaultFlow, defaultSuno, FLOW_VERSIONS, SUNO_VERSIONS } from "./music.js";

const fields = new Set(["model", "version", "parameter_format", "custom", "instrumental", "prompt", "sound_prompt", "lyrics", "title", "style", "negative_tags", "operation", "strength"]);
export function cleanMusicHistoryParameters(parameters) {
  if (!parameters || typeof parameters !== "object" || Array.isArray(parameters)) return {};
  return Object.fromEntries(Object.entries(parameters).filter(([key, value]) => fields.has(key) &&
    (typeof value === "boolean" || (typeof value === "string" && Array.from(value).length <= 6000))));
}

const labels = [["title", "标题"], ["prompt", "描述或歌词"], ["sound_prompt", "音乐描述"], ["lyrics", "歌词"], ["style", "风格"], ["negative_tags", "排除风格"]];
export function musicHistorySnapshot(parameters) {
  const clean = cleanMusicHistoryParameters(parameters);
  const operation = { inspo: "参考音频创作", upload_cover: "音频改编", flow_cover: "Flow 音频改编" }[clean.operation];
  return { kind: "music", parameters: clean, prompt: [operation, ...labels.filter(([key]) => clean[key]).map(([key, label]) => `${label}：${clean[key]}`)].filter(Boolean).join("\n\n") || "纯音乐" };
}

// Legacy local works saved the combined description instead of individual text
// fields. Decode only our own labelled format and leave plain descriptions alone.
export function musicSnapshotFields(text) {
  const values = {};
  let previous;
  for (const part of text.split("\n\n")) {
    const field = labels.find(([, label]) => part.startsWith(label + "："));
    if (field && !Object.hasOwn(values, field[0])) {
      previous = field[0];
      values[previous] = part.slice(field[1].length + 1);
    } else if (previous) values[previous] += "\n\n" + part;
    else if (!["参考音频创作", "音频改编", "Flow 音频改编"].includes(part)) return {};
  }
  return values;
}

export function restoreMusicHistory(item) {
  const parameters = cleanMusicHistoryParameters(item?.parameters);
  const flow = parameters.model === "flowmusic" || parameters.parameter_format === "flowmusic";
  const base = flow ? defaultFlow() : defaultSuno();
  const versions = flow ? FLOW_VERSIONS.map(v => v.value) : SUNO_VERSIONS;
  // Restore the text and basic form values; provider endpoints and keys never
  // enter history. Custom provider models require the user to select them again.
  return { ...base, ...parameters, model: base.model,
    version: versions.includes(parameters.version) ? parameters.version : base.version };
}

export function restoreCommunityMusic(entry) {
  const parameters = entry?.parameters || {};
  const result = restoreMusicHistory({parameters});
  // In published jobs these optional controls are present only when recorded.
  // Never carry over a provider endpoint, API key or reference recording.
  const advanced = ['length','bpm','seed','duration','auto_lyrics','style_weight','weirdness_constraint',
    'audio_weight','vocal_gender','variety','audio_format'];
  for (const key of advanced) {
    const value = parameters[key];
    if (Object.hasOwn(result,key) && ['number','string','boolean'].includes(typeof value)) result[key] = value;
  }
  if (!(parameters.model === 'suno' || parameters.model === 'flowmusic') && entry?.prompt) {
    result.prompt = entry.prompt;
  }
  return result;
}
