import { midjourneyFields } from "./midjourney.js";
import { DEFAULT_PLATFORM_MODEL, IMAGE_MODEL_OPTIONS, IMAGE_RATIOS, imageRatioKeys } from './provider.js';

export function communityImageParameters({size, customSize, resolution, outputFormat, count, mjSettings}, spec, service) {
  const width = Number(customSize?.width), height = Number(customSize?.height);
  const validDimension = value => Number.isInteger(value) && value >= 256 && value <= 4096;
  const custom = size === 'custom' && spec?.customSize !== false && spec?.value !== 'seedream-5-0-lite' &&
    validDimension(width) && validDimension(height) && width * height <= 16000000;
  const format = spec?.outputFormats?.includes(outputFormat) ? outputFormat : '';
  const preset = imageRatioKeys(spec?.value,service,mjSettings).find(key => key === size || IMAGE_RATIOS[key] === size);
  return {
    ...(format !== 'gif' && custom ? {size:'custom',custom_width:width,custom_height:height} : {}),
    ...(format !== 'gif' && preset ? {size:preset} : {}),
    ...(spec && !spec.automaticResolution && spec.resolutions.includes(resolution) ? {resolution} : {}),
    ...(format ? {output_format:format} : {}),
    count: spec?.fixedCount || (Number.isInteger(count) && count >= 1 && count <= (spec?.maxCount || 4) ? count : 1),
  };
}

export function restoreCommunityImage(post, fallbackModel = DEFAULT_PLATFORM_MODEL, service) {
  const p = post.parameters || {};
  const model = IMAGE_MODEL_OPTIONS.some(option => option.value === post.model) ? post.model : fallbackModel;
  const spec = IMAGE_MODEL_OPTIONS.find(option => option.value === model);
  const params = communityImageParameters({mjSettings:p, size:p.size || p.aspect_ratio,
    customSize:{width:p.custom_width, height:p.custom_height}, resolution:p.resolution, outputFormat:p.output_format,
    count:post.kind === 'prompt' ? p.count : 1}, spec, service);
  return {model, size:params.size || '', resolution:params.resolution || spec?.resolutions[0] || '1K',
    ...(spec?.fixedCount ? {mjSettings:midjourneyFields(model,p,p.reference_count || 0)} : {}),
    outputFormat:params.output_format || 'png', count:params.count,
    customSize:params.size === 'custom' ? {width:String(params.custom_width), height:String(params.custom_height)} : null};
}
