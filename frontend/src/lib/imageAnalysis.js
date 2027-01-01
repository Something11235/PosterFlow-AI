import { IMAGE_RATIOS, isMidjourney } from "./provider.js";
import instructions from "../../../backend/image_reverse_prompt.json" with { type: "json" };

export function reversePreview({ focus, target, language, note, width, height }) {
  const fields = {
    ratio: width && height ? imageGeometry(width, height, []).ratio : "〔选图后显示〕",
    focus: instructions.focus[focus],
    target: instructions.target[target],
    language: instructions.language[language],
  };
  const system = instructions.system.join("\n").replace(/\$([a-z]+)/g, (_, key) => fields[key]);
  const user = instructions.user + (note ? "\n" + instructions.notePrefix + note : "");
  return { system, user };
}

export function reverseTarget(model) {
  if (isMidjourney(model)) return "mj";
  if (model?.startsWith("seedream-")) return "seedream";
  if (/^(gpt-image-|gemini-nano-banana-)/.test(model)) return "natural";
  return "general";
}

export function imageGeometry(width, height, ratios) {
  let a = width, b = height;
  while (b) [a, b] = [b, a % b];
  let nearest = "", distance = Infinity;
  for (const key of ratios) {
    if (!IMAGE_RATIOS[key]) continue;
    const [x, y] = IMAGE_RATIOS[key].split(":").map(Number);
    const delta = Math.abs(Math.log((width * y) / (height * x)));
    if (delta < distance) { nearest = key; distance = delta; }
  }
  return { ratio: width / a + ":" + height / a, nearest, exact: distance === 0 };
}

// Quantize a small local preview, then refine dominant colors by pixel count.
// Transparent areas are excluded, not counted as black.
export function dominantColors(pixels) {
  const bins = new Map();
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const key = (pixels[i] >> 4) * 256 + (pixels[i + 1] >> 4) * 16 + (pixels[i + 2] >> 4);
    const bin = bins.get(key) || { rgb: [0, 0, 0], count: 0 };
    for (let k = 0; k < 3; k++) bin.rgb[k] += pixels[i + k];
    bin.count++;
    bins.set(key, bin);
  }
  const samples = [...bins.values()].sort((a, b) => b.count - a.count);
  if (!samples.length) return [];
  const distance = (a, b) => (a[0]-b[0])**2 + (a[1]-b[1])**2 + (a[2]-b[2])**2;
  let centers = [];
  for (const s of samples) {
    s.rgb = s.rgb.map(v => v / s.count);
    if (centers.length < 5 && centers.every(c => distance(c, s.rgb) > 20**2)) centers.push(s.rgb);
  }
  let groups;
  for (let pass = 0; pass < 5; pass++) {
    groups = centers.map(() => ({ rgb: [0, 0, 0], count: 0 }));
    for (const s of samples) {
      let best = 0;
      for (let i = 1; i < centers.length; i++) {
        if (distance(s.rgb, centers[i]) < distance(s.rgb, centers[best])) best = i;
      }
      const group = groups[best];
      group.count += s.count;
      for (let k = 0; k < 3; k++) group.rgb[k] += s.rgb[k] * s.count;
    }
    groups = groups.filter(g => g.count);
    for (const g of groups) g.rgb = g.rgb.map(v => v / g.count);
    centers = groups.map(g => g.rgb);
  }
  const total = groups.reduce((sum, g) => sum + g.count, 0);
  return groups.sort((a, b) => b.count - a.count).map(g => ({
    hex: "#" + g.rgb.map(v => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase(),
    percent: Math.round(100 * g.count / total),
  }));
}

export function sampleImage(image) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 80;
  const ctx = canvas.getContext("2d");
  if (!ctx) return [];
  // Avoid synthesizing new colors along high-contrast boundaries.
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image, 0, 0, 80, 80);
  return dominantColors(ctx.getImageData(0, 0, 80, 80).data);
}

// The server accepts one normalized image. Never submit the original file, metadata or URL.
const LONG_EDGE = 1536;
const MAX_ENCODED = 2 * 1024 * 1024; // 1.5 MiB of JPEG after base64 decoding.

export function analysisDimensions(width, height) {
  if (!(width > 0 && height > 0) || !Number.isSafeInteger(width) || !Number.isSafeInteger(height)) {
    throw new Error("图片尚未读取完成。");
  }
  const scale = Math.min(1, LONG_EDGE / Math.max(width, height));
  return [width, height].map(value => Math.max(1, Math.round(value * scale)));
}

export function analysisImageData(image) {
  const canvas = document.createElement("canvas");
  const [width, height] = analysisDimensions(image.naturalWidth, image.naturalHeight);
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("浏览器暂时无法处理图片，请重试。");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image, 0, 0, width, height);
    const prefix = "data:image/jpeg;base64,";
    for (const quality of [0.92, 0.82, 0.7, 0.55]) {
      const data = canvas.toDataURL("image/jpeg", quality);
      if (data.startsWith(prefix) && data.length > prefix.length && data.length - prefix.length <= MAX_ENCODED) return data;
    }
    throw new Error("图片压缩失败，请换一张较小的图片。");
  } finally {
    canvas.width = canvas.height = 0;
  }
}

// Remember only the lookup token in this tab. An interrupted POST must not be resubmitted automatically.
const pendingKey = owner => "posterflow.image-analysis.pending." + owner;
export function readAnalysisTask(owner) {
  if (!owner) return null;
  try {
    const id = sessionStorage.getItem(pendingKey(owner));
    if (/^[0-9a-f-]{36}$/i.test(id)) {
      return { id };
    }
  } catch { /* Storage may be disabled. */ }
  return null;
}

export function rememberAnalysisTask(owner, { id }) {
  try { sessionStorage.setItem(pendingKey(owner), id); }
  catch { /* A status lookup still works while the panel stays open. */ }
}

export function clearAnalysisTask(owner, id) {
  try {
    if (readAnalysisTask(owner)?.id === id) sessionStorage.removeItem(pendingKey(owner));
  } catch { /* The current panel remains usable. */ }
}
