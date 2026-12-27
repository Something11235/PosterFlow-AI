import test from "node:test";
import assert from "node:assert/strict";
import { prepareCloneSample } from "../src/lib/cloneSample.js";

const sample = new File(["audio"], "sample.m4a", {type:"audio/mp4"});

function decoder(t, decodeAudioData) {
  const previous = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = class {
    constructor(channels, frames, rate) {
      assert.equal(rate, 24000);
      this.decodeAudioData = decodeAudioData;
    }
  };
  t.after(() => {
    if (previous) globalThis.OfflineAudioContext = previous;
    else delete globalThis.OfflineAudioContext;
  });
}

test("10s of stereo audio becomes a mono little-endian 24 kHz PCM16 WAV", async t => {
  const length = 240000;
  const left = new Float32Array(length), right = new Float32Array(length);
  left.set([1, 1, -1, 2, -2]);
  right.set([-1, 0, 0, 1, -1]);
  decoder(t, async data => {
    assert.equal(data.byteLength, sample.size);
    return {sampleRate:24000, numberOfChannels:2, length, getChannelData:i => [left,right][i]};
  });
  const wav = await prepareCloneSample(sample);
  assert.equal(wav.type, "audio/wav");
  assert.equal(wav.size, 44 + 2 * length);
  const data = new DataView(await wav.arrayBuffer());
  const ascii = (start, end) => new TextDecoder().decode(data.buffer.slice(start, end));
  assert.equal(ascii(0,4), "RIFF");
  assert.equal(ascii(8,16), "WAVEfmt ");
  assert.equal(ascii(36,40), "data");
  assert.deepEqual([4,16,24,28,40].map(i=>data.getUint32(i,true)), [wav.size-8,16,24000,48000,length*2]);
  assert.deepEqual([20,22,32,34].map(i=>data.getUint16(i,true)), [1,1,2,16]);
  assert.deepEqual([44,46,48,50,52].map(i=>data.getInt16(i,true)), [0,16384,-16384,32767,-32768]);
});

test("accepts 60s and rejects samples that exceed either duration boundary by one frame", async t => {
  let length = 60 * 24000;
  decoder(t, async () => ({sampleRate:24000, numberOfChannels:1, length, getChannelData:() => new Float32Array(length)}));
  assert.equal((await prepareCloneSample(sample)).size, 44 + length * 2);
  for (length of [239999, 1440001]) await assert.rejects(prepareCloneSample(sample), /10 至 60 秒/);
});

test("empty and oversized files never reach the decoder, corrupted audio has an actionable error", async t => {
  let calls = 0;
  decoder(t, async () => { calls++; throw new Error("decode error"); });
  await assert.rejects(prepareCloneSample(new Blob()), /非空/);
  await assert.rejects(prepareCloneSample(new Blob([new Uint8Array(10 * 1024 * 1024 + 1)])), /10 MB/);
  assert.equal(calls, 0);
  await assert.rejects(prepareCloneSample(sample), /WAV、MP3/);
  assert.equal(calls, 1);
});
