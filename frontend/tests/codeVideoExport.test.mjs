import assert from "node:assert/strict";
import test from "node:test";
import { exportVideo } from "../src/lib/codeVideo/export.js";
import { makeSoundtrack } from "../src/lib/codeVideo/soundtrack.js";

class BufferFixture {
  constructor({ numberOfChannels, length, sampleRate }) {
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(index) { return this.channels[index]; }
}

test("the code video score is repeatable, audible, stereo and fades without clipping", t => {
  const original = globalThis.AudioBuffer;
  globalThis.AudioBuffer = BufferFixture;
  t.after(() => {
    if (original) globalThis.AudioBuffer = original;
    else delete globalThis.AudioBuffer;
  });
  const cue = { duration: 5, bpm: 120 };
  const score = makeSoundtrack(cue);
  assert.equal(score.sampleRate, 48000);
  assert.equal(score.length, 48000 * cue.duration);
  assert.equal(score.channels.length, 2);
  assert.deepEqual(score.channels, makeSoundtrack(cue).channels);
  assert.ok(score.channels[0].some((value, i) => Math.abs(score.channels[1][i] - value) > 0.1));
  for (const data of score.channels) {
    assert.ok(data.every(value => Math.abs(value) < 1));
    assert.ok(data.some(value => value > 0.5));
    assert.equal(Math.abs(data[0]), 0);
    assert.equal(Math.abs(data.at(-1)), 0);
  }
  const slow = makeSoundtrack({ ...cue, bpm: 60 }).getChannelData(0);
  assert.ok(slow.some((value, i) => Math.abs(value - score.channels[0][i]) > 0.3));
});

test("invalid or aborted code video exports never start drawing", async () => {
  const ctl = new AbortController();
  const options = { width: 1920, height: 1080, fps: 30, duration: 12, frame: () => assert.fail() };
  for (const invalid of [{ width: 1921 }, { height: 721 }, { duration: Infinity }, { fps: 0 }]) {
    await assert.rejects(exportVideo({ ...options, ...invalid }), /导出参数/);
  }
  ctl.abort();
  await assert.rejects(exportVideo({ ...options, signal: ctl.signal }), { name: "AbortError" });
  assert.throws(() => makeSoundtrack({ duration: 121, bpm: 120 }), /配乐时长/);
  assert.throws(() => makeSoundtrack({ duration: 12, bpm: NaN }), /节拍/);
});
