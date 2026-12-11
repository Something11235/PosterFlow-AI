"""Bounded private reference uploads; a development-only relay when Storage is absent."""

import hashlib
import io
import math
import os
from pathlib import Path
import re
import secrets
import struct
import tempfile
import time
from uuid import uuid4

from flask import request, url_for
from itsdangerous import BadData, URLSafeTimedSerializer
from PIL import Image
from tinytag import TinyTag

try:
    from backend import seed_audio as api
    from backend.seed_audio_store import local_db
    from backend.video_references import mp4_metadata
except ModuleNotFoundError:
    import seed_audio as api
    from seed_audio_store import local_db
    from video_references import mp4_metadata

# Keep direct uploads within the project's 50 MiB Storage ceiling.
LIMITS = {"audio": 50 << 20, "video": 50 << 20, "image": 20 << 20, "subtitle": 1 << 20}
TYPES = {
    "audio": {
        "mp3": "audio/mpeg",
        "wav": "audio/wav",
        "m4a": "audio/mp4",
        "flac": "audio/flac",
        "ogg": "audio/ogg",
    },
    "video": {"mp4": "video/mp4", "mov": "video/quicktime", "webm": "video/webm"},
    "image": {
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "png": "image/png",
        "webp": "image/webp",
        "gif": "image/gif",
    },
    "subtitle": {"srt": "application/x-subrip"},
}
LOCAL_LIMITS = {"audio": 15 << 20, "video": 50 << 20, "image": 20 << 20, "subtitle": 1 << 20}


def webm_duration_ms(data):
    """Read WebM Segment Info without decoding media; live recordings may have no Duration."""
    view = memoryview(data)
    count = 0

    def vint(start, end, identifier=False):
        if start >= end or not view[start]:
            raise ValueError("invalid EBML integer")
        width = 9 - view[start].bit_length()
        if width > (4 if identifier else 8) or start + width > end:
            raise ValueError("truncated EBML integer")
        value = int.from_bytes(view[start : start + width], "big")
        if not identifier:
            value &= (1 << (width * 7)) - 1
            if value == (1 << (width * 7)) - 1:
                value = None
        return value, start + width

    def elements(start, end):
        nonlocal count
        while start < end:
            count += 1
            if count > 10000:
                raise ValueError("excessive EBML elements")
            kind, pos = vint(start, end, True)
            size, pos = vint(pos, end)
            stop = end if size is None else pos + size
            if stop > end:
                raise ValueError("invalid EBML element length")
            yield kind, pos, stop
            start = stop

    for tag, start, stop in elements(0, len(view)):
        if tag != 0x18538067:  # Segment
            continue
        for inner, a, b in elements(start, stop):
            if inner != 0x1549A966:  # Info
                continue
            scale, ticks = 1_000_000, None
            for item, left, right in elements(a, b):
                if item == 0x2AD7B1 and 0 < right - left <= 8:  # TimestampScale (ns)
                    scale = int.from_bytes(view[left:right], "big")
                elif item == 0x4489 and right - left in (4, 8):  # Duration
                    (ticks,) = struct.unpack(">f" if right - left == 4 else ">d", view[left:right])
            if ticks is not None and math.isfinite(ticks) and ticks > 0 and scale > 0:
                return round(ticks * scale / 1_000_000)
    raise ValueError("WebM duration unavailable")


class References:
    def __init__(self, server):
        self.server = server

    @property
    def storage(self):
        return bool(self.server.SUPABASE_STORAGE_ENABLED and self.server.SUPABASE_STORAGE_SERVICE_KEY)

    @property
    def available(self):
        return self.storage or bool(local_db())

    def directory(self):
        path = Path(local_db()).resolve().parent / "seed-audio-uploads"
        path.mkdir(parents=True, exist_ok=True)
        return path

    def signer(self):
        if self.storage:
            secret = self.server.SUPABASE_STORAGE_SERVICE_KEY
        elif local_db():
            keyfile = self.directory() / ".signing-key"
            if not keyfile.exists():
                # Publish a fully written key even when several workers start together.
                with tempfile.NamedTemporaryFile(dir=keyfile.parent, delete=False) as file:
                    file.write(secrets.token_bytes(32))
                try:
                    os.link(file.name, keyfile)
                except FileExistsError:
                    pass
                finally:
                    os.unlink(file.name)
            secret = keyfile.read_bytes()
        else:
            raise api.MusicError("SEED_AUDIO_STORAGE", "上传服务尚未配置。", 503)
        return URLSafeTimedSerializer(secret, salt="posterflow.seed-audio.upload.v1")

    def read_ticket(self, ticket, owner=None):
        try:
            data = self.signer().loads(ticket, max_age=7200)
            if owner is not None and data["scope"] != hashlib.sha256(owner.encode()).hexdigest():
                raise ValueError()
            return data
        except (BadData, ValueError, TypeError, KeyError):
            raise api.MusicError("SEED_AUDIO_UPLOAD_INVALID", "素材凭证无效或已过期。", 403) from None

    def pricing_durations(self, raw, params, durations, owner=None):
        """Resolve receipts before browser estimates; no network access for supplied URLs."""
        urls = {(kind, url) for kind in ("video", "audio") for url in params.get(kind + "_urls", [])}
        hints = raw.get("duration_hints", [])
        tokens = raw.get("reference_receipts", [])
        if not isinstance(hints, list) or len(hints) > 7 or not isinstance(tokens, list) or len(tokens) > 7:
            api.invalid("素材时长或凭证数量无效。")
        estimates = {}
        for item in hints:
            if not isinstance(item, dict):
                api.invalid("素材时长格式无效。")
            kind, url, ms = (item.get(key) for key in ("kind", "url", "duration_ms"))
            if not isinstance(kind, str) or not isinstance(url, str) or (kind, url) not in urls:
                api.invalid("素材时长与本次请求不匹配。")
            if type(ms) is not int or ms <= 0 or url in estimates:
                api.invalid("每份素材须提供一个有效的毫秒时长。")
            estimates[url] = ms
        if tokens:
            hashes = {(kind, hashlib.sha256(url.encode()).hexdigest()): url for kind, url in urls}
            expected_owner = hashlib.sha256(owner.encode()).hexdigest() if owner is not None else None
            for token in tokens:
                try:
                    if not isinstance(token, str) or len(token) > 2048:
                        raise ValueError()
                    item = self.signer().loads(token, salt="seed-audio-duration-v1", max_age=7200)
                    if expected_owner is not None and item["scope"] != expected_owner:
                        raise ValueError()
                    url = hashes[(item["kind"], item["url_hash"])]
                    estimates[url] = item["duration_ms"]
                except (BadData, ValueError, KeyError, TypeError):
                    raise api.MusicError(
                        "SEED_AUDIO_RECEIPT_INVALID", "素材时长凭证无效、已过期或与本次请求不匹配。", 422
                    ) from None
        return {**estimates, **durations}

    def issue(self, raw, owner):
        kind = raw.get("kind")
        name = raw.get("filename")
        if not isinstance(kind, str) or kind not in TYPES or not isinstance(name, str) or len(name) > 240:
            api.invalid("文件名或素材类型无效。")
        name = re.split(r"[/\\]", name)[-1]
        ext = name.rsplit(".", 1)[-1].lower()
        if ext not in TYPES[kind]:
            api.invalid("不支持该素材文件格式。")
        mime = TYPES[kind][ext]
        size = raw.get("size")
        cap = LIMITS[kind] if self.storage else LOCAL_LIMITS[kind]
        if type(size) is not int or not 0 < size <= cap:
            api.invalid(f"此类上传文件最多 {cap // (1 << 20)} MB。较大的素材可使用可播放的公网链接。")
        if (
            not self.storage
            and local_db()
            and (kind == "subtitle" or ext in ("flac", "ogg", "gif"))
            and not os.getenv("SEED_AUDIO_PUBLIC_BASE_URL")
        ):
            raise api.MusicError(
                "SEED_AUDIO_UPLOAD_URL_REQUIRED",
                "本机未配置可公开读取的素材存储，请填写公网链接或配置 Supabase Storage。",
                422,
            )
        scope = hashlib.sha256(owner.encode()).hexdigest()
        file_id = f"{int(time.time())}-{uuid4().hex}.{ext}"
        record = {"id": file_id, "kind": kind, "name": name, "mime": mime, "size": size, "scope": scope}
        token = self.signer().dumps(record)
        if self.storage:
            signed = self.server._supabase_create_signed_upload(self.path(record))["signed_url"]
        else:
            self.prune()
            signed = url_for("seed_audio.put_local", ticket=token)
        return {"upload_ticket": token, "signed_url": signed, "content_type": mime}

    @staticmethod
    def path(r):
        return f"posterflow/seed-audio-{r['scope']}/references/{r['id']}"

    def prune(self):
        now = time.time()
        for p in self.directory().glob("[0-9]*-*"):
            if (
                re.fullmatch(r"[0-9]{10}-[a-f0-9]{32}\.[a-z0-9]+", p.name)
                and now - p.stat().st_mtime > 3 * 86400
            ):
                p.unlink(missing_ok=True)

    def put(self, ticket):
        if self.storage or not local_db():
            raise api.MusicError("SEED_AUDIO_NOT_FOUND", "找不到该上传入口。", 404)
        r = self.read_ticket(ticket)
        request.max_content_length = r["size"]
        data = request.stream.read(r["size"] + 1)
        if len(data) != r["size"]:
            api.invalid("文件大小与上传声明不符。")
        path = self.directory() / r["id"]
        try:
            with path.open("xb") as f:
                f.write(data)
        except FileExistsError:
            if path.read_bytes() != data:
                api.invalid("该凭证已用于另一个文件。")

    def complete(self, owner, ticket, service):
        r = self.read_ticket(ticket, owner)
        if self.storage:
            data = bytearray()
            with self.server._supabase_download(self.path(r), stream=True) as response:
                for chunk in response.iter_content(65536):
                    if len(data) + len(chunk) > r["size"]:
                        api.invalid("上传文件超过声明大小。")
                    data.extend(chunk)
        else:
            p = self.directory() / r["id"]
            if not p.is_file():
                api.invalid("素材尚未上传。")
            data = p.read_bytes()
        if len(data) != r["size"]:
            api.invalid("上传文件尚未完整传输。")
        metadata = {}
        try:
            kind = r["kind"]
            ext = r["id"].rsplit(".", 1)[1]
            if kind == "audio":
                valid = {
                    "wav": data[:4] == b"RIFF" and data[8:12] == b"WAVE",
                    "mp3": data[:3] == b"ID3" or len(data) > 1 and data[0] == 255 and data[1] & 224 == 224,
                    "ogg": data[:4] == b"OggS",
                    "flac": data[:4] == b"fLaC",
                    "m4a": data[4:8] == b"ftyp",
                }
                if not valid.get(ext):
                    raise ValueError()
                tag = TinyTag.get(file_obj=io.BytesIO(data), tags=False)
                if (
                    not tag.duration
                    or not math.isfinite(tag.duration)
                    or tag.duration <= 0
                    or not tag.samplerate
                ):
                    raise ValueError()
                metadata["duration_ms"] = round(tag.duration * 1000)
            elif kind == "image":
                with Image.open(io.BytesIO(data)) as img:
                    if Image.MIME.get(img.format) != r["mime"]:
                        raise ValueError()
                    metadata.update(width=img.width, height=img.height)
                    img.verify()
            elif kind == "subtitle":
                text = data.decode("utf-8-sig")
                if not re.search(r"\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}", text):
                    raise ValueError()
            elif not (
                ext == "webm"
                and data[:4] == bytes.fromhex("1a45dfa3")
                or ext in ("mp4", "mov")
                and data[4:8] in (b"ftyp", b"moov", b"mdat", b"wide")
            ):
                raise ValueError()
            else:
                try:
                    metadata["duration_ms"] = (
                        webm_duration_ms(data) if ext == "webm" else mp4_metadata(data)["duration_ms"]
                    )
                except (ValueError, OverflowError):
                    # Fragmented movies and live WebM may omit duration; the browser can still measure playback.
                    pass
        except Exception:
            api.invalid("素材内容或格式无法识别。")
        if self.storage:
            url = self.server._supabase_create_signed_url(self.path(r), expires_in=3600)
        elif os.getenv("SEED_AUDIO_PUBLIC_BASE_URL"):
            base = api.media(os.environ["SEED_AUDIO_PUBLIC_BASE_URL"], "video").rstrip("/")
            url = base + url_for("seed_audio.get_local", ticket=ticket)
        else:
            result = api.request_api(
                "POST",
                "/uploads/" + {"audio": "audios", "video": "videos", "image": "images"}[r["kind"]],
                service,
                params={"retention_days": 3},
                files={"file": (r["name"], bytes(data), r["mime"])},
            )
            url = result["url"]
        if metadata.get("duration_ms", 0) > 0:
            metadata["duration_receipt"] = self.signer().dumps(
                {
                    "scope": r["scope"],
                    "kind": r["kind"],
                    "url_hash": hashlib.sha256(url.encode()).hexdigest(),
                    "duration_ms": metadata["duration_ms"],
                },
                salt="seed-audio-duration-v1",
            )
        return {
            "name": r["name"],
            "kind": r["kind"],
            "size": r["size"],
            "url": url,
            "content_type": r["mime"],
            **metadata,
        }
