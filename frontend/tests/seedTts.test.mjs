import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_AUDIO_MODEL, getAudioModel, SEED_TTS_MODEL as tts } from "../src/lib/audioModels.js";
import { buildSeedAudioRequest, defaultSeedAudio, fetchSeedAudioQuote, seedAudioApi, seedAudioPendingIds } from "../src/lib/seedAudio.js";
import { audioTaskLabel } from "../src/lib/mediaCenter.js";
import { speechLanguages, speechLanguageGroups } from "../src/lib/seedTtsLanguages.js";

const form = { ...defaultSeedAudio("tts", tts), prompt: " 你好，世界！ " };

test("speech keeps every distinct synthesis language and dialect code, including regional casing", () => {
  assert.equal(speechLanguages.length, 120);
  assert.equal(new Set(speechLanguages.map(option => option.id)).size, 120);
  assert.equal(speechLanguages[0].id, "auto");
  for (const { id, group, name, searchText } of speechLanguages) {
    assert.ok(id === "auto" || speechLanguageGroups.includes(group));
    assert.ok(name && searchText.includes(name) && searchText.includes(id.toLowerCase()));
    assert.equal(buildSeedAudioRequest({ ...form, language_code: id }).parameters.language_code, id);
  }
  const labels = Object.fromEntries(speechLanguages.map(option => [option.id, option.displayName]));
  assert.equal(labels.yue, "粤语");
  assert.equal(labels["zh-CN-x-minnan"], "闽南语");
  assert.equal(labels["en-GB"], "英语（英国）");
  assert.equal(labels["es-MX"], "西班牙语（墨西哥）");
  for (const id of ["pt-PT", "en-US", "zh-CN", "0", 1, {}, [], "constructor"]) {
    assert.throws(() => buildSeedAudioRequest({ ...form, language_code: id }), /语言/);
  }
});

test("speech stays separate from reference and time-based generation", () => {
  assert.equal(DEFAULT_AUDIO_MODEL, "seed-audio-1.5");
  assert.equal(getAudioModel(tts).platformOnly, true);
  assert.equal(defaultSeedAudio("reference", tts).mode, "tts");
  assert.equal(audioTaskLabel({ task_type: "tts" }), "语音合成");
  const request = buildSeedAudioRequest({ ...form, watermark: true, include: ["video_url"], speed: 1.5 });
  assert.deepEqual(request, { parameters: { model: tts, prompt: "你好，世界！",
    voice_id: "multi_female_tuanzi_v3_uranus_bigtts", language_code: "auto", speed: 1.5, volume: 1 } });
  assert.throws(() => buildSeedAudioRequest(form, [{kind:"audio"}]));
  assert.throws(() => buildSeedAudioRequest({...form, speed:2.1}));
  assert.throws(() => buildSeedAudioRequest({...form, volume:0.4}));
  assert.throws(() => buildSeedAudioRequest({...form, prompt:"   "}));
  assert.throws(() => buildSeedAudioRequest({...form, prompt:"你".repeat(10001)}));
  assert.ok(buildSeedAudioRequest({...form, prompt:"🌊".repeat(10000)}));
});

test("a speech quote must have billable characters, and a personal key must never be sent", async t => {
  const request = buildSeedAudioRequest(form);
  const quote = { characters:10, reserved_credits:0.5 };
  const fetchMock = t.mock.method(globalThis, "fetch", async (path, options) => {
    assert.equal(path, "/api/seed-audio/quote");
    assert.equal(options.headers.get("X-Billing-Mode"), "platform");
    assert.equal(options.headers.has("X-Music-Api-Key"), false);
    return Response.json({quote});
  });
  assert.deepEqual(await fetchSeedAudioQuote(request), quote);
  await assert.rejects(seedAudioApi("/generations", {mode:"own_key", body:request}), /平台积分/);
  assert.equal(fetchMock.mock.callCount(), 1);
  fetchMock.mock.mockImplementation(async () => Response.json({quote:{estimated_duration_ms:2000,reserved_credits:1}}));
  await assert.rejects(fetchSeedAudioQuote(request), /报价/);
});

test("a reloaded in-flight speech job can be queried by its local request id", () => {
  assert.deepEqual(seedAudioPendingIds([
    {request_id:"inflight", model:tts, status:"submitting"},
    {request_id:"pending", model:DEFAULT_AUDIO_MODEL, status:"submitting"},
    {request_id:"done", model:tts, status:"completed"},
  ]), ["inflight"]);
});
