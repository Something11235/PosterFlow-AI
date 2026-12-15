export const KLING45 = 'kling-v4.5-preview';
export const KLING_RATIOS = ['21:9','16:9','4:3','1:1','3:4','9:16'];
export const KLING_RESOLUTIONS = ['480p','1080p'];
export const defaultKling45 = () => ({model:KLING45, prompt:'', duration:5, resolution:'1080p', size:'16:9', nsfw_check:false});

export function buildKling45(values) {
  const duration = Number(values.duration);
  const ratio = values.size ?? values.aspect_ratio;
  if (!Number.isInteger(duration) || duration < 3 || duration > 45 || !KLING_RESOLUTIONS.includes(values.resolution)
      || !KLING_RATIOS.includes(ratio)) throw new Error('请选择 480P 或 1080P、3–45 秒及有效画幅。');
  const prompt = String(values.prompt || '').trim();
  if (!prompt) throw new Error('请填写提示词，使用首尾帧也需要描述视频内容。');
  if (Array.from(prompt).length > 32000) throw new Error('本站提示词最多 32000 个字符。');
  return {model:KLING45, prompt, duration, resolution:values.resolution, aspect_ratio:ratio, nsfw_check:Boolean(values.nsfw_check)};
}

// A gallery image without a role becomes the first frame. Respect explicit swaps.
export function klingFrames(items) {
  const taken = new Set(items.filter(item => item.kind === 'image').map(item => item.role));
  return items.map(item => {
    if (item.kind !== 'image' || ['first_frame','last_frame'].includes(item.role)) return item;
    const role = ['first_frame','last_frame'].find(value => !taken.has(value));
    taken.add(role);
    return {...item, role};
  });
}

export function klingReferences(refs) {
  if (refs.length > 2 || refs.some(r => r.kind !== 'image' || !r.receipt || r.asset_url))
    throw new Error('Kling 仅支持上传或链接导入的首帧与尾帧图片，各一张。');
  const roles = new Set(refs.map(r => r.role));
  if (refs.length && (!roles.has('first_frame') || roles.size !== refs.length || (refs.length === 2 && !roles.has('last_frame'))))
    throw new Error('请选择一张首帧，尾帧可选。');
  return refs.map(({receipt,role}) => ({receipt,role}));
}

export function klingQuote(values) {
  const {resolution, duration} = buildKling45({...values, prompt:'预估'});
  // Gold micro-USD per output second, converted at 7 × 1.2 / 0.38, rounded up to half a credit.
  const cost = duration * (resolution === '480p' ? 52940 : 198530);
  const half = Math.ceil(cost * 42 / 950000);
  const reserveHalf = Math.ceil(cost * 42 * 8 / (950000 * 5));
  return {units:half * 5000, text:String(half / 2), reservedUnits:reserveHalf * 5000,
    reservedText:String(reserveHalf / 2), generatedSeconds:duration, referenceSeconds:0, automatic:false};
}
