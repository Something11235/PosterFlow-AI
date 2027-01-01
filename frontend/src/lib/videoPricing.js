import tiers from '../../../backend/video_reserve_tiers.json' with { type: 'json' };

// Offline defaults in USD/second (or USD/image). Only the public video config
// may override them. These estimates never determine the final charge.
const defaults = {
  'seedance-2-6': { '720P': .25272, '720P-input': .1512, '1080P': .62208, '1080P-input': .37424,
    '4K': 1.01088, '4K-input': .62208 },
  'seedance-2-6-flash': { '480P': .039936, '480P-input': .024576, '720P': .081216, '720P-input': .048384,
    '1080P': .163264, '1080P-input': .097216 },
  'muse-video-2-ext': { '720P': .012 },
  'seedance-2.0-mini': { '480P': .0181512, '480P-input': .011048, '720P': .0390344, '720P-input': .02376 },
  'seedance-2.0-fast': { '480P': .03984, '480P-input': .02368, '720P': .0856, '720P-input': .05128 },
  'seedance-2.0': { '480P': .066, '480P-input': .04, '720P': .142, '720P-input': .08584,
    '1080P': .3544, '1080P-input': .21568, '4K': .722, '4K-input': .44432 },
  'seedance-2.5': { '480P': .09608, '480P-input': .0576, '720P': .216, '720P-input': .1296,
    '1080P': .5346, '1080P-input': .3192 },
  'seedance-2-5-flash': { '480P': .06312, '480P-input': .0384, '720P': .14192, '720P-input': .0864 },
  'kling-v4.5-preview': { '480P': .05294, '1080P': .19853 },
  'happywan': { '480P': .04286, '720P': .08571, '1080P': .17143 },
  'happywan-prime': { '480P': .06429, '480P-input': .03857, '720P': .12857, '720P-input': .07714,
    '1080P': .25714, '1080P-input': .15429 },
  'MiniMax-H3': { '768P': .05712, '768P-input': .05712, '2K': .09144, '2K-input': .09144, image: .02288 },
  'MiniMax-H3-Max': { '480P': .03768, '480P-input': .04232, '768P': .05712, '768P-input': .11088,
    '1080P': .128, '1080P-input': .11936, image: .05712 },
  'gemini-omni-1.1-flash': { '360P': .0296, '720P': .088, '1080P': .132, '4K': .264 },
  'wan3.0-video': { '480P': .03288, '720P': .06575, '1080P': .1315 },
  'flux-3-video': { DRAFT: .048, 'V2V-DRAFT': .096, HD: .136, 'V2V-HD': .328, FHD: .232, 'V2V-FHD': .424 },
};

function unitPrice(model, tier, rates) {
  const fallback = defaults[model]?.[tier];
  if (!fallback) throw new Error('请选择有效的清晰度。');
  const value = rates?.[model]?.[tier];
  const price = Math.round(Number(typeof value === 'string' || typeof value === 'number' ? value : NaN) * 1e8);
  return BigInt(Number.isSafeInteger(price) && price > 0 ? price : Math.round(fallback * 1e8));
}

const ceil = (a,b) => (a + b - 1n) / b;

// The original cost-based hold remains the ceiling, including per-model time rounding.
// The new tiers use the displayed estimate, in half credits, exactly as the reservation RPC does.
function reserveHalves(model, tier, automatic, referenceMs, halves, ceiling) {
  const fixed = tiers[model]?.fixedPercent;
  if (fixed == null || tier === '4K' || tier === '4K-input') return ceiling;
  const pct = automatic || referenceMs > 0 ? 20 : fixed;
  const amount = ceil(halves * BigInt(100 + pct), 100n);
  return amount < ceiling ? amount : ceiling;
}

// Rate precision 10⁻⁸ USD times milliseconds gives 10⁻¹¹ USD.
export function videoCost(model, rates, { tier, outputMs, referenceMs = 0, inputTier = tier, extraImages = 0, wholeSeconds = false, automatic = false }) {
  const outputRate = unitPrice(model, tier, rates);
  let cost = BigInt(outputMs) * outputRate;
  if (referenceMs) cost += BigInt(referenceMs) * unitPrice(model, inputTier, rates);
  if (extraImages) cost += BigInt(extraImages * 1000) * unitPrice(model, 'image', rates);
  const perSecond = outputRate * 1000n;
  const reserveCost = wholeSeconds ? ceil(cost, perSecond) * perSecond : cost;
  const scale = 38n * 100000000000n;
  const rounded = ceil(cost * 1680n, scale);
  const ceiling = ceil(reserveCost * 1680n * 8n, scale * 5n);
  const halves = Number(rounded);
  const reserved = Number(reserveHalves(model, tier, automatic, referenceMs, rounded, ceiling));
  return { units: halves * 5000, text: String(halves / 2), reservedUnits: reserved * 5000, reservedText: String(reserved / 2) };
}
