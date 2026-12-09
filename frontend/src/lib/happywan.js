export const HAPPYWAN_PRIME = 'happywan-prime';
export const HAPPYWAN = 'happywan';
export const isHappyWan = model => model === HAPPYWAN_PRIME || model === HAPPYWAN;
export const HAPPYWAN_RATIOS = ['21:9', '16:9', '4:3', '1:1', '3:4', '9:16', 'adaptive'];
const limits = {image: 30, video: 200, audio: 15};
const audioCodecs = ['mp4a', '.mp3', 'mp3 ', 'mp3'];
const pcmCodecs = ['lpcm', 'sowt', 'twos', 'in24', 'in32', 'fl32', 'fl64', 'raw ', 'ipcm', 'fpcm'];

export const defaultHappyWan = (model = HAPPYWAN) => ({
  model, prompt: '', resolution: '1080p', size: 'adaptive', duration: 5, omni_reference_task_type: 'auto',
  audio: true, watermark: false, return_last_frame: false, nsfw_check: false,
});

export function buildHappyWan(values) {
  const prompt = String(values.prompt || '').trim();
  const task = values.omni_reference_task_type ?? 'auto';
  const size = values.aspect_ratio ?? values.size ?? 'adaptive';
  const resolution = String(values.resolution ?? '1080p').toLowerCase();
  const duration = Number(values.duration ?? (task === 'edit' ? -1 : 5));
  if (!isHappyWan(values.model) || !['auto', 'reference', 'edit', 'extend'].includes(task)) throw new Error('请选择有效的 HappyWan 模型和创作方式。');
  if (Array.from(prompt).length > 20000) throw new Error('HappyWan 提示词最多 20000 个字符。');
  if (!HAPPYWAN_RATIOS.includes(size) || values.size != null && values.size !== size || !['480p', '720p', '1080p'].includes(resolution)) throw new Error('请选择有效且一致的画幅与 480P、720P 或 1080P 分辨率。');
  if (!Number.isInteger(duration) || duration !== -1 && (duration < 2 || duration > 45)) throw new Error('HappyWan 生成时长须为 2–45 秒或自动。');
  if (['edit', 'extend'].includes(task) && size !== 'adaptive') throw new Error('HappyWan 视频编辑或延长需使用自适应画幅。');
  if (task === 'edit' && duration !== -1) throw new Error('HappyWan 编辑视频须使用自动时长。');
  for (const key of ['audio','return_last_frame','watermark','nsfw_check']) {
    if (values[key] !== undefined && typeof values[key] !== 'boolean') throw new Error('声音、水印、尾帧与内容预检查须使用开关设置。');
  }
  return {
    model: values.model, prompt, resolution, aspect_ratio: size, duration, omni_reference_task_type: task,
    audio: values.audio ?? true, return_last_frame: Boolean(values.return_last_frame),
    watermark: Boolean(values.watermark), nsfw_check: Boolean(values.nsfw_check),
  };
}

export function validateHappyWanDimensions(width, height, kind = 'image') {
  const max = kind === 'video' ? 4096 : 8000;
  if (!Number.isInteger(width) || !Number.isInteger(height) || Math.min(width, height) < 240 ||
      Math.max(width, height) > max || Math.max(width, height) > Math.min(width, height) * 8) {
    throw new Error(`HappyWan ${kind === 'video' ? '视频' : '图片'}宽高均须为 240–${max} 像素，长边与短边之比最多 8:1。`);
  }
}

export function validateHappyWanReferences(refs, values, requireContent = true) {
  const {prompt, omni_reference_task_type: task} = buildHappyWan(values);
  const counts = {image: 0, video: 0, audio: 0};
  const durations = {video: 0, audio: 0};
  const frames = new Set();
  if (new Set(refs.map(r => r.id)).size !== refs.length) throw new Error('同一素材不能重复添加。');
  for (const r of refs) {
    if (!Object.hasOwn(limits, r.kind) || r.asset_url) throw new Error('HappyWan 支持上传或链接导入图片、视频和音频，请移除不兼容的素材。');
    counts[r.kind]++;
    if (!Number.isInteger(r.size) || r.size < 1 || r.size > limits[r.kind] * 1024 * 1024) throw new Error('HappyWan 单张图片最多 30 MB、单段视频 200 MB、音频 15 MB。');
    if (r.kind !== 'audio') validateHappyWanDimensions(r.width, r.height, r.kind);
    if (r.role) {
      if (r.kind !== 'image' || !['first_frame', 'last_frame', 'reference_image'].includes(r.role)) throw new Error('请选择有效的图片角色。');
      if (r.role !== 'reference_image') {
        if (frames.has(r.role)) throw new Error('首帧和尾帧各限一张。');
        frames.add(r.role);
      }
    }
    if (r.kind !== 'image') {
      if (!Number.isInteger(r.duration_ms) || r.duration_ms < 2000 || r.duration_ms > 45000) throw new Error('HappyWan 每段视频和音频须为 2–45 秒。');
      durations[r.kind] += r.duration_ms;
    }
    if (r.kind === 'video') {
      if (!Number.isFinite(r.fps) || r.fps < 24 || r.fps > 60 || !['avc1','avc3','hvc1','hev1'].includes(r.codec)) throw new Error('HappyWan 视频须为 24–60 FPS 的 H.264 或 H.265。');
      if (!['mp4','mov'].includes(r.container) || !Array.isArray(r.audio_codecs) ||
          r.audio_codecs.some(codec => !audioCodecs.includes(codec) && !(r.container === 'mov' && pcmCodecs.includes(codec)))) throw new Error('请重新上传有效的 MP4 或 MOV。视频音轨支持 AAC 或 MP3，MOV 也支持 PCM。');
    }
  }
  if (counts.image > 50 || counts.video > 10 || counts.audio > 10) throw new Error('HappyWan 最多 50 张图片、10 段视频、10 段音频。');
  if (durations.video > 45000 || durations.audio > 45000) throw new Error('参考视频与参考音频的总时长各自最多 45 秒。');
  if (frames.size && (frames.size !== refs.length || task !== 'auto')) throw new Error('单独首帧、尾帧或首尾帧请选自动判断，并移除其他参考素材。');
  if (task === 'extend' && counts.audio) throw new Error('视频延长不能使用参考音频。');
  if (requireContent) {
    if (!refs.length && !prompt) throw new Error('请填写提示词或添加素材。');
    if (task === 'reference' && !refs.length) throw new Error('参考素材创作至少需要一份素材。');
    if (['edit','extend'].includes(task) && !counts.video) throw new Error('编辑或延长至少需要一段视频。');
  }
  return durations.video;
}

// Nanodollars per millisecond. Prime input and output have independent rates.
const rates = {
  [HAPPYWAN]: {'480p': [42860, 42860], '720p': [85710, 85710], '1080p': [171430, 171430]},
  [HAPPYWAN_PRIME]: {'480p': [64290, 38570], '720p': [128570, 77140], '1080p': [257140, 154290]},
};
const ceilDiv = (value, by) => (value + by - 1n) / by;
export function happyWanQuote(values, refs = [], verified = true) {
  const body = buildHappyWan(values);
  const referenceMs = verified ? validateHappyWanReferences(refs, body, false)
    : refs.filter(r => r.kind === 'video').reduce((sum, r) => sum + r.duration_ms, 0);
  if (!Number.isInteger(referenceMs) || referenceMs < 0 || referenceMs > 45000) throw new Error('请核对参考视频时长，总计最多 45 秒。');
  const [outRate, inRate] = rates[body.model][body.resolution].map(BigInt);
  const generatedSeconds = body.duration === -1 ? 45 : body.duration;
  const secondRate = 1000n * outRate;
  const total = BigInt(generatedSeconds) * secondRate + BigInt(referenceMs) * inRate;
  const estimated = Number(ceilDiv(total * 840n, 19000000000n));
  const reserveCost = ceilDiv(total, secondRate) * secondRate;
  const reserved = Number(ceilDiv(reserveCost * 840n * 8n, 19000000000n * 5n));
  return {units: estimated * 5000, text: String(estimated / 2), reservedUnits: reserved * 5000, reservedText: String(reserved / 2),
    referenceSeconds: referenceMs / 1000, generatedSeconds, automatic: body.duration === -1};
}
