import {
  AudioBufferSource, BufferTarget, Mp4OutputFormat, Output, VideoSample, VideoSampleSource,
  WebMOutputFormat, canEncodeAudio, canEncodeVideo,
} from "mediabunny";

const sampleRate = 48000;
const audioOptions = { numberOfChannels: 2, sampleRate, bitrate: 192000 };

export async function encoding(options, hasSound) {
  if (await canEncodeVideo("avc", options)) {
    if (hasSound && !await canEncodeAudio("aac", audioOptions)) {
      // Some Chromium builds expose H.264 but ship without an AAC encoder.
      try {
        const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
        if (!await canEncodeAudio("aac", audioOptions)) registerAacEncoder();
      } catch { /* WebM with Opus is still usable offline. */ }
    }
    if (!hasSound || await canEncodeAudio("aac", audioOptions)) {
      return { video: "avc", audio: "aac", type: "video/mp4", format: new Mp4OutputFormat({ fastStart: "reserve" }) };
    }
  }
  if (!hasSound || await canEncodeAudio("opus", audioOptions)) {
    for (const video of ["vp9", "vp8"]) {
      if (await canEncodeVideo(video, options)) {
        return { video, audio: "opus", type: "video/webm", format: new WebMOutputFormat() };
      }
    }
  }
  throw new Error("当前浏览器无法编码此规格的视频。请降低分辨率或帧率，或使用新版 Chrome、Edge。");
}

async function prepareAudio(buffer, duration) {
  if (buffer.sampleRate === sampleRate && buffer.numberOfChannels === 2 && buffer.duration >= duration) {
    return buffer;
  }
  const mix = new OfflineAudioContext(2, duration * sampleRate, sampleRate);
  const source = mix.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(mix.destination);
  source.start(0);
  return mix.startRendering();
}

// Keep audio and video interleaved, without changing the buffer used by the preview.
function audioSecond(mix, second, duration) {
  const chunk = new AudioBuffer({ numberOfChannels: 2, sampleRate, length: sampleRate });
  for (let channel = 0; channel < 2; channel++) {
    const data = chunk.getChannelData(channel);
    mix.copyFromChannel(data, channel, second * sampleRate);
    if (second === duration - 1) {
      const fade = Math.round(sampleRate * 0.12);
      for (let i = 0; i < fade; i++) data[data.length - 1 - i] *= i / fade;
    }
  }
  return chunk;
}

// Use the project clock, never the refresh rate or the time it took to draw a frame.
export async function exportVideo({ width, height, duration, fps, audio, frame, signal, onProgress }) {
  signal?.throwIfAborted();
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 1920 && n % 2 === 0)
    || width * height > 1920 * 1080 || ![30, 60].includes(fps)
    || !Number.isInteger(duration) || duration <= 0 || duration > 120) {
    throw new Error("导出参数无效，请检查视频工程或更换导出规格。");
  }
  const frames = duration * fps;
  const bitrate = Math.max(2400000, Math.round(width * height * (fps === 60 ? 6.5 : 4.5)));
  const choice = await encoding({ width, height, frameRate: fps, bitrate }, Boolean(audio));
  signal?.throwIfAborted();
  const output = new Output({ format: choice.format, target: new BufferTarget() });
  const video = new VideoSampleSource({ codec: choice.video, bitrate, keyFrameInterval: 1 });
  output.addVideoTrack(video, { frameRate: fps, maximumPacketCount: frames });
  const sound = audio && new AudioBufferSource({ codec: choice.audio, bitrate: audioOptions.bitrate });
  if (sound) output.addAudioTrack(sound, { maximumPacketCount: duration * 60 + 16 });

  try {
    onProgress?.(0);
    const mix = sound && await prepareAudio(audio, duration);
    signal?.throwIfAborted();
    await output.start();
    for (let i = 0; i < frames; i++) {
      signal?.throwIfAborted();
      const bitmap = await frame(i / fps);
      let sample;
      try {
        signal?.throwIfAborted();
        if (bitmap.width !== width || bitmap.height !== height) throw new Error("渲染画面尺寸与导出设置不一致。");
        sample = new VideoSample(bitmap, { timestamp: i / fps, duration: 1 / fps });
        await video.add(sample);
      } finally {
        sample?.close();
        bitmap.close();
      }
      if (sound && (i + 1) % fps === 0) {
        signal?.throwIfAborted();
        await sound.add(audioSecond(mix, Math.floor(i / fps), duration));
      }
      if (i % 4 === 0) onProgress?.((i + 1) / frames * 0.99);
    }
    signal?.throwIfAborted();
    video.close();
    sound?.close();
    await output.finalize();
    signal?.throwIfAborted();
    const blob = new Blob([output.target.buffer], { type: choice.type });
    onProgress?.(1);
    return blob;
  } catch (error) {
    await output.cancel().catch(() => {});
    signal?.throwIfAborted();
    throw error;
  }
}
