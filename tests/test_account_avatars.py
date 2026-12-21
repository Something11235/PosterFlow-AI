"""Exercise the signed-in avatar route with temporary local files and mocked object storage."""
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from PIL import Image
from requests import Response

from backend import account_avatars, server


AVATAR = "/api/account/avatar"
OWNER = "11111111-1111-4111-8111-111111111111"
OTHER = "22222222-2222-4222-8222-222222222222"
AUTH = {"Authorization": "Bearer owner"}
OBJECT = f"posterflow-avatars/user-{OWNER}.webp"


def image(fmt="PNG", color="red", size=(320, 256), **options):
    output = io.BytesIO()
    with Image.new("RGB", size, color) as source:
        source.save(output, fmt, **options)
    return output.getvalue()


def stored(status, data=b"{}"):
    result = Response()
    result.status_code = status
    result._content = data
    result._content_consumed = True
    return result


class AccountAvatarTests(unittest.TestCase):
    def setUp(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.outputs = root / "outputs"
        self.enterContext(patch.multiple(server, DATA_DIR=str(root), SAVE_FOLDER=str(self.outputs),
                                        LEGACY_HISTORY_FILE=str(root / "history.json"),
                                        IMAGE_STORAGE_BACKEND="local", REQUEST_RATE_WINDOWS={},
                                        SUPABASE_STORAGE_URL="https://storage.example.invalid",
                                        SUPABASE_STORAGE_SERVICE_KEY="fixture", SUPABASE_STORAGE_BUCKET="images",
                                        SUPABASE_STORAGE_ENABLED=True))
        self.storage = self.enterContext(patch.object(server.requests, "request", side_effect=AssertionError("unexpected remote request")))
        self.auth = self.enterContext(patch.object(server, "authenticate_access_token",
                                                   side_effect=lambda token: Mock(id={"owner": OWNER, "other": OTHER}[token])))
        self.gateway = self.enterContext(patch.object(server, "SupabaseGateway")).return_value
        self.client = server.app.test_client()

    def check_private(self, response):
        self.assertTrue(response.cache_control.private)
        self.assertTrue(response.cache_control.no_store)
        self.assertIn("Authorization", response.vary)
        self.assertIn("Cookie", response.vary)
        self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")

    def test_get_put_delete_require_an_account(self):
        for method in ("GET", "PUT", "DELETE"):
            response = self.client.open(AVATAR, method=method, headers={"X-Client-Id": "guest-name"})
            self.assertEqual(response.status_code, 401)
            self.check_private(response)
        self.auth.assert_not_called()
        self.assertFalse(self.outputs.exists())

    def test_local_replacement_normalizes_all_formats_and_strips_metadata(self):
        exif = Image.Exif()
        exif[0x010E] = "private photo description"
        for mime, fmt in account_avatars.FORMATS.items():
            with self.subTest(fmt=fmt):
                response = self.client.put(AVATAR, headers=AUTH, data=image(fmt, exif=exif), content_type=mime)
                self.assertEqual(response.json, {"success": True})
                self.check_private(response)
                got = self.client.get(AVATAR, headers=AUTH)
                self.assertEqual(got.status_code, 200)
                self.assertEqual(got.mimetype, "image/webp")
                self.check_private(got)
                with Image.open(io.BytesIO(got.data)) as avatar:
                    self.assertEqual(avatar.format, "WEBP")
                    self.assertEqual(avatar.size, (256, 256))
                    self.assertFalse(avatar.getexif())
                    self.assertNotIn("icc_profile", avatar.info)
        self.assertEqual(len(list(self.outputs.rglob("*.webp"))), 1)

    def test_crop_respects_orientation_transparency_and_the_center_of_the_photo(self):
        source = Image.new("RGBA", (512, 256), "red")
        source.paste("blue", (128, 0, 256, 256))
        source.paste((0, 0, 0, 0), (256, 0, 384, 256))
        orientation = Image.Exif()
        orientation[0x0112] = 6  # Rotate clockwise before stripping metadata.
        file = io.BytesIO()
        source.save(file, "PNG", exif=orientation)
        result = self.client.put(AVATAR, headers=AUTH, data=file.getvalue(), content_type="image/png")
        self.assertEqual(result.status_code, 200)
        with Image.open(io.BytesIO(self.client.get(AVATAR, headers=AUTH).data)) as avatar:
            self.assertGreater(avatar.getpixel((128, 24))[2], 240)
            self.assertEqual(avatar.getpixel((128, 230))[3], 0)
            self.assertFalse(avatar.getexif())

    def test_only_the_authenticated_identity_selects_the_avatar(self):
        self.client.set_cookie(server.AUTH_COOKIE_NAME, "other")
        bogus = AVATAR + "?user_id=" + OTHER + "&client_id=someone-else"
        one = self.client.put(bogus, headers=AUTH, data=image(), content_type="image/png")
        self.assertEqual(one.status_code, 200)
        self.assertEqual(self.client.get(AVATAR).status_code, 204)
        self.client.put(AVATAR, data=image(color="blue"), content_type="image/png")
        original = self.client.get(AVATAR, headers=AUTH).data
        self.assertNotEqual(original, self.client.get(AVATAR).data)
        for _ in range(2):
            self.assertEqual(self.client.delete(AVATAR + "?user_id=" + OWNER).json, {"success": True})
            missing = self.client.get(AVATAR)
            self.check_private(missing)
            self.assertEqual((missing.status_code, missing.data), (204, b""))
        self.assertEqual(self.client.get(AVATAR, headers=AUTH).data, original)

    def test_invalid_content_does_not_replace_the_current_picture(self):
        self.client.put(AVATAR, data=image(), content_type="image/png", headers=AUTH)
        original = self.client.get(AVATAR, headers=AUTH).data
        frames = image("PNG", save_all=True, append_images=[Image.new("RGB", (320, 256), "blue")])
        cases = [
            (b"x" * (512 * 1024 + 1), "image/jpeg", 413),
            (b"", "image/webp", 400),
            (b"not an image", "image/png", 400),
            (image()[:49], "image/png", 400),
            (image("GIF"), "image/gif", 415),
            (image("JPEG"), "image/png", 400),
            (image(size=(2049, 2)), "image/png", 400),
            (frames, "image/png", 400),
        ]
        for data, mime, status in cases:
            with self.subTest(mime=mime, length=len(data)):
                response = self.client.put(AVATAR, headers=AUTH, data=data, content_type=mime)
                self.assertEqual(response.status_code, status)
                self.assertTrue(response.json["error"])
                self.check_private(response)
        self.assertEqual(self.client.get(AVATAR, headers=AUTH).data, original)

    def test_local_history_cleanup_preserves_avatar_but_account_removal_erases_it(self):
        self.client.put(AVATAR, headers=AUTH, data=image(), content_type="image/png")
        (self.outputs / "generated.png").write_bytes(b"output")
        self.assertEqual(server.clear_all_stored_images(), 1)
        self.assertEqual(self.client.get(AVATAR, headers=AUTH).status_code, 200)
        self.assertEqual(self.client.delete("/api/account", headers=AUTH).status_code, 200)
        self.gateway.delete_user.assert_called_once_with(OWNER)
        self.assertFalse(list(self.outputs.rglob("*.webp")))

    def test_supabase_upsert_read_and_delete_share_a_private_persistent_key(self):
        server.IMAGE_STORAGE_BACKEND = "supabase"
        self.storage.side_effect = [stored(200), stored(200)]
        for color in ("blue", "orange"):
            response = self.client.put(AVATAR, headers=AUTH, data=image(color=color), content_type="image/png")
            self.assertEqual(response.json, {"success": True})
        uploads = self.storage.call_args_list
        self.assertEqual(len(uploads), 2)
        for upload in uploads:
            self.assertEqual(upload.args, ("POST", "https://storage.example.invalid/storage/v1/object/images/" + OBJECT))
            self.assertEqual(upload.kwargs["headers"]["x-upsert"], "true")
            self.assertEqual(upload.kwargs["headers"]["Content-Type"], "image/webp")
        current = uploads[-1].kwargs["data"]
        self.assertNotEqual(current, uploads[0].kwargs["data"])
        self.storage.side_effect = [stored(200, current), stored(200, b"[]")]
        response = self.client.get(AVATAR, headers=AUTH)
        self.check_private(response)
        self.assertEqual(response.data, current)
        self.assertEqual(self.storage.call_args.args[0], "GET")
        self.assertTrue(self.storage.call_args.args[1].endswith("/object/authenticated/images/" + OBJECT))
        self.assertFalse(OBJECT.startswith("posterflow/"))
        deleted = self.client.delete(AVATAR, headers=AUTH)
        self.assertEqual(deleted.json, {"success": True})
        self.assertEqual(self.storage.call_args.kwargs["json"], {"prefixes": [OBJECT]})
        self.assertFalse(self.outputs.exists())

    def test_absent_cloud_avatar_is_not_an_error_including_on_account_removal(self):
        server.IMAGE_STORAGE_BACKEND = "supabase"
        self.storage.side_effect = [stored(400, b'{"error":"not_found"}'), stored(404), stored(404)]
        self.assertEqual(self.client.get(AVATAR, headers=AUTH).status_code, 204)
        self.assertEqual(self.client.delete(AVATAR, headers=AUTH).json, {"success": True})
        self.assertEqual(self.client.delete("/api/account", headers=AUTH).status_code, 200)
        self.assertEqual(self.storage.call_args.kwargs["json"], {"prefixes": [OBJECT]})
        self.gateway.delete_user.assert_called_once_with(OWNER)

    def test_failed_cloud_storage_is_not_mistaken_for_a_missing_avatar(self):
        server.IMAGE_STORAGE_BACKEND = "supabase"
        self.storage.side_effect = [stored(503), stored(503)]
        for method in ("GET", "DELETE"):
            result = self.client.open(AVATAR, method=method, headers=AUTH)
            self.assertEqual(result.status_code, 503)
            self.assertEqual(result.json["code"], "STORAGE_UNAVAILABLE")
            self.check_private(result)
        self.assertFalse(self.outputs.exists())
