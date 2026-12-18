import assert from "node:assert/strict";
import test from "node:test";
import { NANO_BANANA_3 } from "../src/lib/provider.js";
import { buildMusicParameters } from "../src/lib/music.js";
import { buildAudioOperationParameters } from "../src/lib/musicReferences.js";
import { musicHistorySnapshot } from "../src/lib/musicHistory.js";
import { buildVideoParameters, defaultVideoForModel } from "../src/lib/video.js";
import { VIDEO_MODELS } from "../src/lib/studioCatalog.js";
import { workParameters } from "../src/lib/localWorkMedia.js";
import { imageWorkDraft, videoWorkDraft, musicWorkDraft } from "../src/lib/workRecreation.js";

const platform = { mode: "platform" };
const local = { localWork: true, prompt: "春风", parameters: { key: "SECRET", endpoint: "SECRET", references: ["SECRET"] } };

test("image settings use only editor controls and keep the active service", () => {
  const entry = { ...local, model: NANO_BANANA_3,
    parameters: { ...local.parameters, size: "9:16", count: 2, resolution: "2K", reference_count: 1 } };
  const { settings, notice } = imageWorkDraft(entry, "seedream-5-5", { billingMode: "platform" });
  assert.deepEqual(settings, { model: NANO_BANANA_3, size: "portrait_9_16", count: 2, resolution: "2K", outputFormat: "png", customSize: null });
  assert.match(notice, /参考素材/);
  assert.equal(imageWorkDraft(entry, "private-model", { billingMode: "own_key" }).settings, undefined);
  assert.equal(imageWorkDraft({prompt: "旧提示词"}, "seedream-5-5", {}).settings, undefined);
  assert.match(imageWorkDraft({ ...entry, model: "seedream-5-0-lite" }, NANO_BANANA_3, {}).notice, /不匹配/);
});

test("unsupported image combinations are reduced before the user reviews the price", () => {
  const { settings, notice } = imageWorkDraft({ model: NANO_BANANA_3,
    parameters: { count: 4, resolution: "4K", output_format: "svg" } }, NANO_BANANA_3, {});
  assert.equal(settings.resolution, "2K");
  assert.equal(settings.count, 1);
  assert.match(notice, /不兼容/);
});

test("archive and history round-trip supported video models without service data", () => {
  for (const {id: model} of VIDEO_MODELS.filter(item => item.available)) {
    const values = { ...defaultVideoForModel(model), prompt: local.prompt };
    if ("seed" in values) values.seed = 0;
    if ("web_search" in values) values.web_search = true;
    if ("size" in values) values.size = "9:16";
    const parameters = buildVideoParameters(values);
    const work = { ...local, model, parameters: { ...local.parameters, ...workParameters(parameters) } };
    for (const entry of [work, { prompt: local.prompt, parameters }]) {
      const draft = videoWorkDraft(entry, platform);
      assert.deepEqual(buildVideoParameters(draft.values), parameters, model);
      assert(!JSON.stringify(draft).includes("SECRET"));
    }
  }
});

test("incompatible video parameters, missing sources and private services do not silently swap models", () => {
  const entry = { ...local, model: "seedance-2.5", parameters: { resolution: "2160p" } };
  assert.match(videoWorkDraft(entry, platform).notice, /不兼容/);
  const fallback = videoWorkDraft(entry, { mode: "own_key", model: "happywan" });
  assert.equal(fallback.values.model, "happywan");
  assert.equal(fallback.values.prompt, local.prompt);
  const { values, notice } = videoWorkDraft({ ...entry, localWork: false, parameters: { draft_request_id: "SECRET", link_url: "SECRET" } }, platform);
  assert.equal(values.workflow, "generate");
  assert.match(notice, /参考素材/);
  assert(!JSON.stringify(values).includes("SECRET"));
});

test("local Suno and Flow snapshots restore separate text roles and advanced options", () => {
  for (const parameters of [
    { model: "suno", version: "v6", custom: true, instrumental: false, title: "月光", prompt: "第一段\n\n第二段", style: "民谣", duration: 35, style_weight: 0 },
    { model: "flowmusic", version: "lyria-3.5", sound_prompt: "林间漫步", lyrics: "风起\n\n雨落", title: "微风", bpm: "93", length: 50 },
  ]) {
    const entry = musicHistorySnapshot(parameters);
    const work = { ...local, kind: "audio", model: parameters.model, prompt: entry.prompt,
      parameters: { ...local.parameters, ...workParameters(parameters) }};
    const draft = musicWorkDraft(work, platform);
    assert.deepEqual(buildMusicParameters(draft.values), parameters);
    assert(!JSON.stringify(draft).includes("SECRET"));
    const history = musicWorkDraft(entry, platform);
    assert.equal(history.values.prompt, parameters.prompt || "");
    assert.equal(history.values.lyrics, parameters.lyrics);
  }
});

test("instrumental music without lyrics does not insert title or style as a new lyric", () => {
  const params = { model: "suno", version: "v6", custom: true, instrumental: true, title: "雨", style: "打击乐" };
  const history = musicHistorySnapshot(params);
  const { values } = musicWorkDraft(history, platform);
  assert.deepEqual(buildMusicParameters(values), params);
  assert.equal(values.prompt, "");
});

test("untrusted local metadata cannot replace displayed text or alter the active music service", () => {
  const entry = { ...local, model: "suno", parameters: { version: "v6-mini", prompt: "SECRET", custom: "false", title: {}, tools: { some: "SECRET" } }};
  const { values } = musicWorkDraft(entry, { mode: "own_key", model: "suno", version: "v6" });
  assert.equal(values.version, "v6");
  assert.equal(values.prompt, local.prompt);
  assert.equal(values.custom, false);
  assert(!JSON.stringify(values).includes("SECRET"));
});

test("compatible custom music form uses the selected model and version, never backup credentials", () => {
  const profile = { mode: "own_key", model: "custom", custom_model: "my-flow", parameter_format: "flowmusic", custom_version: "v2", key: "SECRET" };
  const item = musicHistorySnapshot({ model: "my-flow", parameter_format: "flowmusic", version: "v1", lyrics: "旋律" });
  const { values } = musicWorkDraft(item, profile);
  assert.deepEqual(buildMusicParameters(values, { allowCustom: true }), { model: "my-flow", parameter_format: "flowmusic", version: "v2", lyrics: "旋律" });
  assert(!JSON.stringify(values).includes("SECRET"));
});

test("music cover retains controls but needs new uploads, private models stay private", () => {
  const parameters = { model: "flowmusic", version: "lyria-3-pro", prompt: "小调", strength: 0.9 };
  const snapshot = musicHistorySnapshot({ ...parameters, operation: "flow_cover" });
  const work = { ...local, model: parameters.model, prompt: snapshot.prompt, parameters: workParameters({ ...parameters, operation: "flow_cover" }) };
  const { values, notice } = musicWorkDraft(work, platform);
  assert.deepEqual(buildAudioOperationParameters(values, values.operation), parameters);
  assert.match(notice, /参考素材/);
  const fallback = musicWorkDraft(work, { mode: "own_key", model: "custom", custom_model: "private-model", key: "SECRET" });
  assert.equal(fallback.values.custom_model, "private-model");
  assert(!JSON.stringify(fallback).includes("SECRET"));
});
