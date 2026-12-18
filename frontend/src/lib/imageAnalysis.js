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
