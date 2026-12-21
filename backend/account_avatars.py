"""Private, replaceable profile pictures. Never use a browser-provided storage scope."""
from io import BytesIO
from pathlib import Path
from tempfile import NamedTemporaryFile

from flask import Blueprint, Response, jsonify, request
from PIL import Image, ImageOps


MAX_BYTES = 512 * 1024
MAX_SIDE = 2048
FORMATS = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WEBP"}
LOCAL_FOLDER = ".account-avatars"


def _prepare(server):
    if request.content_length is not None and request.content_length > MAX_BYTES:
        raise server.ProviderError("AVATAR_TOO_LARGE", "头像文件不能超过 512 KiB。", 413)
    expected = FORMATS.get(request.mimetype)
    if not expected:
        raise server.ProviderError("AVATAR_TYPE_INVALID", "请选择 JPEG、PNG 或 WebP 静态图片。", 415)
    data = request.stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise server.ProviderError("AVATAR_TOO_LARGE", "头像文件不能超过 512 KiB。", 413)
    try:
        with Image.open(BytesIO(data), formats=(expected,)) as source:
            if max(source.size) > MAX_SIDE:
                raise server.ProviderError("AVATAR_DIMENSIONS_INVALID", "头像宽高不能超过 2048 像素。", 400)
            if getattr(source, "is_animated", False):
                raise server.ProviderError("AVATAR_ANIMATED", "请选择静态头像。", 400)
            source.verify()
        with Image.open(BytesIO(data), formats=(expected,)) as source:
            upright = ImageOps.exif_transpose(source).convert("RGBA")
            avatar = ImageOps.fit(upright, (256, 256), method=Image.Resampling.LANCZOS)
    except (Image.DecompressionBombError, OSError, ValueError, SyntaxError, EOFError) as exc:
        raise server.ProviderError("AVATAR_IMAGE_INVALID", "无法读取头像，请重新选择有效的图片。", 400) from exc
    avatar.info.clear()
    output = BytesIO()
    avatar.save(output, "WEBP", quality=92)
    return output.getvalue()


def _object_key(user_id):
    # Generated media and temporary references are cleaned up under posterflow/.
    return f"posterflow-avatars/user-{user_id}.webp"


def _local_path(server, user_id):
    return Path(server.SAVE_FOLDER, LOCAL_FOLDER, f"user-{user_id}.webp")


def _read(server, user_id):
    if server._storage_backend() == "supabase":
        try:
            with server._supabase_download(_object_key(user_id)) as response:
                return response.content
        except server.ProviderError as error:
            if error.code != "STORAGE_FILE_MISSING":
                raise
            return None
    try:
        return _local_path(server, user_id).read_bytes()
    except FileNotFoundError:
        return None


def _save(server, user_id, content):
    if server._storage_backend() == "supabase":
        server._supabase_put(_object_key(user_id), content, "image/webp")
        return
    path = _local_path(server, user_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    # Readers always see either the old image or the complete replacement.
    temp = NamedTemporaryFile(dir=path.parent, delete=False)
    staging = Path(temp.name)
    try:
        with temp:
            temp.write(content)
        staging.replace(path)
    finally:
        staging.unlink(missing_ok=True)


def remove(server, user_id):
    if server._storage_backend() == "supabase":
        try:
            server._supabase_delete([_object_key(user_id)], allow_missing=True)
        except server.ProviderError as error:
            if error.code != "STORAGE_FILE_MISSING":
                raise
    else:
        _local_path(server, user_id).unlink(missing_ok=True)


def create_blueprint(server):
    bp = Blueprint("account_avatars", __name__)

    @bp.after_request
    def private(response):
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.vary.update(["Authorization", "Cookie"])
        return response

    @bp.route("/api/account/avatar", methods=["GET", "PUT", "DELETE"])
    def avatar():
        try:
            user = server.require_authenticated_user()
            if request.method in ("GET", "HEAD"):
                content = _read(server, user.id)
                return Response(content, mimetype="image/webp") if content is not None else Response(status=204)
            server.enforce_rate_limit("account-avatar", user.id, 20, 60)
            if request.method == "PUT":
                _save(server, user.id, _prepare(server))
            else:
                remove(server, user.id)
            return jsonify(success=True)
        except (server.ProviderError, server.SupabaseError, OSError) as error:
            return server.provider_error_response(server.as_provider_error(error))

    return bp
