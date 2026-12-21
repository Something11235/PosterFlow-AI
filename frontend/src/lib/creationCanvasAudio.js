import { acceptPauseResponse } from "./modelBadges.js";
import { incomingNodes, needsFrameUpdate } from "../components/creationCanvasLayout.js";
import { canvasInputSource, canvasInputInfo, readCanvasMediaDuration, readCanvasReference } from "./creationCanvasMedia.js";
import { getCanvasAsset } from "./creationCanvasProject.js";
import { DEFAULT_AUDIO_MODEL, getAudioModel, SEED_TTS_MODEL } from "./audioModels.js";
import {
  buildSeedAudioRequest, defaultSeedAudio, fetchSeedAudioQuote, isDefaultSeedAudioRoute, seedAudioAccess, seedAudioApi,
  seedAudioConnectionScope, seedAudioOutputs, uploadSeedAudioReference,
} from "./seedAudio.js";

export function canvasAudioValues(node) {
  if (node.type === "tts") {
    return { ...defaultSeedAudio("tts", SEED_TTS_MODEL), ...node.audioValues, model:SEED_TTS_MODEL, mode:"tts" };
  }
  const model = node.audioValues?.model || node.model || DEFAULT_AUDIO_MODEL;
  return { ...defaultSeedAudio(node.audioValues?.mode, model), ...node.audioValues, model };
}

export function canvasAudioModelName(id) {
  return getAudioModel(id)?.name || id;
}

export function canvasAudioInputs(project, node) {
  const incoming = incomingNodes(project, node.id);
  const values = canvasAudioValues(node);
  const text = incoming.filter(input => input.type === "prompt").map(input => input.text?.trim());
  const prompt = [...text, values.prompt?.trim()].filter(Boolean).join("\n");
  const media = incoming.filter(input => input.type !== "prompt");
  const connected = [], connectedKeys = [], unavailable = [], missingDurations = [], durationKeys = [], sources = [];
  function withDuration(ref, key, assetId, url) {
    if (!["audio", "video"].includes(ref.kind) || ref.duration_receipt || /^(speaker|file):\/\//.test(ref.url)) return ref;
    durationKeys.push(key);
    const duration = node.audioMeasured?.[key] || ref.duration_ms;
    if (Number.isSafeInteger(duration) && duration > 0) return { ...ref, duration_ms: duration };
    missingDurations.push({ key, kind: ref.kind, assetId, url, name: ref.name });
    return ref;
  }
  for (const input of media) {
    const info = canvasInputInfo(input);
    const source = canvasInputSource(input);
    const stale = needsFrameUpdate(project, input);
    const key = JSON.stringify([input.id, input.run?.requestId, input.outputIndex, source?.url || source?.assetId, info.kind]);
    sources.push([key, input.run?.status, stale]);
    if ((!source?.assetId && !httpsUrl(source?.url)) || (["audio","tts","image","video"].includes(input.type) && input.run?.status !== "completed") || stale) {
      unavailable.push(input.title);
      continue;
    }
    // Local-only files have no provider URL until upload. Their stable temporary
    // address is used only to associate the measured duration with the draft quote.
    const url = input.type === "tts" && source.assetId ? "" : httpsUrl(source.url);
    connectedKeys.push(key);
    connected.push(withDuration({ ...info, url: url || "https://canvas.invalid/" + encodeURIComponent(source.assetId), name: input.title + " · " + info.name,
      ...(url && source.duration_receipt && { duration_receipt: source.duration_receipt }) },
      key, source.assetId, url));
  }
  const direct = (node.audioReferences || []).map(ref => withDuration(ref, JSON.stringify([ref.kind, ref.url]), null, ref.url));
  const references = [...connected, ...direct];
  const hasVideo = references.some(ref => ref.kind === "video");
  return { values: { ...values, prompt }, media, connected, connectedKeys, direct, references, unavailable,
    missingDurations: missingDurations.filter(ref => !hasVideo || ref.kind === "video"), durationKeys,
    signature: JSON.stringify([values, prompt, sources, references]) };
}

export async function probeCanvasAudioDuration(owner, projectId, input, signal) {
  const blob = input.assetId ? await getCanvasAsset(owner, projectId, input.assetId) : null;
  return readCanvasMediaDuration({ blob, url: input.url }, input.kind, signal);
}

function httpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

export function canvasAudioResult(data) {
  const job = data?.job || {};
  const billing = { ...(job.billing_status && { billingStatus: job.billing_status }),
    ...(job.charged_credits != null && Number.isFinite(Number(job.charged_credits)) && { chargedCredits: Number(job.charged_credits) }) };
  if (job.status === "failed") return { ...billing, status: "failed", message: job.failure_reason || job.error_message || job.message || "音频任务未完成。" };
  if (job.status === "completed") {
    const result = data.result || job.result || {};
    const outputs = seedAudioOutputs(result).flatMap((item, index) => {
      const url = httpsUrl(item.url);
      if (!url || !["audio", "video", "subtitle"].includes(item.kind)) return [];
      const format = String(item.format === "ogg_opus" ? "ogg" : item.format || "").toLowerCase();
      const ext = new URL(url).pathname.match(/\.(mp3|wav|pcm|ogg|flac|aac|m4a|mp4|mov|webm|srt|vtt|ass|lrc|jsonl?)$/i)?.[1]
        || (/^[a-z0-9]{1,6}$/.test(format) && format) || { audio: "mp3", video: "mp4", subtitle: "srt" }[item.kind];
      const label = item.label || { audio: "音轨", video: "视频", subtitle: "字幕" }[item.kind];
      return [{ kind: item.kind, label, url, name: String(index + 1) + "-" + label + "." + ext }];
    });
    if (outputs.length) return { ...billing, status: "completed", outputs, duration_ms: result.duration_ms, message: job.model === SEED_TTS_MODEL ? "语音已合成。" : "音频任务已完成。" };
    if (data.warning?.includes("过期")) return { ...billing, status: "completed", message: data.warning };
    return { ...billing, status: "pending", message: data.warning || "服务已完成，正在查询原任务的结果文件。" };
  }
  return { status: "pending", message: ["submission_unknown", "submitting"].includes(job.status)
    ? "提交状态待确认，保留原编号查询。" : "正在制作音频，刷新后会继续查询。" };
}

export function canvasAudioRecoveryMessage(run, connection) {
  if (run.billingMode !== "own_key") return "";
  if (connection.mode !== "own_key" || !seedAudioAccess(connection).ready) return "请在音频服务设置中恢复原任务使用的自带 Key 和服务配置。";
  if (run.connectionScope ? run.connectionScope !== seedAudioConnectionScope(connection) : !isDefaultSeedAudioRoute(connection)) {
    return run.connectionScope ? "请切回创建任务时的音频服务、查询地址、鉴权方式和 API Key 后查询。"
      : "此任务使用旧版音频连接，请恢复原来的服务和 API Key 后查询。";
  }
  return "";
}

export async function queryCanvasAudio(run, connection) {
  const message = canvasAudioRecoveryMessage(run, connection);
  if (message) return { status: "pending", message, connectionMismatch: true };
  const original = run.billingMode === "own_key" ? connection : { mode: "platform", authHeaders: connection.authHeaders };
  try {
    return canvasAudioResult(await seedAudioApi("/tasks/" + encodeURIComponent(run.requestId), original));
  } catch (error) {
    return { status: "pending", message: error.status === 404 ? "未找到该编号，请核对原账号和 API Key 后查询。" : error.message || "音频状态暂时无法查询。" };
  }
}

export async function submitCanvasAudio({ owner, project, node, requestId, connection, expectedCredits, beforeDispatch }) {
  let dispatched = false;
  try {
    const { values, media, direct, connected, connectedKeys, unavailable } = canvasAudioInputs(project, node);
    if (values.model === SEED_TTS_MODEL) {
      if (connection.mode !== "platform") throw new Error("语音合成仅支持平台积分。");
      if (node.type !== "tts" || media.length || direct.length) throw new Error("请使用独立的语音合成节点，仅连接提示词。");
    }
    if (unavailable.length) throw new Error("请先为「" + unavailable.join("、") + "」准备好素材。");
    const references = [];
    const confirmedDurations = {};
    for (const [index, input] of media.entries()) {
      const ref = await readCanvasReference(owner, project.id, input, "audio");
      // Pass completed video/audio URLs directly, including videos from CDNs
      // that permit playback but do not permit a cross-origin browser fetch.
      const duration = connected[index].duration_ms;
      if (ref.url) references.push({ ...connected[index], name: ref.name, url: ref.url });
      else {
        const file = new File([ref.blob], ref.name, { type: ref.blob.type });
        const uploaded = await uploadSeedAudioReference(file, { ...connection, kind: ref.kind });
        if (Number.isSafeInteger(uploaded.duration_ms) && uploaded.duration_ms > 0 && uploaded.duration_ms !== duration) {
          confirmedDurations[connectedKeys[index]] = uploaded.duration_ms;
        }
        references.push({ ...uploaded, duration_ms: uploaded.duration_ms || duration });
      }
    }
    const body = buildSeedAudioRequest(values, [...references, ...direct]);
    if (connection.mode === "platform") {
      const quote = await fetchSeedAudioQuote(body);
      if (!Number.isFinite(expectedCredits) || quote?.reserved_credits !== expectedCredits) {
        return { status: "failed", quoteChanged: true, confirmedDurations, message: "素材核验后的预留积分已变化，请核对新报价后再生成。" };
      }
      body.expected_reserved_credits = expectedCredits;
    }
    await beforeDispatch();
    dispatched = true;
    const data = await seedAudioApi("/generations", { ...connection, body: { request_id: requestId, ...body } });
    return canvasAudioResult(data);
  } catch (error) {
    if (dispatched) acceptPauseResponse(canvasAudioValues(node).model, connection.mode, error);
    const uncertain = dispatched && (error.submission_unknown || !error.status);
    return { status: uncertain ? "pending" : "failed", quoteChanged: error.code === "SEED_AUDIO_QUOTE_CHANGED", message: error.message || "音频提交状态待确认。" };
  }
}
