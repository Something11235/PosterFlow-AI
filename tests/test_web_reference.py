import base64
import gzip
import io
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from flask import Flask
from PIL import Image
from backend import web_reference as web


URL = "https://docs.example.org/book?q=art"


class Response(io.BytesIO):
    def __init__(self, payload=b"", status=200, kind="text/html", **headers):
        super().__init__(payload)
        self.status = status
        self.headers = {"Content-Type": kind, "Content-Length": str(len(payload)), **headers}

    def getheader(self, key, default=None):
        return self.headers.get(key, default)


class ReferenceTests(unittest.TestCase):
    def setUp(self):
        app = Flask(__name__)
        self.server = SimpleNamespace(ALLOWED_ORIGINS=[], ProviderError=web.TavernError,
                                      require_authenticated_user=Mock(return_value=SimpleNamespace(id="user")),
                                      enforce_rate_limit=Mock())
        app.register_blueprint(web.create_web_reference_blueprint(self.server))
        self.client = app.test_client()
        self.resolve = self.enterContext(patch.object(web, "resolve_public_host", return_value=["93.184.216.34"]))
        self.conn = self.enterContext(patch.object(web, "PinnedConnection"))
        self.remote = self.conn.return_value

    def post(self, **options):
        return self.client.post("/api/web-reference", json={"url":URL, **options})

    def test_extracts_visible_body_and_candidate_links_without_requesting_images(self):
        doc = """<head><title>Page &amp; facts</title><meta property="og:image" content="/cover.webp"></head>
            <nav>menu</nav><h2>outside</h2><main><h1>Sample</h1><p>正文独特编号 <b>7305</b></p>
            <style>rules</style><script>do_stuff()</script><div hidden>secret</div>
            <p style="display:none">invisible</p><template>ignore this</template>
            <img alt="Cover" src="/cover.webp"><img data-src="//cdn.example.org/one.png">
            <img src="https://127.0.0.1/image.jpg"><img src="data:image/png;base64,xxx">
            <img src="https://example.org/pixel.gif" width="1"></main>"""
        self.remote.getresponse.return_value = Response(gzip.compress(doc.encode()), **{"Content-Encoding":"gzip"})
        response = self.post()
        self.assertEqual(response.status_code, 200)
        self.assertIn("no-store", response.headers["Cache-Control"])
        self.assertEqual(response.json, {
            "url":URL, "title":"Page & facts", "text":"Sample\n正文独特编号 7305", "truncated":False,
            "images":[{"url":"https://docs.example.org/cover.webp","alt":"Cover"},
                      {"url":"https://cdn.example.org/one.png","alt":""}]})
        self.resolve.assert_called_once()
        self.conn.assert_called_once()
        self.assertEqual(self.conn.call_args.args[:2], ("docs.example.org", "93.184.216.34"))
        self.remote.request.assert_called_once()
        self.server.enforce_rate_limit.assert_called_once_with("web-reference", "user", 30, 60)

    def test_public_302_rechecked_and_no_cookies_or_authorization_forwarded(self):
        self.remote.getresponse.side_effect = [
            Response(status=302, Location="https://new.example.org/final?q=test#notes"),
            Response("你好".encode("gb18030"), kind="text/plain; charset=gbk")]
        self.client.set_cookie("posterflow_session", "private")
        response = self.client.post("/api/web-reference", json={"url":URL}, headers={"Authorization":"Bearer private"})
        self.assertEqual(response.json["text"], "你好")
        self.assertEqual(response.json["url"], "https://new.example.org/final?q=test")
        self.assertEqual([call.args[0] for call in self.resolve.call_args_list], ["docs.example.org", "new.example.org"])
        self.assertEqual(self.remote.request.call_args.args, ("GET", "/final?q=test"))
        for call in self.remote.request.call_args_list:
            self.assertEqual(set(call.kwargs["headers"]), {"Accept", "User-Agent", "Accept-Encoding"})
        self.assertEqual(self.remote.close.call_count, 2)

    def test_no_connection_for_invalid_urls_or_parameters(self):
        for url in (None, [], "http://example.org", "https://localhost/", "https://service.internal",
                    "https://user:pwd@example.org/", "https://@example.org", "https://x.example:8080/",
                    "https://[::1]/", "https://127.0.0.1", "https://example.org/?token=secret",
                    "https://demo.invalid\\url", "https://demo.example/#\n"):
            with self.subTest(url=url):
                self.assertEqual(self.post(url=url).status_code, 400)
        self.assertEqual(self.post(headers={"Auth":"bad"}).status_code, 400)
        self.assertEqual(self.post(image=1).status_code, 400)
        self.assertEqual(self.post(url="a"*20000).status_code, 413)
        self.resolve.assert_not_called()
        self.conn.assert_not_called()

    def test_fragment_routes_cannot_silently_import_the_home_page(self):
        for fragment in ("#/sample", "#!/sample"):
            response = self.post(url=URL+fragment)
            self.assertEqual(response.status_code, 422)
            self.assertEqual(response.json["code"], "WEB_REFERENCE_DYNAMIC")
        self.resolve.assert_not_called()

    def test_authorization_origin_and_throttle_before_fetch(self):
        for headers in ({"Origin":"https://another.example"}, {"Sec-Fetch-Site":"cross-site"}):
            self.assertEqual(self.client.post("/api/web-reference", json={"url":URL}, headers=headers).status_code, 403)
        self.server.require_authenticated_user.assert_not_called()
        self.server.require_authenticated_user.side_effect = web.TavernError("AUTH_REQUIRED", "登录", 401)
        self.assertEqual(self.post().status_code, 401)
        self.server.require_authenticated_user.side_effect = None
        self.server.enforce_rate_limit.side_effect = web.TavernError("RATE_LIMITED", "操作过快", 429)
        self.assertEqual(self.post().status_code, 429)
        self.resolve.assert_not_called()

    def test_private_redirects_and_failed_dns_do_not_reach_the_destination(self):
        self.remote.getresponse.return_value = Response(status=301, Location="https://192.168.2.1/private")
        self.assertEqual(self.post().status_code, 400)
        self.resolve.assert_called_once()
        self.resolve.side_effect = [["93.184.216.34"], web.TavernError("TAVERN_ENDPOINT_PRIVATE", "private")]
        self.remote.getresponse.return_value = Response(status=307, Location="/redirect")
        self.assertEqual(self.post().status_code, 502)
        self.assertEqual(self.conn.call_count, 2)
        self.resolve.side_effect = [["64:ff9b::a00:1"]]
        self.assertEqual(self.post().status_code, 400)
        self.assertEqual(self.conn.call_count, 2)

    def test_errors_are_bounded_and_do_not_echo_private_urls(self):
        self.remote.getresponse.side_effect = [
            Response(kind="application/octet-stream"), Response(status=403),
            Response(b"<script>hidden</script>"), Response(b"short", **{"Content-Length":"30"}),
            Response(b"bad", **{"Content-Length":str(web.PAGE_BYTES+1)}),
            Response(gzip.compress(b"z"*(web.PAGE_BYTES+1)), **{"Content-Encoding":"gzip"}),
            TimeoutError("private")]
        for expected in (422, 422, 422, 502, 413, 413, 504):
            response = self.post()
            self.assertEqual(response.status_code, expected)
            self.assertNotIn(b"private", response.data)
            self.assertNotIn(URL.encode(), response.data)

    def test_text_and_image_list_limits_are_explicit(self):
        doc = "字"*12001+"".join(f'<img src="/{i}.jpg">' for i in range(20))
        result = web.extract(URL, "text/html", doc.encode())
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["text"]), 12000)
        self.assertEqual(len(result["images"]), 12)

    def test_image_returns_only_bounded_clean_jpeg(self):
        data = io.BytesIO()
        Image.new("RGB", (1800, 1200), "green").save(data, "JPEG", comment=b"camera details")
        self.remote.getresponse.side_effect = [
            Response(data.getvalue()+b"extra private data", kind="image/jpeg"),
            Response(b"bad image", kind="image/png"), Response(b"<svg>", kind="image/svg+xml")]
        result = self.post(image=True)
        self.assertEqual(result.status_code, 200)
        self.assertLess(len(result.json["image"]), 285000)
        jpeg = base64.b64decode(result.json["image"].split(",")[1])
        self.assertNotIn(b"camera details", jpeg)
        self.assertNotIn(b"extra private data", jpeg)
        with Image.open(io.BytesIO(jpeg)) as output:
            self.assertEqual(output.size, (960, 640))
            self.assertEqual(output.format, "JPEG")
        self.assertEqual(self.post(image=True).status_code, 422)
        self.assertEqual(self.post(image=True).status_code, 422)
