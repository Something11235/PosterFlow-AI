"""One owner-scoped connection for the Seed Audio generation and related API routes."""

from dataclasses import dataclass, field
import hashlib
import http.client
import json
import re
import time
from urllib.parse import urlsplit, urlunsplit

import requests

try:
    from backend.music_provider import MusicError, custom_endpoints
    from backend.tavern_routes import PinnedConnection, resolve_public_host, TavernError
except ModuleNotFoundError:
    from music_provider import MusicError, custom_endpoints
    from tavern_routes import PinnedConnection, resolve_public_host, TavernError

BASE = "https://api.apimart.ai/v1"
GENERATION = BASE + "/audios/generations"
QUERY = BASE + "/tasks/{task_id}"
MAX_RESPONSE = 2 << 20


def api_root(endpoint):
    parts = urlsplit(endpoint)
    path = parts.path.rstrip("/")
    root = (
        path.removesuffix("/audios/generations")
        if path.endswith("/audios/generations")
        else path.rpartition("/")[0]
    )
    return urlunsplit((parts.scheme, parts.netloc, root, "", ""))


@dataclass(frozen=True)
class Connection:
    key: str = field(repr=False)
    endpoint: str = GENERATION
    query_template: str = QUERY
    auth_type: str = "bearer"

    @classmethod
    def personal(cls, key, endpoint="", query="", auth_type="bearer"):
        if auth_type not in ("bearer", "x-api-key"):
            raise MusicError("SEED_AUDIO_AUTH_TYPE", "请选择 Bearer 或 X-API-Key 鉴权。")
        try:
            endpoint = (endpoint or GENERATION).rstrip("/")
            if any(
                char.isspace() or ord(char) < 32 or ord(char) == 127 or char == "\\"
                for char in endpoint + query
            ):
                raise ValueError()
            endpoint, query = custom_endpoints(endpoint, query or api_root(endpoint) + "/tasks/{task_id}")

            def canonical(url):
                parts = urlsplit(url)
                host = parts.hostname.encode("idna").decode("ascii").lower()
                if ":" in host:
                    host = "[" + host + "]"
                return urlunsplit(("https", host, parts.path.rstrip("/"), "", ""))

            return cls(key, canonical(endpoint), canonical(query), auth_type)
        except (MusicError, ValueError, UnicodeError):
            raise MusicError(
                "SEED_AUDIO_ENDPOINT_INVALID",
                "请填写同一服务商的公网 HTTPS 生成与查询地址；查询模板须包含一次 {task_id}，地址不能含凭据或查询参数。",
            ) from None

    @property
    def standard_service(self):
        return self.endpoint == GENERATION and self.query_template == QUERY

    @property
    def legacy_personal(self):
        return self.standard_service and self.auth_type == "bearer"

    def scope_digest(self):
        # Preserve the original identity for previously created official-provider jobs.
        material = (
            self.key
            if self.legacy_personal
            else json.dumps(
                [self.key, self.endpoint, self.query_template, self.auth_type], separators=(",", ":")
            )
        )
        return hashlib.sha256(material.encode()).hexdigest()

    def url(self, method, path):
        if method == "POST" and path == "/audios/generations":
            return self.endpoint
        if method == "GET" and re.fullmatch(r"/tasks/[A-Za-z0-9_-]{8,160}", path):
            return self.query_template.replace("{task_id}", path.rsplit("/", 1)[1])
        voice = (
            path == "/audios/voices"
            and method in ("GET", "POST")
            or method in ("GET", "DELETE")
            and re.fullmatch(r"/audios/voices/voice-[A-Za-z0-9_-]{1,160}", path)
        )
        upload = method == "POST" and path in ("/uploads/audios", "/uploads/images", "/uploads/videos")
        if not (voice or upload):
            raise MusicError("SEED_AUDIO_INVALID_ROUTE", "当前音频服务不支持此操作。")
        return api_root(self.endpoint) + path

    def send(self, method, path, *, payload=None, files=None, params=None):
        url = self.url(method, path)
        headers = (
            {"Authorization": "Bearer " + self.key} if self.auth_type == "bearer" else {"X-API-Key": self.key}
        )
        if self.standard_service:
            with requests.request(
                method,
                url,
                headers=headers,
                json=payload,
                files=files,
                params=params,
                timeout=(8, 45),
                stream=True,
                allow_redirects=False,
            ) as response:
                body = bytearray()
                for chunk in response.iter_content(65536):
                    body.extend(chunk)
                    if len(body) > MAX_RESPONSE:
                        raise ValueError("provider response too large")
                return response.status_code, response.headers, body

        # Prepare JSON/multipart and service-owned query parameters, without a Session, redirects or retries.
        prepared = requests.Request(
            method, url, headers=headers, json=payload, files=files, params=params
        ).prepare()
        host = urlsplit(url).hostname
        try:
            address = resolve_public_host(host, timeout=8)[0]
        except TavernError as exc:
            raise MusicError(
                "SEED_AUDIO_ENDPOINT_UNAVAILABLE", "自定义音频服务地址无效或暂时无法安全解析。", exc.status
            ) from None
        connection = PinnedConnection(host, address, 8)
        deadline = time.monotonic() + 45
        try:
            connection.connect()
            connection.sock.settimeout(min(35, max(0.01, deadline - time.monotonic())))
            connection.request(method, prepared.path_url, body=prepared.body, headers=dict(prepared.headers))
            with connection.getresponse() as response:
                body = bytearray()
                while len(body) <= MAX_RESPONSE:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError()
                    if connection.sock:
                        connection.sock.settimeout(min(35, remaining))
                    chunk = response.read1(65536)
                    if not chunk:
                        return response.status, response.headers, body
                    body.extend(chunk)
                raise ValueError("provider response too large")
        except (http.client.HTTPException, OSError) as error:
            raise requests.ConnectionError("Custom audio transport unavailable") from error
        finally:
            connection.close()
