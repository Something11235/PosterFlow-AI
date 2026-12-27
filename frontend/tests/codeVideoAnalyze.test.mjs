import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTrack } from "../src/lib/codeVideo/analyze.js";

function clickTrack({ bpm, start, seconds = 12, rate = 16000, level = 0.9, stereo = false }) {
  const samples = new Float32Array(Math.round(seconds * rate));
  for (let time = start; time < seconds; time += 60 / bpm) {
    const index = Math.round(time * rate);
    for (let i = 0; i < rate * 0.03; i++) {
      samples[index + i] = level * Math.sin(2 * Math.PI * 900 * i / rate) * Math.exp(-160 * i / rate);
    }
  }
  const right = stereo && samples.map(x => -x);
  return {
    duration: samples.length / rate, length: samples.length, sampleRate: rate, numberOfChannels: stereo ? 2 : 1,
    getChannelData: ch => ch === 0 ? samples : right,
  };
}

test("code video beat analysis follows clicks, silent introductions and opposite stereo polarities", () => {
  for (const bpm of [60, 86, 120, 128, 153, 180]) {
    const start = 0.17 + 2 * 60 / bpm;
    const result = analyzeTrack(clickTrack({ bpm, start, seconds: 12.347, stereo: true }));
    assert.equal(result.seconds, 12.35);
    assert.equal(result.bpm, bpm);
    assert.ok(result.offset >= 0 && result.offset < 60 / bpm);
    assert.ok(Math.abs(result.offset - 0.17) <= 0.015);
    assert.ok(result.accents.length > 0 && result.accents.length <= 16);
    for (const [i, at] of result.accents.entries()) {
      if (i) assert.ok(at > result.accents[i - 1]);
      const beat = (at - start) * bpm / 60;
      assert.ok(Math.abs(beat - Math.round(beat)) < 0.04);
    }
  }
});

test("quiet and silent tracks use predictable defaults", () => {
  for (const level of [0, 0.00001]) {
    const audio = clickTrack({ bpm: 90, start: 0.21, level, seconds: 8 });
    assert.deepEqual(analyzeTrack(audio), { seconds: 8, bpm: 120, offset: 0, accents: [] });
  }
});

test("alternating strong and soft beats do not halve the tempo", () => {
  const audio = clickTrack({ bpm: 120, start: 0, seconds: 60, rate: 8000 });
  const channel = audio.getChannelData(0);
  for (let i = 0; i < channel.length; i++) {
    if (i % audio.sampleRate >= audio.sampleRate / 2) channel[i] *= 0.55;
  }
  assert.equal(analyzeTrack(audio).bpm, 120);
});

test("long music retains its duration but only the first two minutes supply accents", () => {
  const audio = clickTrack({ bpm: 112, start: 0.11, rate: 8000, seconds: 134.852 });
  const result = analyzeTrack(audio);
  assert.equal(result.seconds, 134.85);
  assert.equal(result.bpm, 112);
  assert.equal(result.accents.length, 16);
  assert.ok(result.accents.at(-1) < 120 && result.accents.at(-1) > 110);
});
