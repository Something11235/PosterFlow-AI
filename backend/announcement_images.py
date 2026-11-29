"""Prepare administrator-supplied announcement artwork for inline display."""

import base64
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError


MAX_UPLOAD_BYTES = 4 * 1024 * 1024
MAX_STORED_BYTES = 2 * 1024 * 1024
MAX_PIXELS = 16_000_000
FORMATS = ("JPEG", "PNG", "WEBP")


def prepare_image(stream):
    data = stream.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise ValueError("公告图片最多 4 MiB。")
    try:
        with Image.open(BytesIO(data), formats=FORMATS) as source:
            if source.width * source.height > MAX_PIXELS:
                raise ValueError("公告图片最多 1600 万像素。")
            if getattr(source, "is_animated", False):
                raise ValueError("请选择静态公告图片。")
            source.verify()
        with Image.open(BytesIO(data), formats=FORMATS) as source:
            upright = ImageOps.exif_transpose(source)
            alpha = "A" in upright.getbands() or "transparency" in upright.info
            image = upright.convert("RGBA" if alpha else "RGB")
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, SyntaxError, EOFError) as exc:
        raise ValueError("无法读取公告图片，请选择有效的 PNG、JPEG 或 WebP 文件。") from exc

    # Preserve fine lettering and QR codes at their native resolution whenever possible.
    image.thumbnail((16383, 16383), Image.Resampling.LANCZOS)
    image.info.clear()
    while True:
        output = BytesIO()
        image.save(output, "WEBP", quality=92, method=4)
        if output.tell() <= MAX_STORED_BYTES:
            return base64.b64encode(output.getvalue()).decode("ascii")
        ratio = min(0.85, (MAX_STORED_BYTES / output.tell()) ** 0.5 * 0.95)
        image.thumbnail((max(1, int(image.width * ratio)), max(1, int(image.height * ratio))),
                        Image.Resampling.LANCZOS)


def with_image_url(announcement, *, admin=False):
    if "image_version" not in announcement:
        return announcement
    row = announcement.copy()
    version = row.pop("image_version")
    prefix = "/api/admin" if admin else "/api"
    row["image_url"] = f"{prefix}/announcements/{row['id']}/image?v={version}" if version else None
    if "image_versions" in row:
        versions = row.pop("image_versions")
        row["image_urls"] = [f"{prefix}/announcements/{row['id']}/image?v={v}" for v in versions]
    return row
