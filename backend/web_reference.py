"""Read a public page, or a single public raster image explicitly selected by the user."""

import base64
import http.client
import io
import ipaddress
import re
import socket
import threading
import time
import zlib
from html.parser import HTMLParser
from urllib.parse import parse_qsl, quote, urljoin, urlsplit, urlunsplit

from flask import Blueprint, jsonify, request
from PIL import Image, ImageOps

if __package__:
    from .tavern_routes import PinnedConnection, TavernError, resolve_public_host
else:
    from tavern_routes import PinnedConnection, TavernError, resolve_public_host


TEXT_LIMIT = 12000
PAGE_BYTES = 2 << 20
IMAGE_BYTES = 6 << 20
REDIRECTS = 3
TIMEOUT = 12
CONTENT_TYPES = {"text/html", "application/xhtml+xml", "text/plain", "text/markdown"}
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
RESERVED_FIELDS = {
    "key", "token", "secret", "access_token", "refresh_token", "auth", "authorization",
    "api_key", "apikey", "password", "signature", "x_amz_signature", "x_goog_signature",
}
# Never allow a DNS response to tunnel to an unverified IPv4 destination.
TRANSITION_RANGES = tuple(ipaddress.ip_network(cidr) for cidr in (
    "64:ff9b::/96", "64:ff9b:1::/48", "2001::/32", "2002::/16", "::ffff:0:0/96"
))


class ReferenceError(Exception):
    def __init__(self, code, message, status=400):
        super().__init__(message)
        self.code = "WEB_REFERENCE_" + code
        self.message = message
        self.status = status


def public_url(raw):
    """Validate syntax here. Each network request also pins an independently checked address."""
    try:
        if not isinstance(raw, str) or len(raw) > 4096 or re.search(r"[\s\\\x00-\x1f\x7f]", raw):
            raise ValueError
        parsed = urlsplit(raw)
        host = (parsed.hostname or "").encode("idna").decode("ascii").lower()
        tld = host.rsplit(".", 1)[-1]
        if (parsed.scheme != "https" or parsed.port not in (None, 443) or parsed.username is not None
                or len(host) > 253 or "." not in host or host.endswith((".local", ".localhost", ".internal", ".arpa"))
                or not (tld.isalpha() or tld.startswith("xn--"))
                or not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", part) for part in host.split("."))):
            raise ValueError
        if parsed.fragment.startswith(("/", "!/")):
            raise ReferenceError("DYNAMIC", "这个链接需要在浏览器里动态加载详情。请粘贴目标内容或上传网页截图。", 422)
        if any(key.lower().replace("-", "_") in RESERVED_FIELDS
               for key, _ in parse_qsl(parsed.query, keep_blank_values=True)):
            raise ValueError
        path = quote(parsed.path or "/", safe="/%:@!$&'()*+,;=-._~")
        query = quote(parsed.query, safe="/%:@!$&'()*+,;=-._~?[]")
        result = urlunsplit(("https", host, path, query, ""))
        if len(result) <= 4096:
            return result
    except ValueError:
        pass
    raise ReferenceError("URL", "请使用不含密钥或登录信息的公开 HTTPS 网页地址。")


def remaining(deadline):
    left = deadline - time.monotonic()
    if left <= 0:
        raise TimeoutError
    return left


def read_limited(response, limit, deadline):
    size = response.getheader("Content-Length")
    if size and (not size.isdecimal() or len(size) > 12 or int(size) > limit):
        raise ReferenceError("SIZE", "网页或图片过大，请更换链接或直接上传截图。", 413)
    encoding = response.getheader("Content-Encoding", "identity").lower()
    if encoding not in ("identity", "gzip"):
        raise ReferenceError("ENCODING", "网页使用了暂不支持的压缩格式，请粘贴正文或截图。", 422)
    decoder = zlib.decompressobj(16 + zlib.MAX_WBITS) if encoding == "gzip" else None
    body = bytearray()
    total = 0
    while chunk := response.read1(65536):
        remaining(deadline)
        total += len(chunk)
        body.extend(decoder.decompress(chunk, limit + 1 - len(body)) if decoder else chunk)
        if total > limit or len(body) > limit:
            raise ReferenceError("SIZE", "网页或图片过大，请更换链接或直接上传截图。", 413)
    if (size and total != int(size)) or (decoder and not decoder.eof):
        raise ReferenceError("INCOMPLETE", "网站没有返回完整内容，请稍后重试。", 502)
    return bytes(body)


def fetch(url, image):
    deadline = time.monotonic() + TIMEOUT
    for _ in range(REDIRECTS + 1):
        url = public_url(url)
        parsed = urlsplit(url)
        host = parsed.hostname
        addresses = resolve_public_host(host, timeout=min(4, remaining(deadline)))
        if any(ipaddress.ip_address(addr) in prefix for addr in addresses for prefix in TRANSITION_RANGES):
            raise ReferenceError("URL", "此地址无法作为公开网页读取。")
        connection = PinnedConnection(host, addresses[0], min(4, remaining(deadline) / 2))
        watchdog = None
        try:
            connection.connect()
            stream = connection.sock

            def shutdown(sock=stream):
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass

            # Enforce the full operation deadline even if headers arrive a byte at a time.
            watchdog = threading.Timer(remaining(deadline), shutdown)
            watchdog.daemon = True
            watchdog.start()
            stream.settimeout(remaining(deadline))
            # Contact each host without browser cookies, credentials, a referrer or a proxy.
            connection.request("GET", urlunsplit(("", "", parsed.path, parsed.query, "")), headers={
                "User-Agent": "PosterFlow-WebReference/1.0",
                "Accept": ", ".join(sorted(IMAGE_TYPES if image else CONTENT_TYPES)),
                "Accept-Encoding": "identity",
            })
            with connection.getresponse() as response:
                remaining(deadline)
                if response.status in (301, 302, 303, 307, 308):
                    location = response.getheader("Location")
                    if not location:
                        break
                    url = urljoin(url, location)
                    continue
                if response.status != 200:
                    raise ReferenceError("UNAVAILABLE", "网站未允许访问，请检查链接或直接上传截图。", 422)
                header = response.getheader("Content-Type", "")
                mime = header.split(";", 1)[0].strip().lower()
                if mime not in (IMAGE_TYPES if image else CONTENT_TYPES):
                    raise ReferenceError("TYPE", "图片格式不支持。" if image else "该链接未返回可读取的网页或文字。", 422)
                body = read_limited(response, IMAGE_BYTES if image else PAGE_BYTES, deadline)
                remaining(deadline)
                return url, header, body
        finally:
            if watchdog:
                watchdog.cancel()
            connection.close()
    raise ReferenceError("REDIRECT", "网页跳转过多或无效，请使用最终页面的地址。", 422)


VOID = set("area base br col embed hr img input link meta param source track wbr".split())
SKIP = set("script style noscript nav footer aside form template svg iframe canvas object video audio".split())
BLOCK = set("address article blockquote br div dd dt dl figcaption h1 h2 h3 h4 h5 h6 hr li main p pre section td th tr".split())


def clean(text):
    return " ".join(text.replace("\x00", "").split())


class Page(HTMLParser):
    """Collect text and links only. Never evaluate scripts or load subresources."""

    def __init__(self, url):
        super().__init__()
        self.url = url
        self.title = []
        self.description = ""
        self.images = {}
        self.all_text = []
        self.main_text = []
        self.stack = []
        self.hidden = self.main = self.in_title = False

    def picture(self, src, alt):
        if not src or len(self.images) >= 12 or len(src) > 4096:
            return
        try:
            link = public_url(urljoin(self.url, src.strip()))
        except (ReferenceError, ValueError):
            return
        if not self.images.get(link):
            self.images[link] = clean(alt)[:160]

    def handle_starttag(self, tag, pairs):
        attrs = {k: v or "" for k, v in pairs}
        hide = (self.hidden or tag in SKIP or "hidden" in attrs or attrs.get("aria-hidden") == "true"
                or re.search(r"(?:display\s*:\s*none|visibility\s*:\s*hidden)", attrs.get("style", ""), re.I))
        if not hide:
            if tag == "meta":
                name = (attrs.get("property") or attrs.get("name", "")).lower()
                if name in ("og:image", "og:image:url", "twitter:image"):
                    self.picture(attrs.get("content"), "")
                elif name in ("og:description", "description") and not self.description:
                    self.description = clean(attrs.get("content", ""))[:800]
            elif tag == "img" and not any(attrs.get(k) in ("0", "1", "2") for k in ("width", "height")):
                self.picture(attrs.get("data-src") or attrs.get("data-original") or attrs.get("src"),
                             attrs.get("alt") or attrs.get("title", ""))
            if tag in BLOCK:
                self.handle_data("\n")
        if tag not in VOID:
            if len(self.stack) >= 512:
                raise ReferenceError("MARKUP", "网页结构过于复杂，请直接上传截图。", 422)
            self.stack.append((tag, self.hidden, self.main, self.in_title))
            self.hidden = bool(hide)
            self.main = self.main or tag in ("main", "article") or attrs.get("role") == "main"
            self.in_title = self.in_title or tag == "title"

    def handle_endtag(self, tag):
        for i in range(len(self.stack)-1, -1, -1):
            if self.stack[i][0] == tag:
                _, self.hidden, self.main, self.in_title = self.stack[i]
                del self.stack[i:]
                if tag in BLOCK:
                    self.handle_data("\n")
                return

    def handle_data(self, data):
        if not self.hidden:
            if self.in_title:
                self.title.append(data)
            else:
                self.all_text.append(data)
                if self.main:
                    self.main_text.append(data)


def extract(url, header, data):
    charset = re.search(rb"charset\s*=\s*['\"]?([\w-]+)", header.encode() + b"\n" + data[:2048], re.I)
    encoding = (charset[1].decode().lower() if charset else "utf-8-sig")
    if encoding in ("gbk", "gb2312"):
        encoding = "gb18030"
    if encoding not in ("utf-8-sig", "gb18030", "big5", "iso-8859-1", "windows-1252", "shift_jis"):
        encoding = "utf-8-sig"
    text = data.decode(encoding, errors="replace")
    page = Page(url)
    if header.split(";", 1)[0].strip().lower() in ("text/html", "application/xhtml+xml"):
        page.feed(text)
        page.close()
        text = "".join(page.main_text)
        if not text.strip():
            text = "".join(page.all_text)
    text = "\n".join(line for raw in text.splitlines() if (line := clean(raw))) or page.description
    if not text and not page.images:
        raise ReferenceError("EMPTY", "未读取到网页正文。若需要登录或动态加载，请粘贴文字或上传截图。", 422)
    return {
        "url": url, "title": clean("".join(page.title))[:200] or urlsplit(url).hostname,
        "text": text[:TEXT_LIMIT], "truncated": len(text) > TEXT_LIMIT,
        "images": [{"url": link, "alt": alt} for link, alt in page.images.items()],
    }


def jpeg(data):
    with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP", "GIF")) as source:
        if source.width * source.height > 16000000 or max(source.size) > 8192:
            raise ReferenceError("DIMENSIONS", "图片像素过大，请裁剪后上传。", 413)
        source.thumbnail((960, 960))
        rgba = ImageOps.exif_transpose(source).convert("RGBA")
        pixels = Image.new("RGB", rgba.size, "white")
        pixels.paste(rgba, mask=rgba.getchannel("A"))
    for quality in (86, 68, 50, 32):
        output = io.BytesIO()
        pixels.save(output, format="JPEG", quality=quality)
        if output.tell() < 213700:
            return {"image": "data:image/jpeg;base64," + base64.b64encode(output.getvalue()).decode("ascii")}
    raise ReferenceError("SIZE", "图片细节过多，请裁剪后上传。", 413)


def read_reference(url, image=False):
    try:
        url, header, data = fetch(url, image)
    except TimeoutError:
        raise ReferenceError("TIMEOUT", "读取超时，请稍后重试或上传截图。", 504) from None
    except (TavernError, OSError, http.client.HTTPException, ValueError, zlib.error):
        raise ReferenceError("NETWORK", "无法访问该公开地址，请检查链接或上传截图。", 502) from None
    try:
        return jpeg(data) if image else extract(url, header, data)
    except (AssertionError, OSError, TypeError, ValueError, SyntaxError, Image.DecompressionBombError, zlib.error):
        raise ReferenceError("INVALID", "无法解析链接内容，请改用截图或文字。", 422) from None


def create_web_reference_blueprint(server):
    bp = Blueprint("web_reference", __name__)

    @bp.after_request
    def private(response):
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @bp.errorhandler(ReferenceError)
    @bp.errorhandler(server.ProviderError)
    def failure(error):
        return jsonify(code=error.code, message=error.message), error.status

    @bp.post("/api/web-reference")
    def reference():
        origin = request.headers.get("Origin")
        if (origin and origin.rstrip("/") not in {request.host_url.rstrip("/"), *server.ALLOWED_ORIGINS}
                or request.headers.get("Sec-Fetch-Site") == "cross-site"):
            raise ReferenceError("ORIGIN", "请求来源不受支持。", 403)
        request.max_content_length = 16384
        user = server.require_authenticated_user()
        server.enforce_rate_limit("web-reference", str(user.id), 30, 60)
        payload = request.get_json(silent=True)
        if (not isinstance(payload, dict) or set(payload) - {"url", "image"}
                or not isinstance(payload.get("image", False), bool)):
            raise ReferenceError("INPUT", "请提交一个公开网页链接。")
        return jsonify(read_reference(payload.get("url"), payload.get("image", False)))

    return bp
