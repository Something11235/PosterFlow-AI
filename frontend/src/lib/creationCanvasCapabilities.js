import { MUSE_VIDEO, MUSE_MODES, MUSE_RATIOS } from './museVideo.js';
import { KLING45, KLING_RATIOS, KLING_RESOLUTIONS } from './kling45.js';
import { FLUX3, FLUX_RATIOS } from './flux3.js';
import { isHappyWan } from './happywan.js';
import { isMinimaxH3, MINIMAX_H3_MAX } from './minimaxH3.js';
import { OMNI_FLASH } from './omniFlash.js';
import { IMAGE_RATIOS, PROMPT_ASPECT_LABEL, imageRatioKeys, imageResolutionSpec, isMidjourney, MIDJOURNEY_V9, MAX_REFERENCE_IMAGES, usesApimartImageRatios } from './provider.js';
import { SEEDANCE20, SEEDANCE20_FAST } from './seedance20.js';
import { SEEDANCE25, isSeedanceFlash, isSeedanceOmni, seedanceOmniResolutions } from './seedance25.js';
import { defaultVideoForModel, VIDEO_SIZES } from './video.js';
import { WAN30 } from './wan30.js';

const labels = { auto: '自动', adaptive: '自适应', quality: '由模型决定', generate: '正式生成', draft: '生成样片',
  frames: '首帧 / 首尾帧', last_frame: '仅尾帧', reference: '参考素材', keyframes: '有序关键帧', edit: '视频编辑', extend: '视频续写',
  text_to_video: '文生视频', image_to_video: '图生视频', reference_to_video: '参考素材创作', '-1': '自动时长' };
function select(key, label, values, names = labels) {
  return { key, label, type: 'select', options: values.map(value => ({ value, label: names[value] ?? String(value) })) };
}
const toggle = (key, label) => ({ key, label, type: 'checkbox' });

export function canvasModelCapabilities(kind, model, params = {}, service = {}) {
  if (kind === 'image') {
    const spec = imageResolutionSpec(model);
    // The generic adapter enforces a reference upload limit but cannot know a custom model's size or resolution options.
    if (!spec) return { defaults:{}, controls:[], maxImages:MAX_REFERENCE_IMAGES, maxVideos:0, maxAudios:0, maxDocuments:0, referenceSupport:'unknown' };
    const ext = model === 'grok-imagine-2.0-ext';
    const usesRatios = usesApimartImageRatios(model,service);
    const directGpt = model.startsWith('gpt-image-2.6-') && usesRatios;
    const ratios = imageRatioKeys(model,service,params);
    const allowAuto = !ext && (usesRatios || model.startsWith('gpt-image-2.'));
    const defaults = { ...(spec.resolutions.length && {resolution:spec.resolutions[0]}), size:allowAuto ? '' : 'square_1_1' };
    const controls = [select('size', '画幅', allowAuto ? ['', ...ratios] : ratios, { ...IMAGE_RATIOS, '': PROMPT_ASPECT_LABEL })];
    if (isMidjourney(model)) {
      Object.assign(defaults, { mj_speed: 'relax', mj_action: 'imagine', mj_raw:false, mj_tile:false, mj_hd:false });
      if (model === MIDJOURNEY_V9) {
        Object.assign(defaults, { mj_speed:'fast', mj_thinking:false });
        controls.push(toggle('mj_thinking','思考模式'));
      } else {
        controls.unshift(select('mj_speed', '速度', ['relax', 'fast'], { relax: 'Relax 悠闲', fast: 'Fast 快速' }));
        controls.push(select('mj_action', '参考图用途', ['imagine', 'edits'], { imagine: '垫图', edits: '指令编辑' }));
      }
      for (const [key, label, max] of [['mj_stylize', '风格化', 1000], ['mj_chaos', '变化程度', 100], ['mj_weird', '奇异度', 3000], ['mj_seed', '随机种子', 4294967295]]) {
        defaults[key] = '';
        controls.push({ key, label, type:'number', min:0, max, step:1, optional:true });
      }
      controls.push(toggle('mj_raw','原始风格'), toggle('mj_tile','无缝平铺'), toggle('mj_hd','原生高清'));
    }
    if (!spec.automaticResolution) controls.unshift(select('resolution', '清晰度', directGpt ? ['1K'] : spec.resolutions));
    return { defaults, controls, maxImages: spec.maxReferences, maxVideos: 0, maxAudios: 0, maxDocuments: 0 };
  }
  if (kind !== 'video') throw new Error('请选择生图或视频节点。');
  const flux = model === FLUX3, omni = model === OMNI_FLASH, wan = model === WAN30;
  const newer = isSeedanceOmni(model), flash = isSeedanceFlash(model), h3 = isMinimaxH3(model), h3Max = model === MINIMAX_H3_MAX;
  const happy = isHappyWan(model);
  const source = defaultVideoForModel(model);
  const defaults = { ...source, imageMode: flux ? 'keyframes' : 'auto' };
  for (const key of ['model', 'prompt', 'draft_request_id', 'continue_request_id']) delete defaults[key];
  if (model === MUSE_VIDEO) {
    const seconds = Array.from({length:27}, (_,i) => i+4);
    return {defaults, maxImages:params.generation_type==='frame'?1:10, maxVideos:0, maxAudios:0, maxDocuments:0, controls:[
      select('resolution','清晰度',['720p']),
      select('duration','生成时长',seconds,Object.fromEntries(seconds.map(s=>[s,s+' 秒']))),
      select('aspect_ratio','画幅',MUSE_RATIOS,{auto:'自动'}),
      select('generation_type','图片用途',Object.keys(MUSE_MODES),MUSE_MODES)
    ]};
  }
  if (model === KLING45) {
    const seconds = Array.from({length:43}, (_,i) => i+3);
    return {defaults, maxImages:2, maxVideos:0, maxAudios:0, maxDocuments:0, controls:[
      select('resolution','清晰度',KLING_RESOLUTIONS),
      select('duration','生成时长',seconds,Object.fromEntries(seconds.map(s=>[s,s+' 秒']))),
      select('size','画幅',KLING_RATIOS), toggle('nsfw_check','内容预检查')
    ]};
  }
  if (Object.hasOwn(defaults, 'size')) defaults.size = 'adaptive';
  if (Object.hasOwn(defaults, 'return_last_frame')) defaults.return_last_frame = true;
  const controls = [];
  if (flux || model === SEEDANCE25) controls.push(select('workflow', '制作流程', ['generate', 'draft']));
  const draft = params.workflow === 'draft' && (flux || model === SEEDANCE25);
  let resolutions;
  if (flux) resolutions = draft ? ['hd'] : ['hd', 'fhd'];
  else if (omni) resolutions = ['360p', '720p', '1080p', '4k'];
  else if (h3) resolutions = h3Max ? ['480p', '768p', '1080p'] : ['768p', '2k'];
  else if (draft) resolutions = ['480p'];
  else if (model === SEEDANCE20) resolutions = ['480p', '720p', '1080p', '4k'];
  else if (newer) resolutions = seedanceOmniResolutions(model);
  else if (model === SEEDANCE20_FAST || !wan && !happy) resolutions = ['480p', '720p'];
  else resolutions = ['480p', '720p', '1080p'];
  controls.push(select('resolution', '清晰度', resolutions));
  if (omni) controls.push(select('task', '创作方式', ['auto','text_to_video','image_to_video','reference_to_video','edit','extend']));
  if (newer || happy) controls.push(select('omni_reference_task_type', '创作方式', ['auto','reference','edit','extend']));
  const textOnly = omni && params.task === 'text_to_video';
  const videoEdit = ['edit','extend'].includes(omni ? params.task : params.omni_reference_task_type);
  const referenceTask = happy && ['reference','edit','extend'].includes(params.omni_reference_task_type);
  if (happy) controls.push(select('imageMode', '图片用途', referenceTask ? ['reference'] : ['auto','frames','last_frame','reference']));
  else if (!flux && !textOnly) controls.push(select('imageMode', '图片用途', videoEdit ? ['auto','reference'] : ['auto','frames','reference']));
  const edit = (newer || happy) && params.omni_reference_task_type === 'edit';
  if (!omni) {
    const min = flux || h3Max ? 5 : wan || happy ? 2 : 4;
    const max = happy ? 45 : newer || wan ? 30 : flux ? 20 : 15;
    const seconds = Array.from({ length: max - min + 1 }, (_, i) => min + i);
    controls.push(select('duration', '生成时长', edit ? [-1] : newer || wan || happy ? [-1, ...seconds] : seconds,
      Object.fromEntries([[-1, '自动时长'], ...seconds.map(value => [value, value + ' 秒'])])));
  }
  const ratioKey = flux || omni ? 'aspect_ratio' : 'size';
  const adaptive = (newer || happy) && videoEdit || params.imageMode === 'frames' && (newer || wan || h3);
  controls.push(select(ratioKey, '画幅', flux ? FLUX_RATIOS : omni ? ['16:9','9:16'] : adaptive ? ['adaptive']
    : VIDEO_SIZES.filter(ratio => !wan || ratio !== '21:9')));
  for (const [key, label] of [['audio','生成声音'], ['generate_audio','生成声音'], ['watermark','水印'], ['web_search','联网搜索'],
    ['return_last_frame','同时返回尾帧'], ['nsfw_check','内容预检查']]) {
    if (Object.hasOwn(defaults, key) && !(key === 'watermark' && h3Max && params.resolution === '1080p')) controls.push(toggle(key, label));
  }
  if (Object.hasOwn(defaults,'seed')) controls.push({ key:'seed', label:'随机种子', type:'number', min:wan ? 0 : -1, max:2147483647, step:1, optional:true });
  if (newer) controls.push(select('output_format','视频格式',['mp4','mov']));
  if (flux) controls.push(select('safety_tolerance','审核容忍度',[0,1,2,3,4]));
  if (wan) controls.push({key:'link_url',label:'网页参考',type:'text',optional:true});
  if (happy) {
    const frameLimit = referenceTask ? 0 : {frames:2,last_frame:1}[params.imageMode];
    return { controls, defaults, maxImages:frameLimit || 50, maxVideos:frameLimit ? 0 : 10,
      maxAudios:frameLimit || params.omni_reference_task_type === 'extend' ? 0 : 10, maxDocuments:0 };
  }
  if (textOnly) return { controls, defaults, maxImages:0, maxVideos:0, maxAudios:0, maxDocuments:0 };
  if (params.imageMode === 'frames' && !flux && !videoEdit) return { controls, defaults, maxImages:2, maxVideos:0, maxAudios:0, maxDocuments:0 };
  return { controls, defaults, maxImages:flash||wan||omni||flux ? 10 : newer ? 30 : 9,
    maxVideos:flux||omni ? 1 : wan||flash ? 5 : newer ? 10 : 3,
    maxAudios:flux||omni ? 0 : wan||flash ? 5 : newer ? 10 : 3, maxDocuments:wan ? 1 : 0 };
}

// Only retain the selected model's supported fields in a task snapshot.
export function canvasParameters(kind, model, params = {}, service = {}) {
  if (!params || typeof params !== 'object' || Array.isArray(params)) throw new Error('生成参数格式无效。');
  const { controls, defaults } = canvasModelCapabilities(kind, model, params, service);
  const selected = { ...defaults };
  for (const field of controls) {
    let value = params[field.key] ?? selected[field.key];
    if (field.type === 'select') {
      if (field.options.length === 1) value = field.options[0].value;
      else {
        const chosen = field.options.find(option => String(option.value) === String(value));
        if (chosen) value = chosen.value;
        else if (field.key === 'imageMode' && value === 'frames') value = 'auto';
        else throw new Error('当前模型不支持所选' + field.label + '。');
      }
    } else if (field.type === 'checkbox' && typeof value !== 'boolean') throw new Error('请重新选择' + field.label + '。');
    else if (field.type === 'number' && value !== '' && (!Number.isSafeInteger(Number(value)) || Number(value) < field.min || Number(value) > field.max)) {
      throw new Error(field.label + '超出有效范围。');
    } else if (field.type === 'text' && typeof value !== 'string') throw new Error(field.label + '格式无效。');
    selected[field.key] = value;
  }
  return selected;
}
