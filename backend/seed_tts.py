"""Volcengine Seed TTS 3.0. A complete JSONL stream yields one private MP3."""
import base64
from decimal import Decimal
import io
import json
import logging
import math
from pathlib import Path
import re
import time
import uuid

import requests
from tinytag import TinyTag

if __package__:
    from .seed_audio import MusicError, round_audio_credits
else:
    from seed_audio import MusicError, round_audio_credits


MODEL = "doubao-seed-tts-3.0"
ENDPOINT = "https://voice.cn-beijing.volces.com/api/v3/text-to-speech"
CLONE_ID = re.compile(r"(?:S_[A-Za-z0-9_-]{1,128}|PFVoice[0-9a-f]{32})")
# Seed TTS synthesis codes, distinct from voice cloning and Seed Audio dubbing.
# https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-language-support?lang=zh
with Path(__file__).with_name("seed_tts_languages.json").open(encoding="utf-8") as catalog:
    LANGUAGES = frozenset(code for group in json.load(catalog).values() for code in group) | {"auto"}
MAX_AUDIO_BYTES = 48 << 20
MAX_RESPONSE_BYTES = 72 << 20
MAX_EVENT_BYTES = 2 << 20
MAX_SECONDS = 480
HAN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\U00020000-\U0002ee5f"
                 r"\U0002f800-\U0002fa1f\U00030000-\U0003347f]")

# Official system voices, deduplicated across categories. Keep the API IDs
# explicit: several display names do not correspond to their phonetic IDs.
# https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1?lang=zh
VOICES = {
    "multi_female_tuanzi_v3_uranus_bigtts": "团子",
    "multi_male_taocheng_v3_uranus_bigtts": "小天",
    "multi_male_m191_v3_uranus_bigtts": "云舟",
    "multi_female_zhixingnv_v3_uranus_bigtts": "知性女声",
    "multi_female_xinlingjitang_v3_uranus_bigtts": "心灵鸡汤",
    "multi_male_jamie_v3_uranus_bigtts": "Jamie",
    "multi_female_wenrouxiaoya_v3_uranus_bigtts": "温柔小雅",
    "multi_male_youyoujunzi_v3_uranus_bigtts": "悠悠君子",
    "multi_female_wenroushunv_v3_uranus_bigtts": "温柔淑女",
    "multi_male_yangguangqingnian_v3_uranus_bigtts": "阳光青年",
    "multi_female_kefunvsheng_v3_uranus_bigtts": "暖阳女声",
    "multi_female_huoliyingxiao_nv_v3_uranus_bigtts": "活力小满",
    "multi_female_wenroucuishou_lingling_v3_uranus_bigtts": "外呼凌凌",
    "multi_female_jietingkefu_wanjun_v3_uranus_bigtts": "客服婉君",
    "multi_female_yingxiaokefu_xiaonan_v3_uranus_bigtts": "营销小楠",
    "multi_female_sarah_v3_uranus_bigtts": "Sarah",
    "multi_female_wenrouzhishijieshuonv_v3_uranus_bigtts": "Megan",
    "multi_female_scarlet_p1_v3_uranus_bigtts": "Scarlet",
    "multi_female_lana_del_rey_parky_s_p1_v3_uranus_bigtts": "Ivy",
    "multi_female_jenny_v3_uranus_bigtts": "Jenny",
    "multi_female_yingyujiaoxue_v3_uranus_bigtts": "Tina老师",
    "multi_female_zendaya_p1_v3_uranus_bigtts": "Zendaya",
    "multi_female_myra_cmb_v3_uranus_bigtts": "Sunny",
    "multi_female_myra_v3_uranus_bigtts": "Myra",
    "multi_male_michael_kevin_v3_uranus_bigtts": "Michael_Kevin",
    "multi_male_michael_v3_uranus_bigtts": "Hank",
    "multi_female_mel_v3_uranus_bigtts": "Mel",
    "multi_male_kevin_v3_uranus_bigtts": "Kevin",
    "multi_male_josh_coery_v3_uranus_bigtts": "Josiah",
    "multi_female_xiaoxue_v3_uranus_bigtts": "儿童绘本",
    "multi_male_xuanyijieshuo_v3_uranus_bigtts": "悬疑解说",
    "multi_female_shaoergushi_v3_uranus_bigtts": "少儿故事",
    "multi_male_shenyeboke_v3_uranus_bigtts": "深夜播客",
    "multi_male_qingcang_v3_uranus_bigtts": "擎苍",
    "multi_male_m208_v3_uranus_bigtts": "Levi",
    "multi_male_audiobooknick_v3_uranus_bigtts": "Peter",
    "multi_male_mpho_v3_uranus_bigtts": "Owen",
    "multi_male_benukaudiobook_v3_uranus_bigtts": "Tobias",
    "multi_male_marcus_v3_uranus_bigtts": "Marcus",
    "multi_female_tvbnv_v3_uranus_bigtts": "TVB女声",
    "multi_male_yizhipiannan_v3_uranus_bigtts": "译制片男",
    "multi_female_qiaopinv_v3_uranus_bigtts": "俏皮女声",
    "multi_male_sunwukong_v3_uranus_bigtts": "猴哥",
    "multi_female_peiqi_v3_uranus_bigtts": "佩奇猪",
    "multi_male_ruyayichen_v3_uranus_bigtts": "儒雅逸辰",
    "multi_female_mizai_v3_uranus_bigtts": "黑猫侦探社咪仔",
    "multi_male_liangsangmengzai_v3_uranus_bigtts": "亮嗓萌仔",
    "multi_female_liuchangnv_v3_uranus_bigtts": "流畅女声",
    "multi_male_lanyinmianbao_v3_uranus_bigtts": "懒音绵宝",
    "multi_female_chunribu_v3_uranus_bigtts": "春日部姐姐",
    "multi_female_xiaohe_taiwan_v3_uranus_bigtts": "小何",
    "multi_male_kailangdidi_v3_uranus_bigtts": "开朗弟弟",
    "multi_male_tim_v3_uranus_bigtts": "Tim",
    "multi_female_stokie_v3_uranus_bigtts": "Stokie",
    "multi_female_lisa_v3_uranus_bigtts": "Lisa",
    "multi_female_lisaamused_v3_uranus_bigtts": "Grace",
    "multi_female_dacey_v3_uranus_bigtts": "Dacey",
    "multi_male_emompho_v3_uranus_bigtts": "Mpho",
    "multi_female_emosarah_v3_uranus_bigtts": "Naomi",
    "multi_female_changshadialectfemalevoicedb_1_v3_uranus_bigtts": "长沙小湘",
    "multi_male_cantonesemalevoicedb_3_v3_uranus_bigtts": "粤语小滨",
    "multi_female_henandialectfemalevoicedb_1_v3_uranus_bigtts": "豫州小妮",
    "multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts": "安逸川妹",
    "multi_female_cantonesefemalevoicedb_4_v3_uranus_bigtts": "粤语小洁",
    "multi_female_sharron_v3_uranus_bigtts": "Sharron",
    "multi_male_motivational-coach_v3_uranus_bigtts": "Rory",
    "multi_female_rachel_p1_v3_uranus_bigtts": "Rachel",
    "multi_male_michael-mouse_v3_uranus_bigtts": "Chip",
    "multi_male_joker_v3_uranus_bigtts": "Joker",
}


def body(raw):
    fields = {"model", "voice_id", "prompt", "speed", "volume", "language_code"}
    if not isinstance(raw, dict) or set(raw) - fields or raw.get("model", MODEL) != MODEL:
        raise MusicError("SEED_TTS_INVALID", "请选择Seed TTS 3.0 支持的参数。")
    voice = raw.get("voice_id", next(iter(VOICES)))
    language = raw.get("language_code", "auto")
    if (not isinstance(voice, str) or voice not in VOICES
            or not isinstance(language, str) or language not in LANGUAGES):
        raise MusicError("SEED_TTS_INVALID", "请选择支持的系统音色和语种。")
    text = raw.get("prompt")
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 10000 or re.search(r"[\x00\ud800-\udfff]", text):
        raise MusicError("SEED_TTS_INVALID", "请填写 1–10000 个字符的朗读内容。")
    params = {"model": MODEL, "voice_id": voice, "language_code": language, "prompt": text.strip()}
    for field in ("speed", "volume"):
        value = raw.get(field, 1)
        if type(value) not in (int, float) or not 0.5 <= value <= 2:
            raise MusicError("SEED_TTS_INVALID", "语速和音量须为 0.5–2.0 倍。")
        params[field] = float(value)
    return params


def estimate(params):
    # 3.0 counts a Han ideograph (including Japanese kanji) twice. Spaces,
    # punctuation, and line breaks in the submitted text count once.
    text = params["prompt"]
    characters = len(text) + len(HAN.findall(text))
    cost_cny = Decimal("1.5") * characters / 10000
    credits = cost_cny * Decimal("1.2") / Decimal("0.38")
    held = round_audio_credits(credits)
    return {"characters": characters, "reserved_credits": float(held)}


def _events(response, deadline):
    # iter_lines buffers an unbounded partial line. Bound it even if upstream
    # never sends a newline, and allow the last record to omit its terminator.
    pending = bytearray()
    total = 0
    for chunk in response.iter_content(16 * 1024):
        if time.monotonic() >= deadline:
            raise requests.Timeout()
        total += len(chunk)
        if total > MAX_RESPONSE_BYTES:
            raise ValueError()
        parts = chunk.split(b"\n")
        for index, part in enumerate(parts):
            if len(pending) + len(part) > MAX_EVENT_BYTES:
                raise ValueError()
            pending.extend(part)
            if index < len(parts) - 1:
                if pending.strip():
                    yield json.loads(pending)
                pending.clear()
    if pending.strip():
        yield json.loads(pending)


def _mp3(audio):
    audio.seek(0)
    signature = audio.read(3)
    if not (signature == b"ID3" or (len(signature) == 3 and signature[0] == 255 and signature[1] & 224 == 224)):
        raise ValueError()
    audio.seek(0)
    try:
        tag = TinyTag.get(file_obj=audio, tags=False, image=False)
        if (not (tag.mime_type or "").startswith("audio/mpeg") or not tag.samplerate
                or not tag.duration or not math.isfinite(tag.duration) or tag.duration <= 0):
            raise ValueError()
    except Exception:
        raise ValueError() from None
    return audio.getvalue()


# Only allowlisted classifications are stored or logged. Error messages can
# echo credentials and the submitted script.
_FAILURES = {
    "AUTH": ("语音服务鉴权失败，请联系站主。", 401, "invalid_api_key missing_api_key invalid_authorization_header unauthorized"),
    "BALANCE": ("语音服务商额度不足，请联系站主。", 402, "insufficient_credits"),
    "ACCESS": ("语音服务缺少调用权限，请联系站主。", 403, "forbidden insufficient_permissions"),
    "MODEL_ACCESS": ("平台暂未获得 Seed TTS 3.0 调用权限，请联系站主。", None, "model_access_denied"),
    "VOICE_ACCESS": ("平台暂无该音色的使用权限，请更换音色。", None, "voice_access_denied"),
    "VOICE": ("当前音色不可用，请更换音色。", None, "invalid_voice_id voice_not_found"),
    "MODEL": ("语音服务不支持当前模型，请联系站主。", None, "unsupported_model model_not_found"),
    "TEXT": ("朗读文本不符合要求，请检查内容和长度。", None, "text_too_long empty_text invalid_text"),
    "PARAMS": ("语音服务未接受合成参数，请联系站主。", 400, "invalid_parameters missing_required_field invalid_voice_settings invalid_output_format bad_request malformed_json invalid_content_type request_too_large"),
    "LIMIT": ("语音服务繁忙，请稍后重试。", 429, "rate_limit_exceeded concurrent_limit_exceeded"),
    "UNAVAILABLE": ("语音服务暂时不可用，请稍后重试。", 500, "internal_error"),
    "PROVIDER_REJECTED": ("语音服务未接受本次请求，请将任务编号提供给站主。", None, ""),
}
FAILURE_MESSAGES = {"SEED_TTS_" + key: msg for key, (msg, _, _) in _FAILURES.items()}
_BY_CODE = {code: key for key, (_, _, codes) in _FAILURES.items() for code in codes.split()}
_BY_STATUS = {status: key for key, (_, status, _) in _FAILURES.items() if status}


def _http_error(response):
    # Error bodies are separate from the audio stream. Do not buffer arbitrary
    # response bodies, and retain the HTTP status if the body is unreadable.
    if not 400 <= response.status_code < 500:
        return {}
    raw = bytearray()
    try:
        for chunk in response.iter_content(4096):
            if len(raw) + len(chunk) > 16384:
                return {}
            raw.extend(chunk)
        return json.loads(raw)
    except (requests.RequestException, ValueError, RecursionError):
        return {}


def _rejection(record, status):
    error = record.get("error") if isinstance(record, dict) else None
    code = error.get("code") if isinstance(error, dict) else None
    known = code if isinstance(code, str) and code in _BY_CODE else None
    fallback = "UNAVAILABLE" if status >= 500 else "PROVIDER_REJECTED"
    kind = _BY_CODE.get(known) or _BY_STATUS.get(status, fallback)
    name = "SEED_TTS_" + kind
    return MusicError(name, FAILURE_MESSAGES[name], 502, provider_status=status, provider_code=known)


def _read_stream(response, deadline):
    ready = False
    audio = io.BytesIO()
    for record in _events(response, deadline):
        if not isinstance(record, dict):
            raise ValueError()
        event = record.get("event")
        if event == "ready" and not ready:
            ready = True
        elif event == "audio" and ready:
            chunk = record.get("audio")
            if not isinstance(chunk, str) or not chunk:
                raise ValueError()
            data = base64.b64decode(chunk, validate=True)
            if audio.tell() + len(data) > MAX_AUDIO_BYTES:
                raise ValueError()
            audio.write(data)
        elif event == "final" and ready and record.get("reason") == "TTS_STREAM_FINAL_REASON_CLOSED":
            if record.get("is_final", True) is not True:
                raise ValueError()
            return _mp3(audio)
        elif event == "error":
            raise _rejection(record, response.status_code)
        elif event != "alignment" or not ready:
            raise ValueError()
    # Connection closed without the completion signal. Never deliver or
    # settle a partial MP3, even if it is already playable.
    raise ValueError()


def synthesize(key, params, rid, *, verified_clone=None):
    """One provider call, no retries. Only explicitly supported fields leave the server."""
    params = body(params)
    # A private, verified speaker is never selectable via a platform job's body.
    if verified_clone is not None:
        if not isinstance(verified_clone, str) or not CLONE_ID.fullmatch(verified_clone):
            raise MusicError("SEED_TTS_INVALID", "复刻音色编号无效。")
        params["voice_id"] = verified_clone
    if not isinstance(key, str) or not re.fullmatch(r"[!-~]{1,4096}", key):
        raise MusicError("SEED_TTS_NOT_CONFIGURED", "语音合成服务尚未配置。", 503)
    try:
        request_id = str(uuid.UUID(str(rid)))
    except ValueError:
        raise MusicError("SEED_TTS_INVALID", "语音合成请求编号无效。") from None
    url = f"{ENDPOINT}/{params['voice_id']}/streaming"
    payload = {
        "text": params["prompt"], "model_id": MODEL, "language_code": params["language_code"],
        "voice_settings": {"speed": params["speed"], "volume": params["volume"]},
        "output_format": {"format": "mp3", "sample_rate": 24000, "bit_rate": 64000},
        "enable_subtitle": False,
    }
    headers = {"X-Api-Key": key, "X-Request-Id": request_id, "Content-Type": "application/json"}
    deadline = time.monotonic() + MAX_SECONDS
    try:
        with requests.post(url, headers=headers, json=payload, timeout=(8, 45),
                           allow_redirects=False, stream=True) as response:
            status = response.status_code
            if status != 200:
                raise _rejection(_http_error(response), status)
            return _read_stream(response, deadline)
    except MusicError as exc:
        logging.getLogger(__name__).warning(
            "Seed TTS request_id=%s http=%s provider_code=%s category=%s",
            request_id, exc.provider_status, exc.provider_code or "unknown", exc.code,
        )
        raise
    except requests.Timeout:
        raise MusicError("SEED_TTS_PROVIDER_TIMEOUT", "本次语音合成超时，请尝试分段朗读。", 504) from None
    except (requests.RequestException, ValueError, RecursionError):
        raise MusicError("SEED_TTS_PROVIDER_FAILED", "未收到完整的 MP3 音频，请稍后重试。", 502) from None
