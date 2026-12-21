"""Public, independently retained copies of works explicitly shared by their owners."""
import base64
import http.client
import io
import json
import os
import re
import shutil
import tempfile
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from time import monotonic
from urllib.parse import urljoin, urlsplit, urlunsplit
from uuid import UUID, uuid4

from flask import Blueprint, abort, send_from_directory
from PIL import Image
import requests

try:
    from .community_routes import local_request
    from .community_store import CommunityError
    from .tavern_routes import PinnedConnection, TavernError, resolve_public_host
except ImportError:
    from community_routes import local_request
    from community_store import CommunityError
    from tavern_routes import PinnedConnection, TavernError, resolve_public_host

ROOT = Path(__file__).resolve().parents[1]
LOCAL_PREFIX = "/api/community/local-media"
LIMITS = {"image": 32 << 20, "music": 96 << 20, "video": 256 << 20}
DEMO_FILES = {"image": "coast.png", "music": "coast.wav", "video": "coast.mp4"}
SETTINGS = ("SUPABASE_URL", "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "COMMUNITY_STORAGE_URL",
            "COMMUNITY_STORAGE_SECRET_KEY", "COMMUNITY_STORAGE_BUCKET")
BUCKETS = {"posterflow-community", "posterflow-community-preview"}
TUS_CHUNK = 6 * 1024 * 1024
_active_write = ContextVar("community_media_write", default=None)
ASSET_NAME = re.compile(r"asset\.(?:[0-9a-f]{32}\.)?(?:png|jpg|gif|webp|wav|mp3|flac|ogg|m4a|mp4|mov|webm|json)")


@contextmanager
def publishing(post_id, claim, before_write):
    """Associate all outputs of this request with its own recoverable copy."""
    token = _active_write.set((str(UUID(post_id)), UUID(claim).hex, before_write))
    try:
        yield
    finally:
        _active_write.reset(token)


def local_demo():
    return os.getenv("COMMUNITY_LOCAL_DEMO") == "1" and not os.getenv("VERCEL")


def _directory():
    return Path(os.getenv("COMMUNITY_LOCAL_MEDIA_DIR") or ROOT / "artifacts/community-preview/media")


def storage_mode():
    project, key = _credentials()
    if project and key:
        try:
            _storage_base()
        except ValueError:
            return "unconfigured"
        return "supabase"
    if not project and not key and local_demo():
        return "local"
    return "unconfigured"


def _credentials():
    project = os.getenv("COMMUNITY_STORAGE_URL", "").strip()
    secret = os.getenv("COMMUNITY_STORAGE_SECRET_KEY", "").strip()
    if project or secret:
        return project, secret
    return (os.getenv("SUPABASE_URL", "").strip(),
            os.getenv("SUPABASE_SECRET_KEY", "").strip() or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip())


def _bucket():
    bucket = (os.getenv("COMMUNITY_STORAGE_BUCKET", "").strip() or "posterflow-community")
    if bucket not in BUCKETS:
        raise ValueError("请选择作品广场专用的公开存储桶。")
    return bucket


def _storage_base():
    _bucket()
    base = _credentials()[0].rstrip("/")
    address = urlsplit(base)
    local_http = local_demo() and address.scheme == "http" and address.hostname in ("localhost", "127.0.0.1", "::1")
    if (address.scheme != "https" and not local_http or not address.hostname or address.path or
            address.username is not None or address.password is not None or address.query or address.fragment):
        raise ValueError("Supabase 项目地址无效。")
    return base + "/storage/v1"


def _request(method, url, *, headers=None, **kwargs):
    key = _credentials()[1]
    auth = {"apikey": key}
    if not key.startswith("sb_secret_"):
        auth["Authorization"] = "Bearer " + key
    response = requests.request(method, url, headers={**auth, **(headers or {})}, timeout=(8, 60),
                                allow_redirects=False, **kwargs)
    if response.status_code == 413:
        response.close()
        raise CommunityError("ASSET_TOO_LARGE", "文件超过 Supabase 项目或广场存储桶的单文件上限。", 413)
    if not 200 <= response.status_code < 300:
        status = response.status_code
        response.close()
        raise OSError(f"Supabase Storage 返回 HTTP {status}。")
    return response


def _upload(stream, key, mime):
    base = _storage_base()
    bucket = _bucket()
    size = stream.seek(0, os.SEEK_END)
    stream.seek(0)
    if size <= TUS_CHUNK:
        _request("POST", f"{base}/object/{bucket}/{key}", data=stream,
                 headers={"Content-Type": mime, "Cache-Control": "max-age=60", "x-upsert": "false"}).close()
        return

    # Supabase's resumable endpoint requires 6 MiB chunks (except the last).
    endpoint = base + "/upload/resumable"
    origin = urlsplit(endpoint)
    trusted_origins = {origin.netloc}
    if origin.scheme == "https" and re.fullmatch(r"[a-z0-9]+\.supabase\.co", origin.netloc):
        direct = origin.netloc.replace(".supabase.co", ".storage.supabase.co")
        trusted_origins.add(direct)
        endpoint = urlunsplit((origin.scheme, direct, origin.path, "", ""))
    metadata = {"bucketName": bucket, "objectName": key, "contentType": mime, "cacheControl": "60"}
    encoded = ",".join(name + " " + base64.b64encode(value.encode()).decode() for name, value in metadata.items())
    tus = {"Tus-Resumable": "1.0.0"}
    with _request("POST", endpoint, headers={**tus, "Upload-Length": str(size), "Upload-Metadata": encoded}) as response:
        location = urljoin(endpoint, response.headers.get("Location", ""))
    target = urlsplit(location)
    if (target.scheme != origin.scheme or target.netloc not in trusted_origins or target.query or target.fragment or
            not target.path.startswith(origin.path + "/")):
        raise ValueError("Supabase 分块上传地址无效。")
    offset = 0
    while offset < size:
        stream.seek(offset)
        part = stream.read(TUS_CHUNK)
        if not part:
            raise OSError("原文件传输中断。")
        options = {**tus, "Content-Type":"application/offset+octet-stream", "Upload-Offset":str(offset)}
        for attempt in range(2):
            try:
                with _request("PATCH", location, headers=options, data=part) as response:
                    saved = int(response.headers["Upload-Offset"])
            except (OSError, requests.RequestException):
                if attempt:
                    raise
                # A lost response may already have committed this chunk.
                with _request("HEAD", location, headers=tus) as response:
                    saved = int(response.headers["Upload-Offset"])
                if saved == offset:
                    continue
            if saved != offset + len(part):
                raise OSError("Supabase 分块上传偏移量不符。")
            offset = saved
            break


def _put(stream, *, post_id, extension, mime):
    owner, claim, before_write = _active_write.get() or (str(UUID(str(post_id))), uuid4().hex, None)
    if owner != str(UUID(str(post_id))):
        raise ValueError("公开文件缺少有效的发布请求。")
    key = f"works/{owner}/asset.{claim}.{extension}"
    mode = storage_mode()
    if mode == "supabase":
        url = f"{_storage_base()}/object/public/{_bucket()}/{key}"
        if before_write:
            before_write(url)
        _upload(stream, key, mime)
        return url
    if mode != "local":
        raise ValueError("作品广场的 Supabase Storage 配置不完整。")
    destination = _directory() / key
    url = LOCAL_PREFIX + "/" + key
    if before_write:
        before_write(url)
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as temp:
        try:
            shutil.copyfileobj(stream, temp)
            temp.close()
            os.replace(temp.name, destination)
        finally:
            temp.close()
            Path(temp.name).unlink(missing_ok=True)
    return url


def _media_type(stream, kind):
    head = stream.read(32)
    stream.seek(0)
    if kind == "image":
        with Image.open(stream) as image:
            fmt = image.format
            if fmt in {"PNG", "JPEG", "WEBP", "GIF"}:
                return ("jpg" if fmt == "JPEG" else fmt.lower()), Image.MIME[fmt]
    elif kind == "music":
        if head[:4] == b"RIFF" and head[8:12] == b"WAVE":
            return "wav", "audio/wav"
        if head[:3] == b"ID3" or (len(head) >= 2 and head[0] == 255 and head[1] & 0xe0 == 0xe0):
            return "mp3", "audio/mpeg"
        if head.startswith(b"OggS"):
            return "ogg", "audio/ogg"
        if head.startswith(b"fLaC"):
            return "flac", "audio/flac"
        if head[4:8] == b"ftyp":
            return "m4a", "audio/mp4"
    elif kind == "video":
        if head[4:8] == b"ftyp":
            return ("mov", "video/quicktime") if head[8:12] == b"qt  " else ("mp4", "video/mp4")
        if head.startswith(bytes.fromhex("1a45dfa3")):
            return "webm", "video/webm"
    raise ValueError("该任务的文件格式无法识别，请重新选择成品。")


def _write_media(stream, post_id, kind):
    extension, mime = _media_type(stream, kind)
    stream.seek(0)
    return _put(stream, post_id=post_id, extension=extension, mime=mime)


def put_public_bytes(data, *, post_id, kind):
    if not 0 < len(data) <= LIMITS[kind]:
        raise ValueError("成品为空或超过发布大小限制。")
    return _write_media(io.BytesIO(data), post_id, kind)


def _read_media_file(source_url, stream, kind, deadline):
    url = urlsplit(source_url)
    if url.scheme != "https" or not url.hostname or url.username or url.password or url.port not in (443, None):
        raise ValueError("原作品链接无效。")
    host = url.hostname.encode("idna").decode("ascii")
    conn = PinnedConnection(host, resolve_public_host(host)[0], 15)
    limit = LIMITS[kind]
    try:
        conn.request("GET", urlunsplit(("", "", url.path or "/", url.query, "")), headers={"Accept-Encoding": "identity"})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError("原作品链接已失效或当前不可读取。")
        length = response.getheader("Content-Length")
        if length and not length.isdigit():
            raise ValueError("原文件的长度信息无效。")
        if length and int(length) > limit:
            raise CommunityError("ASSET_TOO_LARGE", "原文件超过广场单个作品的大小限制。", 413)
        while chunk := response.read1(256 << 10):
            if stream.tell() + len(chunk) > limit:
                raise CommunityError("ASSET_TOO_LARGE", "原文件超过广场单个作品的大小限制。", 413)
            if monotonic() > deadline:
                raise TimeoutError("下载原文件超时。")
            stream.write(chunk)
        if length and stream.tell() != int(length):
            raise ValueError("原文件传输中断。")
        stream.seek(0)
        return _media_type(stream, kind)
    finally:
        conn.close()


def put_public_media(source_url, *, post_id, kind, alternatives=()):
    # Every candidate is a server-resolved URL for the same output. Failed
    # source reads may use a mirror; storage writes are attempted only once.
    deadline = monotonic() + 90
    source_error = None
    for candidate in dict.fromkeys((source_url, *alternatives)):
        if monotonic() >= deadline:
            break
        with tempfile.SpooledTemporaryFile(max_size=4 << 20) as stream:
            try:
                extension, mime = _read_media_file(candidate, stream, kind, deadline)
            except CommunityError as error:
                source_error = error
                continue
            except (ValueError, OSError, http.client.HTTPException, TavernError):
                continue
            stream.seek(0)
            return _put(stream, post_id=post_id, extension=extension, mime=mime)
    if source_error:
        raise source_error
    raise CommunityError("SOURCE_MEDIA_UNAVAILABLE", "原文件已过期或暂时无法读取，请刷新生成结果后重试。", 502)


def put_public_json(value, *, post_id, kind):
    if kind not in {"character", "worldbook", "prompt"}:
        raise ValueError("作品类型无效。")
    stream = io.BytesIO(json.dumps(value, ensure_ascii=False, allow_nan=False).encode("utf-8"))
    return _put(stream, post_id=post_id, extension="json", mime="application/json")


def put_demo_media(*, post_id, kind):
    if not local_demo():
        raise ValueError("演示作品仅限本地验收。")
    path = ROOT / "scripts/community-preview-assets" / DEMO_FILES[kind]
    with path.open("rb") as stream:
        return _write_media(stream, post_id, kind)


def delete_public_media(media_url, *, post_id):
    prefix = f"works/{UUID(str(post_id))}/"
    # Built-in demos share their public preview with the gallery. No per-post
    # storage object exists for these assets, even after the post is withdrawn.
    if re.fullmatch(r"/assets/demo-covers/[a-z0-9-]+\.webp", media_url):
        return
    bases = [LOCAL_PREFIX] if local_demo() else []
    if storage_mode() == "supabase":
        bases.append(f"{_storage_base()}/object/public/{_bucket()}")
    for base in bases:
        if not base or not media_url.startswith(base + "/" + prefix):
            continue
        key = media_url[len(base) + 1:]
        if not ASSET_NAME.fullmatch(key[len(prefix):]):
            break
        if base == LOCAL_PREFIX and local_demo():
            (_directory() / key).unlink(missing_ok=True)
            return
        _request("DELETE", f"{_storage_base()}/object/{_bucket()}", json={"prefixes":[key]}).close()
        return
    raise ValueError("当前配置无法移除此公开文件。")


local_media_blueprint = Blueprint("community_local_media", __name__)


@local_media_blueprint.get(LOCAL_PREFIX + "/works/<uuid:post_id>/<filename>")
def preview_media(post_id, filename):
    if not local_demo() or not local_request() or not ASSET_NAME.fullmatch(filename):
        abort(404)
    response = send_from_directory(_directory() / "works" / str(post_id), filename, conditional=True)
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response
