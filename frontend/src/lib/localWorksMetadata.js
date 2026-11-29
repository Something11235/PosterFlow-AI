const extensions = new Map(Object.entries({
  "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif",
  "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg", "audio/flac": "flac", "audio/aac": "aac",
  "audio/mp4": "m4a", "audio/webm": "webm", "video/mp4": "mp4", "video/webm": "webm",
  "video/quicktime": "mov", "video/ogg": "ogv",
}));
const aliases = new Map(Object.entries({
  "image/jpg": "image/jpeg", "audio/mp3": "audio/mpeg", "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav", "audio/vnd.wave": "audio/wav", "audio/x-flac": "audio/flac",
  "audio/x-m4a": "audio/mp4", "audio/x-aac": "audio/aac", "video/x-m4v": "video/mp4",
}));

function mime(value) {
  const base = typeof value === "string" ? value.split(";")[0].trim().toLowerCase() : "";
  return aliases.get(base) || base;
}

function mediaHeaderMatches(type, bytes) {
  const word = (offset, count = 4) => String.fromCharCode(...bytes.subarray(offset, offset + count));
  const starts = (...prefix) => prefix.every((byte, i) => byte === bytes[i]);
  switch (type) {
    case "image/png": return starts(137, 80, 78, 71, 13, 10, 26, 10);
    case "image/jpeg": return starts(255, 216, 255);
    case "image/webp": return word(0) === "RIFF" && word(8) === "WEBP";
    case "image/gif": return ["GIF87a", "GIF89a"].includes(word(0, 6));
    case "audio/wav": return ["RIFF", "RF64", "RIFX"].includes(word(0)) && word(8) === "WAVE";
    case "audio/flac": return word(0) === "fLaC";
    case "audio/mpeg": return word(0, 3) === "ID3" || (bytes[0] === 255 && (bytes[1] & 224) === 224 && (bytes[1] & 24) !== 8 && (bytes[1] & 6) !== 0);
    case "audio/aac": return word(0) === "ADIF" || word(0, 3) === "ID3" || (bytes[0] === 255 && (bytes[1] & 246) === 240);
    case "audio/ogg":
    case "video/ogg": return word(0) === "OggS";
    case "audio/webm":
    case "video/webm": return starts(0x1a, 0x45, 0xdf, 0xa3);
    case "audio/mp4":
    case "video/quicktime":
    case "video/mp4":
    case "image/avif": {
      if (word(4) !== "ftyp" || bytes.length < 16) {
        return type === "video/quicktime" && ["moov", "mdat", "wide"].includes(word(4));
      }
      const boxSize = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
      const brands = [word(8)];
      for (let i = 16; i + 4 <= Math.min(boxSize, bytes.length); i += 4) brands.push(word(i));
      const avif = brands.some(brand => brand === "avif" || brand === "avis");
      if (type === "image/avif") return avif;
      if (avif || brands.some(brand => /^(hei[cxsm]|hev[cxms]|mif1|msf1)$/.test(brand))) return false;
      return type === "video/quicktime" ? brands.includes("qt  ") : !brands.includes("qt  ");
    }
    default: return false;
  }
}

// Fetches can return empty or octet-stream Content-Type even on valid media.
// A more specific declaration must match both the requested kind and bytes.
export function detectLocalWorkMime(kind, bytes, declaredType = "") {
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array)) return "";
  const declared = mime(declaredType);
  if (declared && declared !== "application/octet-stream") {
    return declared.split("/")[0] === kind && mediaHeaderMatches(declared, bytes) ? declared : "";
  }
  for (const type of extensions.keys()) {
    if (type.split("/")[0] === kind && mediaHeaderMatches(type, bytes)) return type;
  }
  return "";
}

export function requireKey(key) {
  if (typeof key !== "string" || !key.trim()) throw new Error("本地作品的账户或编号无效。");
  return key;
}

function safeFilename(name, type) {
  const basename = (name || "").split(/[\\/]/).pop();
  let stem = basename.replace(/\.[^.]*$/, "").replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, "-")
    .replace(/^[. ]+|[. ]+$/g, "") || "作品";
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem)) stem = "_" + stem;
  return stem + "." + extensions.get(type);
}

function textField(value) {
  if (value == null) return "";
  if (typeof value !== "string") throw new Error("本地作品的文字资料无效。");
  return value;
}

function parameters(value) {
  if (value == null) return {};
  if (Object.prototype.toString.call(value) !== "[object Object]") throw new Error("本地作品的生成参数无效。");
  try {
    return JSON.parse(JSON.stringify(value, (_key, item) => {
      if (typeof item === "function" || typeof item === "symbol" || typeof item === "undefined" ||
          (typeof item === "number" && !Number.isFinite(item)) ||
          (item && typeof item === "object" && !Array.isArray(item) && Object.prototype.toString.call(item) !== "[object Object]")) {
        throw new Error();
      }
      return item;
    }));
  } catch { throw new Error("本地作品的生成参数必须可以保存为 JSON。"); }
}

export function normalizeMetadata(metadata) {
  const id = requireKey(metadata?.id);
  const type = mime(metadata.type);
  if (!extensions.has(type) || type.split("/")[0] !== metadata.kind) throw new Error("本地作品的媒体类型不匹配。");
  if (!Number.isSafeInteger(metadata.size) || metadata.size < 1) throw new Error("本地作品的文件大小无效。");
  const date = typeof metadata.createdAt === "string" && /T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(metadata.createdAt)
    ? new Date(metadata.createdAt) : null;
  if (!date || !Number.isFinite(date.getTime())) throw new Error("本地作品的创建时间无效。");
  return { id, kind: metadata.kind, title: textField(metadata.title), prompt: textField(metadata.prompt),
    model: textField(metadata.model), parameters: parameters(metadata.parameters), createdAt: date.toISOString(),
    filename: safeFilename(textField(metadata.filename), type), size: metadata.size, type };
}

export async function prepareRecord({ metadata, blob }) {
  if (!metadata || !(blob instanceof Blob) || !blob.size) throw new Error("本地作品缺少媒体文件或资料。");
  metadata = normalizeMetadata(metadata);
  const declared = mime(blob.type);
  if (declared && declared !== "application/octet-stream" && declared !== metadata.type) throw new Error("本地作品的媒体类型不匹配。");
  if (metadata.size !== blob.size) throw new Error("本地作品的文件大小与资料不符。");
  const bytes = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
  if (!detectLocalWorkMime(metadata.kind, bytes, metadata.type)) throw new Error("本地作品的文件内容与媒体类型不符。");
  return { metadata, blob: blob.type === metadata.type ? blob : blob.slice(0, blob.size, metadata.type) };
}
