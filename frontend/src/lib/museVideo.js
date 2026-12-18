import { videoCost } from './videoPricing.js';

export const MUSE_VIDEO = 'muse-video-2-ext';
export const MUSE_RATIOS = ['auto','1:1','16:9','9:16','4:3','3:4','3:2','2:3','21:9'];
export const MUSE_MODES = {auto:'自动判断', frame:'指定首帧', reference:'仅作参考'};
export const MUSE_IMAGE_BYTES = 11 * 1024 * 1024;
export const defaultMuseVideo = () => ({
  model:MUSE_VIDEO, prompt:'', duration:10, resolution:'720p', aspect_ratio:'auto', generation_type:'auto',
});

export function buildMuseVideo(values) {
  const prompt = String(values.prompt ?? '').trim();
  const duration = Number(values.duration ?? 10);
  const { resolution='720p', aspect_ratio='auto', generation_type='auto' } = values;
  if (!prompt || Array.from(prompt).length > 32000) throw new Error('请填写视频提示词，最多 32000 个字符。');
  if (resolution !== '720p' || !MUSE_RATIOS.includes(aspect_ratio) || !Number.isInteger(duration) || duration < 4 || duration > 30)
    throw new Error('Muse Video 支持 720P、4–30 秒，请选择有效的画幅。');
  if (!Object.hasOwn(MUSE_MODES,generation_type)) throw new Error('请选择有效的图片用途。');
  return { model:MUSE_VIDEO, prompt, duration, resolution, aspect_ratio,
    ...(generation_type !== 'auto' && {generation_type}) };
}

export function validateMuseImages(images, mode='auto', partial=false) {
  if (mode === 'frame' && (images.length > 1 || (!partial && !images.length))) throw new Error('指定首帧需要且仅能使用一张图片。');
  if (mode === 'reference' && !partial && !images.length) throw new Error('仅作参考时请至少添加一张图片。');
  if (images.length > 10) throw new Error('Muse Video 最多支持 10 张图片。');
  if (images.reduce((sum, image) => sum + (image.size ?? image.blob?.size ?? 0), 0) > MUSE_IMAGE_BYTES)
    throw new Error('Muse Video 图片合计不能超过 11 MB。');
}

export function museReferences(refs, parameters) {
  if (refs.some(r => r.kind !== 'image' || !r.receipt || r.asset_url || !Number.isSafeInteger(r.size) || r.size <= 0))
    throw new Error('Muse Video 仅支持上传或链接导入的图片，请重新添加素材。');
  validateMuseImages(refs, parameters.generation_type);
  // Omit roles. In auto mode the provider uses array order to pick the first frame.
  return refs.map(({receipt}) => ({receipt}));
}

export function museQuote(values, rates) {
  const { duration } = buildMuseVideo({...values, prompt:'费用预估'});
  const cost = videoCost(MUSE_VIDEO, rates, {tier:'720P', outputMs:duration * 1000});
  return {...cost, generatedSeconds:duration, referenceSeconds:0, automatic:false};
}
