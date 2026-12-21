import { prepareReferenceImage } from "./referenceImage.js";
import { attachmentMB } from "./aiChat.js";

export const maxChatImages = 4;
export const chatImageTypes = "image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp,image/heic,image/heif,.heic,.heif";
const imageLimit = attachmentMB * 1024 * 1024;
const genericType = type => !type || type === "application/octet-stream";
const maxSide = 1536;
const maxEncoded = 780000;

export function isChatImage(file) {
  return file.type?.startsWith("image/") || (genericType(file.type) && /\.(?:jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i.test(file.name));
}

export function pastedChatImages(clipboard) {
  const files = Array.from(clipboard?.files || []).filter(isChatImage);
  if (files.length) return files;
  return Array.from(clipboard?.items || [])
    .filter(item => item.kind === "file" && isChatImage(item))
    .map(item => item.getAsFile()).filter(Boolean);
}

export async function encodeChatImage(file) {
  if (file.size > imageLimit) throw new Error("图片超过 "+attachmentMB+" MB，请压缩后添加。");
  if (/^image\/hei[cf]$/.test(file.type) || /\.hei[cf]$/i.test(file.name)) {
    // Reuse the local photo decoder on browsers without native HEIF support.
    file = await prepareReferenceImage(file, {maxBytes:imageLimit});
  } else if (!genericType(file.type) && !chatImageTypes.split(",").includes(file.type) && !["image/jpg","image/x-png"].includes(file.type)) {
    throw new Error("图片格式不受支持，请改用 PNG、JPEG 或 WebP。");
  }
  const source = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = source;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", {alpha:false});
    const longest = Math.max(image.naturalWidth,image.naturalHeight);
    if (!ctx || !longest) throw new Error();
    // Prefer legible screenshot text. Only shrink again when even a lower
    // JPEG quality cannot fit the request's per-image size limit.
    for (let side = Math.min(longest,maxSide); side > 0; side = Math.floor(side * .75)) {
      canvas.width = Math.max(1,Math.round(image.naturalWidth * side / longest));
      canvas.height = Math.max(1,Math.round(image.naturalHeight * side / longest));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for (const quality of [.92,.82,.68]) {
        const data = canvas.toDataURL("image/jpeg",quality);
        if (!data.startsWith("data:image/jpeg;base64,")) throw new Error();
        if (data.length <= maxEncoded) return data;
      }
    }
    throw new Error();
  } catch {
    throw new Error("无法读取图片，请换一张清晰的截图或使用 PNG、JPEG 格式。");
  } finally {
    URL.revokeObjectURL(source);
  }
}
