export const PROVIDER_STORAGE_KEY = "posterflow.provider.session.v1";
export const MAX_REFERENCE_IMAGES = 8;
export const NANO_BANANA_3 = "gemini-nano-banana-3";
const NANO_BANANA_3_RATIOS = { landscape_5_4: '5:4', portrait_4_5: '4:5', landscape_4_1: '4:1', portrait_1_4: '1:4', landscape_8_1: '8:1', portrait_1_8: '1:8' };
export const GPT26_IMAGE_MODELS = ["flare", "sunburst"].map(version => ({ value: `gpt-image-2.6-${version}`, label: `GPT Image 2.6 ${version === "flare" ? "Flare" : "Sunburst"}`, upstreamVersion: version, provider: "buytoken", outputFormats: ["png"], gifReferences: false, creditCost: 1, referenceCreditCost: 1.5, maxCount: 4, maxReferences: 8, resolutions: ["1K", "2K", "4K"], canvasEdit: true, maskEdit: true, customSize: false }));
// Historical pricing only: retired entries never populate creation menus.
const RETIRED_IMAGE_MODELS = [
  { value: "seedream-5-0-lite", label: "（即梦）Seedream 5.0 Lite", creditCost: 1, maxCount: 4, maxReferences: 8, resolutions: ["2K", "3K", "4K"], canvasEdit: false },
];
export const isRetiredImageModel = model => model === "gpt-image-2" || RETIRED_IMAGE_MODELS.some(item => item.value === model);

export const MIDJOURNEY_V9 = "midjourney-v9";
const MIDJOURNEY_MODELS = [
  { value: MIDJOURNEY_V9, label: "Midjourney V9" },
  { value: "midjourney-v8.2", label: "Midjourney V8.2" },
  { value: "midjourney-niji-8", label: "Midjourney Niji 8" },
].map(model => ({
  ...model, creditCost: model.value === MIDJOURNEY_V9 ? 2 : 1.5, maxCount: 4, fixedCount: 4, maxReferences: 4,
  maxReferenceBytes: 12 * 1024 * 1024, customSize: false,
  automaticResolution: true, resolutions: [], canvasEdit: true,
}));
export const isMidjourney = model => MIDJOURNEY_MODELS.some(item => item.value === model);

export const APIMART_IMAGE_MODELS = [
  ...GPT26_IMAGE_MODELS,
  { value: NANO_BANANA_3, label: "Nano Banana 3", outputFormats: ["png", "svg"], creditCost: 1, maxCount: 4, maxReferences: 14, maxReferenceBytes: 20 * 1024 * 1024, maxTotalReferenceBytes: 64 * 1024 * 1024, resolutions: ["1K", "2K", "4K"], customSize: false },
  { value: "gemini-nano-banana-2.1", label: "Nano Banana 2.1", creditCost: 1, maxCount: 1, maxReferences: 8, resolutions: ["1K", "2K", "4K"] },
  { value: "grok-imagine-image-2.0", label: "Grok Imagine Image 2.0", creditCost: 1.5, referenceCreditCost: 2, maxCount: 4, maxReferences: 3, resolutions: ["1K", "2K"] },
  { value: "grok-imagine-2.0-ext", label: "Grok Imagine 2.0 Ext", creditCost: 1, maxCount: 4, maxReferences: 0, automaticResolution: true, resolutions: ["quality"] },
  { value: "seedream-5-5", label: "（即梦）Seedream 5.5", creditCost: 1, maxCount: 1, maxReferences: 8, resolutions: ["1K", "1.5K", "2K"], canvasEdit: true, interactiveEdit: true },
  { value: "seedream-5-0-pro", label: "（即梦）Seedream 5.0 Pro", creditCost: 2, maxCount: 1, maxReferences: 8, resolutions: ["1K", "1.5K", "2K"], canvasEdit: true, interactiveEdit: true },
  { value: "seedream-5-0-flash", label: "（即梦）Seedream 5.0 Flash", creditCost: 0.5, maxCount: 1, maxReferences: 8, resolutions: ["1K", "1.5K", "2K"], canvasEdit: true, interactiveEdit: true },
  ...MIDJOURNEY_MODELS,
];
export const apimartImageModel = model => APIMART_IMAGE_MODELS.find(item => item.value === model);

export const PROMPT_ASPECT_LABEL = '由提示词决定';
export const IMAGE_RATIOS = { square_1_1: '1:1', landscape_16_9: '16:9', portrait_9_16: '9:16',
  landscape_4_3: '4:3', portrait_3_4: '3:4', landscape_3_2: '3:2', portrait_2_3: '2:3', wide_21_9: '21:9', ...NANO_BANANA_3_RATIOS };

export function providerOrigin(endpoint) {
  try {
    const url = new URL(endpoint);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.origin;
  } catch { /* Configuration can be incomplete. */ }
  return '';
}

export function usesApimartImageRatios(model, service = {}) {
  if (!apimartImageModel(model)) return false;
  if (service.billingMode === 'own_key') return service.providerOrigin === 'https://api.apimart.ai';
  return !model.startsWith('gpt-image-2.6-');
}

export function imageRatioKeys(model, service, mjSettings) {
  const extended = usesApimartImageRatios(model, service);
  return Object.keys(IMAGE_RATIOS).filter(key => (!model?.startsWith('grok-') || key !== 'wide_21_9')
    && !(model === MIDJOURNEY_V9 && mjSettings?.mj_hd === true && ['landscape_8_1','portrait_1_8'].includes(key))
    && (!Object.hasOwn(NANO_BANANA_3_RATIOS, key) || (model === NANO_BANANA_3 || isMidjourney(model)) && extended)
    && (extended || !['landscape_3_2','portrait_2_3'].includes(key)));
}

export const IMAGE_MODEL_OPTIONS = [
  ...GPT26_IMAGE_MODELS,
  { value: "gpt-image-2.5-flare", label: "GPT Image 2.5 Flare", creditCost: 1, maxCount: 4, maxReferences: 8, canvasEdit: true, maskEdit: true, customSize: false, resolutions: ["1K", "2K", "4K"] },
  { value: "gpt-image-2.5-sunburst", label: "GPT Image 2.5 Sunburst", creditCost: 1, maxCount: 4, maxReferences: 8, canvasEdit: true, maskEdit: true, customSize: false, resolutions: ["1K", "2K", "4K"] },
  ...APIMART_IMAGE_MODELS.filter(model => !model.value.startsWith("gpt-image-2.6-") && !isMidjourney(model.value)),
  ...MIDJOURNEY_MODELS,
];

export const imageResolutionSpec = model => IMAGE_MODEL_OPTIONS.find(item => item.value === model) || RETIRED_IMAGE_MODELS.find(item => item.value === model);

export function customImageModelId(value) {
  const id = typeof value === "string" ? value.trim() : "";
  return id && !isRetiredImageModel(id.toLowerCase()) && !imageResolutionSpec(id.toLowerCase()) ? id : "";
}

// A model picker changes only the active ID. Keep the explicitly configured
// custom ID and capability bound to the full endpoint, including its path.
export function savedImageModelFields(config) {
  const firstSave = config.customModel == null;
  const saved = firstSave ? config.model : config.customModelEndpoint === config.endpoint ? config.customModel : "";
  const customModel = typeof config.endpoint === "string" && config.endpoint ? customImageModelId(saved) : "";
  const customNegativePrompt = Boolean(customModel && (firstSave ? config.supportsNegativePrompt : config.customNegativePrompt) === true);
  return {
    customModel,
    customModelEndpoint: customModel ? config.endpoint : "",
    customNegativePrompt,
    supportsNegativePrompt: customNegativePrompt && config.model === customModel,
  };
}

export function imagePickerOptions(model, billingMode, savedModel) {
  const custom = billingMode === "own_key" && (customImageModelId(model) || customImageModelId(savedModel));
  return [
    ...(!model ? [{value: "", label: "请选择模型", disabled: true}] : []),
    ...(custom ? [{value: custom, label: custom}] : []),
    ...IMAGE_MODEL_OPTIONS,
  ];
}
export const IMAGE_TIER_MODELS = new Set(["gpt-image-2.5-flare", "gpt-image-2.5-sunburst", "gpt-image-2.6-flare", "gpt-image-2.6-sunburst", NANO_BANANA_3, "gemini-nano-banana-2.1", "grok-imagine-image-2.0", "seedream-5-0-pro", "seedream-5-5"]);
const priceV4 = new Set([NANO_BANANA_3, "gemini-nano-banana-2.1", "grok-imagine-image-2.0", "seedream-5-5"]);
const svgReservations = { "1K": 2.5, "2K": 6 };
const seedreamThreshold = tier => tier === "2K" ? 7 : 5;

export function imagePriceTier(model, resolution, size, width, height) {
  if (size === "custom" && ["seedream-5-5", "seedream-5-0-pro"].includes(model)) {
    return Number(width) * Number(height) > 2601124 ? "2K" : "1K";
  }
  return resolution;
}

// The unit quote is the maximum hold for a dynamic job, never its final receipt.
// Older callers pass just the speed. V9 is always Fast and prices HD and Thinking independently.
export function midjourneyModeLabel(model, settings) {
  if (model !== MIDJOURNEY_V9) return (settings?.mj_speed ?? settings) === "fast" ? "Fast" : "Relax";
  return ["Fast", settings?.mj_hd === true && "高清", settings?.mj_thinking === true && "思考"].filter(Boolean).join(" · ");
}

export function imageCreditCost(model, referenceCount = 0, resolution = "", outputFormat = "png", mjSettings) {
  if (model === MIDJOURNEY_V9) return 2 + (mjSettings?.mj_hd === true ? 1 : 0) + (mjSettings?.mj_thinking === true ? 2 : 0);
  if (isMidjourney(model)) return (mjSettings?.mj_speed ?? mjSettings) === "fast" ? 2 : 1.5;
  const spec = imageResolutionSpec(model);
  if (IMAGE_TIER_MODELS.has(model)) {
    const tier = String(resolution || spec.resolutions[0]).trim().toUpperCase();
    if (model === NANO_BANANA_3 && outputFormat === "svg") return svgReservations[tier] ?? NaN;
    if ((model === NANO_BANANA_3 || model === "gemini-nano-banana-2.1") && tier === "4K") return 2.5;
    if (model === "seedream-5-5") return (tier === "2K" ? 1.5 : 1) + (referenceCount >= seedreamThreshold(tier) ? 0.5 : 0);
    const index = Math.max(0, spec.resolutions.indexOf(tier));
    const rank = model.startsWith("seedream-") ? tier === "2K" ? 1 : 0 : index;
    return (referenceCount > 0 ? spec.referenceCreditCost ?? spec.creditCost : spec.creditCost) + rank * 0.5;
  }
  return referenceCount > 0 ? spec?.referenceCreditCost ?? spec?.creditCost ?? 1 : spec?.creditCost ?? 1;
}

// Quote the exact request, including the annotation preview but excluding the mask.
export function imageSubmissionPricing(model, body, platform) {
  if (!IMAGE_TIER_MODELS.has(model)) return {};
  if (!platform || !priceV4.has(model)) return {pricing_version:3};
  const references = body.reference_storage_paths?.length || body.reference_images_b64?.length ||
    Number(Boolean(body.previous_image || body.reference_b64));
  const tier = imagePriceTier(model, body.resolution, body.size, body.custom_width, body.custom_height);
  return {pricing_version:4, unit_credits:imageCreditCost(model, references, tier, body.output_format)};
}

export function imagePricingLabel(model) {
  if (model === MIDJOURNEY_V9) return "Fast 2 积分 / 张，高清每张加 1 积分，思考每张加 2 积分，可叠加，固定生成 4 张";
  if (isMidjourney(model)) return "Relax 1.5 积分 / 张，Fast 2 积分 / 张，常规生成固定 4 张";
  const spec = imageResolutionSpec(model);
  if (model === "seedream-5-5") return ["1K", "2K"].map(tier => {
    const threshold = seedreamThreshold(tier);
    return `${tier === "1K" ? "1K、1.5K" : tier} ${imageCreditCost(model, 0, tier)} 积分 / 张，参考图满 ${threshold} 张为 ${imageCreditCost(model, threshold, tier)} 积分 / 张`;
  }).join("；");
  if (IMAGE_TIER_MODELS.has(model)) return spec.resolutions.map(tier => `${tier} ${imageCreditCost(model, 0, tier)} 积分 / 张${spec.referenceCreditCost ? `，带图 ${imageCreditCost(model, 1, tier)} 积分 / 张` : ""}`).join("；");
  return `${imageCreditCost(model)} 积分 / 张${spec?.referenceCreditCost ? `，使用参考图 ${imageCreditCost(model, 1)} 积分 / 张` : ""}`;
}

export function imageSelectedPricingLabel(model, referenceCount = 0, resolution = "", outputFormat = "png", mjSettings) {
  const spec = imageResolutionSpec(model);
  if (spec?.fixedCount) {
    const cost = imageCreditCost(model, referenceCount, resolution, outputFormat, mjSettings);
    return `${midjourneyModeLabel(model, mjSettings)} · 固定生成 ${spec.fixedCount} 张 · 共 ${spec.fixedCount * cost} 积分`;
  }
  const tier = spec?.resolutions.includes(resolution) ? resolution : spec?.resolutions[0];
  if (model === NANO_BANANA_3 && outputFormat === "svg") {
    const cap = svgReservations[tier];
    return cap ? `SVG · ${tier} · 2–${cap} 积分 / 份，先预留 ${cap} 积分，按实结算并退回差额` : "SVG 仅支持 1K 或 2K";
  }
  if (model === "seedream-5-5") {
    const threshold = seedreamThreshold(tier);
    const detail = referenceCount >= threshold ? "已含多图费用" : `满 ${threshold} 张加 0.5 积分`;
    return `${tier} · ${imageCreditCost(model, referenceCount, tier)} 积分 / 张 · 参考图 ${referenceCount} 张（${detail}）`;
  }
  return `${tier && !spec.automaticResolution ? `${tier} · ` : ""}${imageCreditCost(model, referenceCount, tier)} 积分 / 张`;
}

export function imageSubmitPrice(model, referenceCount, resolution, format = "png", count = 1, mjSettings) {
  if (model === MIDJOURNEY_V9) return `${imageResolutionSpec(model).fixedCount * imageCreditCost(model, referenceCount, resolution, format, mjSettings)} 积分`;
  if (!priceV4.has(model)) return "";
  const unit = imageCreditCost(model, referenceCount, resolution, format);
  if (!Number.isFinite(unit)) return "";
  return format === "svg" ? `预留 ${unit} 积分` : `${count * unit} 积分`;
}

export function imageCatalogPricingLabel(model) {
  const normal = imagePricingLabel(model);
  if (model !== NANO_BANANA_3) return normal;
  return [normal, ...Object.keys(svgReservations).map(tier => imageSelectedPricingLabel(model, 0, tier, "svg"))].join("；");
}

export const DEFAULT_PLATFORM_MODEL = GPT26_IMAGE_MODELS[0].value;

export const PROVIDER_PRESETS = {
  jojo: {
    id: "jojo",
    label: "JOJO Code",
    description: "JOJO Code 的 OpenAI 图片兼容接口",
    endpoint: "https://api2.jojocode.com/v1/images/generations",
    model: "gpt-image-2.5-flare",
    authType: "bearer",
  },
  micu: {
    id: "micu",
    label: "米醋 API",
    description: "使用米醋 API 的 OpenAI 图片兼容接口",
    endpoint: "https://www.micuapi.ai/v1/images/generations",
    model: "gpt-image-2.5-flare",
    authType: "bearer",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    description: "使用 OpenRouter 的 OpenAI 图片兼容接口",
    endpoint: "https://openrouter.ai/api/v1/images",
    model: "openai/gpt-image-2.5-flare",
    authType: "bearer",
  },
  custom: {
    id: "custom",
    label: "自定义中转站",
    description: "接入其他 OpenAI 兼容图片生成服务",
    endpoint: "",
    model: "",
    authType: "bearer",
  },
};

export const EMPTY_PROVIDER_CONFIG = {
  preset: "custom",
  endpoint: "",
  model: "",
  authType: "bearer",
  apiKey: "",
};

export function loadProviderConfig(profile) {
  try {
    const parsed = profile ?? JSON.parse(window.sessionStorage.getItem(PROVIDER_STORAGE_KEY));
    if (!parsed) return EMPTY_PROVIDER_CONFIG;
    const migrated = { ...EMPTY_PROVIDER_CONFIG, ...parsed };
    if (isRetiredImageModel(migrated.model)) migrated.model = "";
    if (migrated.preset === "openrouter") {
      if (migrated.endpoint === "https://openrouter.ai/api/v1/images/generations") {
        migrated.endpoint = PROVIDER_PRESETS.openrouter.endpoint;
      }
      if (migrated.model === "gpt-image-2.5-flare") {
        migrated.model = PROVIDER_PRESETS.openrouter.model;
      }
    }
    return { ...migrated, ...savedImageModelFields(migrated) };
  } catch {
    return EMPTY_PROVIDER_CONFIG;
  }
}

export function isProviderConfigComplete(config) {
  return Boolean(config?.apiKey?.trim() && config?.endpoint?.trim() && config?.model?.trim());
}

export function buildProviderHeaders(config) {
  if (!isProviderConfigComplete(config)) return {};
  return {
    "X-Provider-Api-Key": config.apiKey.trim(),
    "X-Provider-Endpoint": config.endpoint.trim(),
    "X-Provider-Model": config.model.trim(),
    "X-Provider-Auth-Type": config.authType || "bearer",
  };
}

// Used only for GET recovery of an existing task. A retired model does not
// need to reappear in the creation picker to query with the original Key.
export function buildImageTaskProviderHeaders(config, model) {
  const queryConfig = isRetiredImageModel(model) ? { ...config, model } : config;
  if (queryConfig?.model !== model || !isProviderConfigComplete(queryConfig)) return null;
  return buildProviderHeaders(queryConfig);
}

export function getProviderDisplayName(config, serverHost = "") {
  if (isProviderConfigComplete(config)) {
    try {
      return new URL(config.endpoint).hostname;
    } catch {
      return "自定义中转站";
    }
  }
  return serverHost || "服务器图片服务";
}
