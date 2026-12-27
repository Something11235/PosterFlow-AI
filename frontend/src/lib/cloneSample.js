const SAMPLE_RATE = 24000;
const MAX_BYTES = 10 * 1024 * 1024;

function encodeMonoWav(audio) {
  const channels = Array.from({length: audio.numberOfChannels}, (_, i) => audio.getChannelData(i));
  const bytes = new Uint8Array(44 + audio.length * 2);
  const view = new DataView(bytes.buffer);
  const text = new TextEncoder();
  bytes.set(text.encode("RIFF"));
  view.setUint32(4, bytes.length - 8, true);
  bytes.set(text.encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(text.encode("data"), 36);
  view.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < audio.length; i++) {
    let sum = 0;
    for (const channel of channels) sum += channel[i];
    const value = Math.max(-1, Math.min(1, sum / channels.length));
    view.setInt16(44 + i * 2, Math.round(value * (value < 0 ? 32768 : 32767)), true);
  }
  return new Blob([bytes], {type: "audio/wav"});
}

export async function prepareCloneSample(file) {
  if (!file?.size || typeof file.arrayBuffer !== "function") throw new Error("请选择非空的音频文件。");
  if (file.size > MAX_BYTES) throw new Error("原始音频不能超过 10 MB，请剪短后重试。");

  // decodeAudioData resamples into the context's sample rate. Offline decoding
  // doesn't need a playback device or touch the microphone.
  const Offline = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
  const Live = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Offline && !Live) throw new Error("当前浏览器不支持本地音频转换，请换用新版浏览器。");
  let context, audio;
  try {
    context = Offline ? new Offline(1, 1, SAMPLE_RATE) : new Live({sampleRate: SAMPLE_RATE});
    audio = await context.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error("无法读取这段音频，请检查文件是否完整，或转成 WAV、MP3 后重试。");
  } finally {
    if (context?.close) await context.close().catch(() => {});
  }
  if (audio.sampleRate !== SAMPLE_RATE) throw new Error("当前浏览器无法转换为 24 kHz 音频，请换用新版浏览器。");
  if (audio.length < SAMPLE_RATE * 10 || audio.length > SAMPLE_RATE * 60) {
    throw new Error("请选择 10 至 60 秒的音频作为音色样本。");
  }
  return encodeMonoWav(audio);
}
