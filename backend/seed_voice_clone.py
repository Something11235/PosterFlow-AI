"""Personal Volcengine voice slots. No platform key, storage, task or billing path."""
import base64
import io
import json
import re
import struct
import time
import uuid

import requests
from flask import Response, jsonify, request
from werkzeug.formparser import parse_form_data

if __package__:
    from . import seed_tts as tts
    from .music_provider import MusicError, safe_media_url
else:
    import seed_tts as tts
    from music_provider import MusicError, safe_media_url


# https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-voice-cloning-register
# https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-voice-query
ENDPOINT = "https://voice.cn-beijing.volces.com/api/v3/tts/"
MAX_FORM_BYTES = 3 * 1024 * 1024  # 60 s × 24 kHz × 2 plus headers and form fields.
MAX_REPLY_BYTES = 64 * 1024
PCM_FORMAT = struct.pack("<HHIIHH", 1, 1, 24000, 48000, 2, 16)
SPEECH_FIELDS = {"prompt", "speed", "volume", "language_code"}


def _invalid(message):
    raise MusicError("VOICE_CLONE_INVALID", message)


def _sample(wav):
    """Verify the actual RIFF chunks, then send only canonical PCM, without metadata."""
    message = "请提供 10–60 秒、24 kHz、单声道、16 位 PCM 的 WAV 录音。"
    if (len(wav) < 44 or wav[:4] != b"RIFF" or wav[8:12] != b"WAVE"
            or int.from_bytes(wav[4:8], "little") != len(wav) - 8):
        _invalid(message)
    pos, fmt, pcm = 12, None, None
    while pos + 8 <= len(wav):
        name, size = struct.unpack_from("<4sI", wav, pos)
        pos += 8
        if pos + size > len(wav):
            _invalid(message)
        if name == b"fmt ":
            if fmt is not None or size < 16:
                _invalid(message)
            fmt = wav[pos:pos + 16]
        elif name == b"data":
            if pcm is not None or fmt != PCM_FORMAT or size % 2 or not 10 * 48000 <= size <= 60 * 48000:
                _invalid(message)
            pcm = wav[pos:pos + size]
        pos += size + (size % 2)
    if pos != len(wav) or pcm is None:
        _invalid(message)
    header = struct.pack("<4sI8sI16s4sI", b"RIFF", 36 + len(pcm), b"WAVEfmt ", 16, PCM_FORMAT, b"data", len(pcm))
    return base64.b64encode(header + pcm).decode("ascii")


def _speaker(vid):
    if not isinstance(vid, str) or not tts.CLONE_ID.fullmatch(vid):
        _invalid("请核对复刻音色编号。")
    if vid.startswith("S_"):
        return {"speaker_id": vid}
    return {"speaker_id": "custom_speaker_id", "custom_speaker_id": vid}


def _rejected(status, code=None):
    # Never expose provider text, credentials, signed payloads or raw HTTP errors.
    if status in (401, 403):
        message = "请检查自己的豆包语音 API Key 及声音复刻权限。"
    elif status == 402:
        message = "请检查火山引擎账户余额和音色槽位。"
    elif status == 429:
        message = "火山引擎请求频繁，请稍后再试。"
    elif code == 45001107:
        message = "该 API Key 下没有这个音色，请核对音色编号。"
    elif code == 45001123:
        message = "这个音色的复刻次数已用完，请更换槽位。"
    elif code in (45001104, 45001124, 45001125, 45001127, 45001128):
        message = "录音未通过服务商审核，请使用有权复刻的合规录音。"
    elif code in (45001102, 45001105, 45001108, 45001109, 45001112, 45001114, 45001122):
        message = "未能识别清晰的人声，请在安静环境中重新录音。"
    else:
        message = "音色状态未能确认，请先在豆包语音控制台核对开通情况及训练记录。"
    raise MusicError("VOICE_CLONE_PROVIDER", message, 502)


def _call(key, vid, *, sample=None, language=None):
    body = _speaker(vid)
    if sample:
        body.update(audio={"data": sample, "format": "wav"}, language=int(language))
    url = ENDPOINT + ("voice_clone" if sample else "get_voice")
    headers = {"X-Api-Key": key, "X-Api-Request-Id": str(uuid.uuid4()), "Content-Type": "application/json"}
    wait = 120 if sample else 20
    deadline = time.monotonic() + wait + 8
    try:
        with requests.post(url, headers=headers, json=body, stream=True, timeout=(8, wait),
                           allow_redirects=False) as response:
            status = response.status_code
            data = bytearray()
            for chunk in response.iter_content(4096):
                if len(data) + len(chunk) > MAX_REPLY_BYTES or time.monotonic() >= deadline:
                    _rejected(status)
                data.extend(chunk)
            try:
                result = json.loads(data)
            except (ValueError, RecursionError):
                _rejected(status)
    except requests.RequestException:
        raise MusicError("VOICE_CLONE_UNCONFIRMED", "连接中断，请先在豆包语音控制台核对记录，避免重复训练。", 502) from None
    if not isinstance(result, dict):
        _rejected(status)
    code = result.get("code")
    if status != 200 or (code is not None and (type(code) is not int or code not in (0, 20000000))):
        _rejected(status, code)
    return _state(result, vid, key)


def _state(result, vid, key):
    # A new custom name can resolve to an assigned S_ slot. Existing slots
    # must match exactly and cannot be silently substituted by another voice.
    actual = result.get("speaker_id")
    custom = not vid.startswith("S_")
    if custom and actual == "custom_speaker_id":
        actual = vid
    if (not isinstance(actual, str) or not tts.CLONE_ID.fullmatch(actual)
            or (actual != vid and not (custom and actual.startswith("S_")))
            or (custom and result.get("custom_speaker_id", vid) != vid)):
        _rejected(200)
    state = result.get("status")
    if type(state) is not int or state not in (0, 1, 2, 3, 4):
        _rejected(200)
    versions = result.get("speaker_status", [])
    if not isinstance(versions, list):
        _rejected(200)
    model = next((v for v in versions if isinstance(v, dict) and v.get("model_type") == 5), None)
    if state in (2, 4) and versions and not model:
        raise MusicError("VOICE_CLONE_VERSION", "请选择 Seed TTS 3.0 的复刻音色。", 409)
    reply = {"speaker_id": actual, "ready": state in (2, 4), "failed": state in (0, 3)}
    demo = safe_media_url((model or {}).get("demo_audio"))
    if reply["ready"] and demo and key not in demo and not re.search(r"[\s\\\x00-\x1f]", demo):
        reply["demo_audio"] = demo
    return reply


def _synthesize(data, key):
    if set(data) - SPEECH_FIELDS - {"speaker_id", "consent", "confirm_cost"}:
        _invalid("请检查语音合成参数。")
    if data.get("consent") is not True or data.get("confirm_cost") is not True:
        _invalid("请确认拥有声音使用权，并了解首次合成可能产生音色槽位费。")
    params = tts.body({k: data[k] for k in SPEECH_FIELDS if k in data})
    # Re-check ownership and readiness under the very same key immediately
    # before the first potentially billable use. Never trust browser state.
    voice = _call(key, data.get("speaker_id"))
    if not voice["ready"]:
        raise MusicError("VOICE_CLONE_NOT_READY", "音色尚未就绪，请先查询训练状态。", 409)
    try:
        audio = tts.synthesize(key, params, uuid.uuid4(), verified_clone=voice["speaker_id"])
    except MusicError as exc:
        if exc.code in ("SEED_TTS_TEXT", "SEED_TTS_LIMIT"):
            raise
        raise MusicError("VOICE_CLONE_SYNTHESIS", "未收到完整语音，请核对火山引擎的授权、用量和余额后再试。", 502) from None
    # Return a stream even for a validated, complete MP3. A single buffered
    # HTTP response can exceed the serverless response-size limit.
    chunks = (audio[i:i + 65536] for i in range(0, len(audio), 65536))
    return Response(chunks, mimetype="audio/mpeg", headers={"X-Accel-Buffering": "no"})


def install(bp, server):
    def credentials(action, limit):
        if request.headers.get("Sec-Fetch-Site") == "cross-site":
            raise MusicError("ORIGIN_FORBIDDEN", "请求来源不受支持。", 403)
        user = server.require_authenticated_user()
        server.enforce_rate_limit("voice-clone-" + action, str(user.id), limit, 60)
        key = request.headers.get("X-Voice-Api-Key", "").strip()
        if not re.fullmatch(r"[!-~]{8,256}", key) or "," in key:
            _invalid("请填写自己的豆包语音 API Key。")
        if (request.args or request.headers.get("X-Billing-Mode", "own_key") != "own_key"
                or any(h in request.headers for h in ("X-Music-Api-Key", "X-Music-Endpoint", "X-Voice-Endpoint"))):
            _invalid("音色复刻仅支持自带豆包语音 API Key。")
        return key

    def json_body():
        request.max_content_length = 128 * 1024
        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            _invalid("请求体须为 JSON 对象。")
        return data

    @bp.post("/clone/register")
    def register_clone():
        key = credentials("register", 5)
        if request.mimetype != "multipart/form-data":
            _invalid("请上传 WAV 格式的录音。")
        # Werkzeug's default file stream spools large recordings to disk.
        _, form, files = parse_form_data(request.environ, stream_factory=lambda **_: io.BytesIO(),
                                         max_content_length=MAX_FORM_BYTES, max_form_parts=4)
        if (set(form) - {"speaker_id", "language", "consent"} or set(files) != {"sample"}
                or len(files.getlist("sample")) != 1 or any(len(form.getlist(k)) != 1 for k in form)):
            _invalid("请上传一份录音，并检查注册参数。")
        if form.get("consent") != "true":
            _invalid("请确认已获得声音复刻授权。")
        language = form.get("language")
        if language not in ("0", "1"):
            _invalid("请选择中文或英语录音。")
        vid = form.get("speaker_id", "").strip()
        if vid and not vid.startswith("S_"):
            _invalid("预购音色编号应以 S_ 开头，后付费请留空。")
        if not vid:
            vid = "PFVoice" + uuid.uuid4().hex
        sample = _sample(files["sample"].read())
        return jsonify(_call(key, vid, sample=sample, language=language))

    @bp.post("/clone/status")
    def clone_status():
        key = credentials("status", 40)
        data = json_body()
        if set(data) != {"speaker_id"}:
            _invalid("请填写复刻音色编号。")
        return jsonify(_call(key, data["speaker_id"]))

    @bp.post("/clone/synthesize")
    def synthesize_clone():
        key = credentials("synthesize", 8)
        return _synthesize(json_body(), key)
