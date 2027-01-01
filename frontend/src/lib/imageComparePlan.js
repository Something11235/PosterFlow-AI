import { IMAGE_SEND_LIMIT, promptMeasure } from "./promptDelivery.js";
import {
  IMAGE_RATIOS, MAX_REFERENCE_IMAGES, NANO_BANANA_3, apimartImageModel, customImageModelId,
  isMidjourney, midjourneyModeLabel, imageCreditCost, imagePriceTier, imageRatioKeys, imageResolutionSpec, imageSelectedPricingLabel, isRetiredImageModel,
} from "./provider.js";
import { imageReferenceLimits } from "./referenceImage.js";

const MB = 1024 * 1024;

// Mirror the route chosen by imageGenerationFetch. A relay that accepts arbitrary
// legacy IDs cannot be used for models with a provider-specific task protocol.
function connectionIssue(model, input) {
  if (input.billingMode === "platform") {
    if (input.health?.[model] === "paused") return "管理员已暂停此模型，请选择其他模型。";
    if (input.unavailable?.includes(model)) return "当前平台服务未配置此模型。";
    return "";
  }
  if (input.billingMode !== "own_key") return "请先选择计费方式。";
  if (!apimartImageModel(model)) return "";
  const { providerOrigin, generationPath, authType } = input.imageService || {};
  const buyToken = model.startsWith("gpt-image-2.6-") && providerOrigin === "https://api.buytoken.work";
  if (generationPath === false || (!buyToken && providerOrigin !== "https://api.apimart.ai")) {
    return "当前自定义接口与此模型不兼容，请更换模型或检查服务设置。";
  }
  if (!buyToken && authType && authType !== "bearer") return "此模型需要 Bearer 鉴权，请检查服务设置。";
  if (!buyToken && model.startsWith("gpt-image-2.6-") && input.resolution !== "1K") {
    return "当前自定义接口仅支持此模型的 1K 档位。";
  }
  return "";
}

// All selected models receive the same files, in the same order.
export function comparisonReferenceLimits(models) {
  const ids = models.length ? models : [undefined];
  const limits = ids.map(imageReferenceLimits);
  return {
    limit: Math.min(...ids.map(id => imageResolutionSpec(id)?.maxReferences ?? MAX_REFERENCE_IMAGES)),
    maxBytes: Math.min(...limits.map(item => item.maxBytes)),
    maxTotalBytes: Math.min(...limits.map((item, i) =>
      ids[i] === "gemini-nano-banana-2.1" ? 50 * MB : item.maxTotalBytes)),
  };
}

function referenceIssue(model, files) {
  if (!files.length) return "";
  const {limit, maxBytes, maxTotalBytes} = comparisonReferenceLimits([model]);
  if (!limit) return "仅支持文生图，请移除参考图或更换模型。";
  if (files.length > limit) return `已选 ${files.length} 张参考图，最多支持 ${limit} 张。`;
  const index = files.findIndex(file => file.size > maxBytes);
  if (index !== -1) return `第 ${index + 1} 张参考图超过 ${maxBytes / MB} MB，请压缩后重试。`;
  if (files.reduce((sum, file) => sum + file.size, 0) > maxTotalBytes) return `参考图合计不能超过 ${maxTotalBytes / MB} MB。`;
  return "";
}

function dimensions(model, spec, input) {
  const {size, imageService, billingMode, customSize} = input;
  if (!size) {
    const square = spec && (model === "grok-imagine-2.0-ext" || model.startsWith("gpt-image-2.5-")
      || (model.startsWith("gpt-image-2.6-") && (billingMode === "platform" || imageService?.providerOrigin !== "https://api.apimart.ai")));
    return {label: square ? "1:1" : "自动画幅"};
  }
  const ratios = imageRatioKeys(model, {...imageService, billingMode}, input.mjSettings).map(key => IMAGE_RATIOS[key]);
  if (size !== "custom") {
    const label = IMAGE_RATIOS[size];
    return ratios.includes(label) ? {label} : {reason:`不支持${label || "当前"}画幅，请更换比例。`};
  }
  if (spec?.customSize === false) return {reason:"不支持自定义尺寸，请选择预设比例。"};
  const width = Number(customSize?.width), height = Number(customSize?.height);
  const pixels = width * height;
  if (![width, height].every(n => Number.isInteger(n) && n >= 256 && n <= 4096) || pixels > 16_000_000) {
    return {reason:"自定义宽高须为 256–4096 像素的整数，合计不超过 1600 万像素。"};
  }
  if (!spec) return {label:`${width} × ${height}`};
  if (model.startsWith("seedream-")) {
    if (pixels < 921600 || pixels > 4624220) return {reason:"此模型的自定义尺寸须为 921600–4624220 总像素。"};
    // Exact pixels replace the requested resolution on this route.
    return {label:`${width} × ${height}`, tier:imagePriceTier(model, input.resolution, size, width, height)};
  }
  // Other routed models take a reduced ratio only, not arbitrary pixel sizes.
  if (model === "gemini-nano-banana-2.1") ratios.push("5:4","4:5");
  if (model === "grok-imagine-image-2.0") ratios.push("1:2","2:1","9:20","20:9");
  let divisor = width, remainder = height;
  while (remainder) [divisor, remainder] = [remainder, divisor % remainder];
  const ratio = `${width / divisor}:${height / divisor}`;
  return ratios.includes(ratio) ? {label:ratio + "（按比例）"} : {reason:"不支持当前自定义宽高比，请选择预设比例。"};
}

export function describeModel(input, model) {
  const {billingMode, outputFormat, resolution, referenceFiles} = input;
  const spec = imageResolutionSpec(model);
  const item = {model, label:spec?.label || model, price:null, config:"", reason:""};
  const custom = billingMode === "own_key" && model && model === customImageModelId(input.customModel);
  if ((!spec && !custom) || isRetiredImageModel(model)) return {...item, reason:"模型不可用，请重新选择。"};
  const frame = dimensions(model, spec, input);
  let reason = connectionIssue(model, input) || referenceIssue(model, referenceFiles);
  if (!reason && input.negativePrompt?.trim() && !isMidjourney(model) && !(custom && input.negativeModel === model)) {
    reason = "请取消「带入负面提示词」后再选用此模型。";
  }
  if (!reason && !(spec?.outputFormats || ["png"]).includes(outputFormat)) {
    reason = `不支持 ${outputFormat.toUpperCase()} 输出，请改用 PNG。`;
  }
  if (!reason && model === NANO_BANANA_3 && outputFormat === "svg" && !["1K","2K"].includes(resolution)) {
    reason = "分层 SVG 仅支持 1K 或 2K。";
  }
  if (!reason && spec && !spec.automaticResolution && !spec.resolutions.includes(resolution)) {
    reason = `不支持 ${resolution}，请选择 ${spec.resolutions.join(" / ")}。`;
  }
  if (reason || frame.reason) return {...item, reason:reason || frame.reason};
  const tier = frame.tier || resolution;
  const quality = isMidjourney(model) ? midjourneyModeLabel(model, input.mjSettings) + " × 4 张" : !spec || spec.automaticResolution ? "自动清晰度" : tier;
  item.config = [quality, frame.label, outputFormat.toUpperCase()].join(" · ");
  if (billingMode === "platform" && outputFormat === "svg") item.config = imageSelectedPricingLabel(model, referenceFiles.length, tier, outputFormat);
  if (billingMode === "platform") item.price = imageCreditCost(model, referenceFiles.length, tier, outputFormat, input.mjSettings) * (spec?.fixedCount || 1);
  return item;
}

export function imageComparePlan(input, ids) {
  const draft = {resolution:"1K", outputFormat:"png", referenceFiles:[], ...input};
  const items = ids.map(id => describeModel(draft, id));
  const total = items.reduce((sum, item) => sum + (item.price ?? 0), 0);
  const conflict = items.find(item => item.reason);
  const prompt = input.prompt?.trim() || "";
  const reason = ids.length < 2 || ids.length > 4 ? "请选择 2–4 个模型。"
    : new Set(ids).size !== ids.length ? "同一个模型只能选择一次。"
    : !prompt ? "请输入正面提示词。"
    : promptMeasure(prompt).extra ? `正面提示词单次最多发送 ${IMAGE_SEND_LIMIT} 个字符，请确认节选。`
    : promptMeasure(input.negativePrompt).extra ? `负面提示词单次最多发送 ${IMAGE_SEND_LIMIT} 个字符，请确认节选。`
    : conflict ? `${conflict.label} · ${conflict.reason}` : "";
  return {items, total, reason};
}
