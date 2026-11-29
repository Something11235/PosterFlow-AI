export const announcementImageAccept = "image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp";

export function announcementImageError(file) {
  if (!file.size) return "所选图片是空文件，请重新选择。";
  if (file.size > 4 * 1024 * 1024) return "公告图片最大为 4 MiB，请缩小后重新选择。";
  const supported = file.type && file.type !== "application/octet-stream"
    ? ["image/jpeg", "image/png", "image/webp"].includes(file.type.toLowerCase())
    : /\.(?:png|jpe?g|webp)$/i.test(file.name);
  return supported ? "" : "请选择 PNG、JPG 或 WebP 静态图片。";
}
