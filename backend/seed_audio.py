"""APIMart Seed Audio 1.5 generation, dubbing, separation and voice API."""

import base64
from decimal import Decimal, ROUND_CEILING
import io
import json
import logging
import math
import re

import requests
from tinytag import TinyTag

try:
    from backend.music_provider import MusicError, safe_media_url
    from backend.generation_failures import error_text, is_timeout
    from backend.seed_audio_connection import Connection
except ModuleNotFoundError:
    from music_provider import MusicError, safe_media_url
    from generation_failures import error_text, is_timeout
    from seed_audio_connection import Connection

MODEL = "seed-audio-1.5"
FORMATS = ("mp3", "wav", "pcm", "ogg_opus")
LANGUAGES = "zh en ja ko th vi id ms fil hi ar tr ru de fr it es-ES es-MX pt-BR pt-PT nl pl sv no da fi cs hu ro el".split()
INCLUDE = {"video_url", "subtitles.srt", "subtitles.jsonl", "subtitles_source.srt", "subtitles_source.jsonl"}
VOICE = re.compile(r"voice-[A-Za-z0-9_-]{1,160}")
TASK = re.compile(r"[A-Za-z0-9_-]{8,160}")
SPEAKER = re.compile(r"speaker://[\w.\-]{1,160}")
RATES = {"text": ".15", "reference": ".15", "reference-video": ".90", "dubbing": ".60", "separate": ".05"}
MAX_FILE = 15 * 1024 * 1024
SPEECH_REQUIRED = "SEED_AUDIO_SPEECH_REQUIRED"
logger = logging.getLogger(__name__)
REASONS = {
    "SEED_AUDIO_PROVIDER_FAILED": "音频服务报告任务失败，未提供可识别的具体原因。",
    "SEED_AUDIO_CONTENT_REJECTED": "服务商未通过本次内容审核，请调整提示词或素材。",
    "SEED_AUDIO_INPUT_REJECTED": "服务商未能处理输入素材或参数，请核对格式、时长和音色状态。",
    "SEED_AUDIO_PROVIDER_TIMEOUT": "服务商未在任务期限内完成音频处理。",
    SPEECH_REQUIRED: "请在说明中写出要朗读的完整台词。如果只需要音效或配乐，请写明「不要对白」，并描述想要的声音。",
}


def failure_code(error):
    text = error_text(error)
    if "speechcontentnotspecifiedbyprompt" in text.lower():
        return SPEECH_REQUIRED
    if is_timeout(error):
        return "SEED_AUDIO_PROVIDER_TIMEOUT"
    if re.search(r"moderat|content.?polic|content.?safety|审核|违规", text, re.I):
        return "SEED_AUDIO_CONTENT_REJECTED"
    if re.search(r"invalid.?param|unsupported|invalid.?audio|invalid.?video|参数错误|格式不支持", text, re.I):
        return "SEED_AUDIO_INPUT_REJECTED"
    return "SEED_AUDIO_PROVIDER_FAILED"


def prices():
    return {
        "version": "seed-audio-1.5-estimate-v2",
        "tasks": {
            kind: {"usd_per_minute": float(rate), "max_billable_seconds": 2160 if kind == "separate" else 360}
            for kind, rate in RATES.items()
        },
    }


def reserve_credits(kind, duration_ms):
    cost = Decimal(RATES[kind]) * duration_ms / 60000 * 7 * Decimal("1.2") / Decimal(".38")
    return (cost * 2).to_integral_value(rounding=ROUND_CEILING) / 2


def invalid(message):
    raise MusicError("SEED_AUDIO_INVALID", message)


def decode_audio(value, maximum, *, voice=False):
    if not isinstance(value, str):
        invalid("音频须为 Base64 数据。")
    mime = ""
    if value.startswith("data:"):
        prefix, sep, value = value.partition(",")
        if not sep or prefix not in (
            "data:audio/wav;base64",
            "data:audio/x-wav;base64",
            "data:audio/mpeg;base64",
            "data:audio/mp3;base64",
        ):
            invalid("请使用有效的音频 Data URI。")
        mime = prefix.split(";")[0]
    if not value or len(value) > 4 * ((maximum + 2) // 3):
        invalid("音频文件超过大小限制或内容为空。")
    try:
        data = base64.b64decode(value, validate=True)
        wav = data[:4] == b"RIFF" and data[8:12] == b"WAVE"
        mp3 = data[:3] == b"ID3" or (len(data) > 1 and data[0] == 255 and data[1] & 224 == 224)
        if len(data) > maximum or not (wav or voice and mp3) or (mime and ("wav" in mime) != wav):
            raise ValueError()
        tag = TinyTag.get(file_obj=io.BytesIO(data), tags=False)
        if (
            not tag.samplerate
            or not tag.duration
            or not math.isfinite(tag.duration)
            or tag.duration <= 0
            or (voice and not 2 <= tag.duration <= 30)
        ):
            raise ValueError()
    except Exception:
        invalid("音色样本须为有效的 2–30 秒 WAV/MP3，最大 15 MB。" if voice else "请提供有效的 WAV 音频。")
    return data, round(tag.duration * 1000)


def media(value, kind, *, voices=True, durations=None):
    if not isinstance(value, str):
        invalid("参考素材地址无效。")
    if kind == "audio" and value.startswith("data:audio/"):
        _, duration_ms = decode_audio(value, 50 << 20)
        if durations is not None:
            durations[value] = duration_ms
        return value
    if (
        kind == "audio"
        and voices
        and (SPEAKER.fullmatch(value) or (value.startswith("file://") and VOICE.fullmatch(value[7:])))
    ):
        return value
    url = (
        safe_media_url(value) if not any(c.isspace() or ord(c) < 32 or ord(c) == 127 for c in value) else None
    )
    if not url:
        invalid("请提供可公开访问的 HTTPS 素材链接或本站上传的素材。")
    return url


def body(raw, *, for_quote=False, durations=None):
    fields = {
        "model",
        "task_type",
        "prompt",
        "audio_urls",
        "image_urls",
        "video_urls",
        "output_format",
        "audio_config",
        "include",
        "dubbing_config",
        "watermark",
    }
    if not isinstance(raw, dict) or set(raw) - fields or raw.get("model", MODEL) != MODEL:
        invalid("请选择 Seed Audio 1.5 支持的参数。")
    task = raw.get("task_type", "generate")
    if task not in ("generate", "separate", "dubbing"):
        invalid("请选择音频生成、分轨或视频翻配。")
    result = {"model": MODEL, "task_type": task}
    if task == "dubbing":
        if "prompt" in raw:
            invalid("视频翻配请求须省略提示词。")
    else:
        prompt = raw.get("prompt", "")
        if not isinstance(prompt, str) or len(prompt.strip()) > 10000 or not for_quote and not prompt.strip():
            invalid("音频生成和分轨须填写最多 10000 字的提示词。")
        result["prompt"] = prompt.strip()
    for kind, limit in [("audio", 6), ("video", 1), ("image", 1)]:
        name = kind + "_urls"
        items = raw.get(name, [])
        if not isinstance(items, list) or len(items) > limit:
            invalid("最多可添加 6 个音频、1 张图片或 1 个视频。")
        if items:
            result[name] = [media(v, kind, voices=task == "generate", durations=durations) for v in items]
    audio, video, image = (result.get(name, []) for name in ("audio_urls", "video_urls", "image_urls"))
    if image and (audio or video):
        invalid("参考图片须单独使用。")
    if task == "separate" and (len(audio) != 1 or video or image):
        invalid("音频分轨需要且仅接受一个音频文件。")
    if task == "dubbing" and (not video or audio or image):
        invalid("视频翻配需要且仅接受一个视频。")
    fmt = raw.get("output_format", "mp3")
    if fmt not in FORMATS:
        invalid("不支持的音频输出格式。")
    result["output_format"] = fmt
    if "watermark" in raw:
        if type(raw["watermark"]) is not bool:
            invalid("水印开关必须为布尔值。")
        result["watermark"] = raw["watermark"]
    if "audio_config" in raw:
        config = raw["audio_config"]
        ranges = {"sample_rate": (1, 2**31 - 1)}
        if task == "generate":
            ranges.update(speech_rate=(-50, 100), loudness_rate=(-50, 100), pitch_rate=(-12, 12))
        if not isinstance(config, dict) or set(config) - set(ranges):
            invalid("所选任务不支持该音频设置。")
        for key, val in config.items():
            low, high = ranges[key]
            if (
                type(val) not in (int, float)
                or (key == "sample_rate" and type(val) is not int)
                or not low <= val <= high
            ):
                invalid("采样率或音频调节数值无效。")
        if config:
            result["audio_config"] = dict(config)
    inc = raw.get("include", [])
    if (
        not isinstance(inc, list)
        or any(not isinstance(v, str) or v not in INCLUDE for v in inc)
        or len(set(inc)) != len(inc)
    ):
        invalid("附加产物无效。")
    if (
        ("video_url" in inc and not video)
        or (task == "separate" and inc)
        or (task != "dubbing" and any(v.startswith("subtitles_source") for v in inc))
    ):
        invalid("当前任务或素材不支持所选成片或字幕。")
    if inc:
        result["include"] = inc
    if task == "dubbing":
        config = raw.get("dubbing_config")
        if for_quote and (config is None or isinstance(config, dict) and not config.get("target_language")):
            config = {**(config or {}), "target_language": "zh"}
        if (
            not isinstance(config, dict)
            or set(config) - {"target_language", "glossaries", "custom_subtitle", "dialogue_enhancement"}
            or config.get("target_language") not in LANGUAGES
        ):
            invalid("请选择有效的翻配目标语言与设置。")
        normalized = {"target_language": config["target_language"]}
        if "dialogue_enhancement" in config:
            if config["dialogue_enhancement"] not in ("off", "low", "medium", "high"):
                invalid("请选择有效的人声增强档位。")
            normalized["dialogue_enhancement"] = config["dialogue_enhancement"]
        words = config.get("glossaries", [])
        if not isinstance(words, list) or len(words) > 20 or (words and "custom_subtitle" in config):
            invalid("最多 20 对术语，与自定义字幕二选一。")
        for word in words:
            if (
                not isinstance(word, dict)
                or set(word) != {"source", "target"}
                or not all(isinstance(v, str) and v.strip() for v in word.values())
            ):
                invalid("每对术语需要原词和译词。")
        if words:
            normalized["glossaries"] = words
        if "custom_subtitle" in config:
            normalized["custom_subtitle"] = media(config["custom_subtitle"], "subtitle")
        result["dubbing_config"] = normalized
    elif "dubbing_config" in raw:
        invalid("翻配设置仅用于视频翻配。")
    return result


def price_kind(params):
    if params["task_type"] != "generate":
        return params["task_type"]
    if params.get("video_urls"):
        return "reference-video"
    if params.get("audio_urls") or params.get("image_urls"):
        return "reference"
    return "text"


def voice_rejection_details(data):
    details = error_text(data)
    codes = re.findall(r'"(?:code|error_code)"\s*:\s*"([A-Za-z][A-Za-z0-9_.-]{1,63})"', details)
    if isinstance(data, dict):
        for item in (data, data.get("error"), data.get("data")):
            if isinstance(item, dict):
                codes.extend(
                    str(value) for key in ("code", "error_code", "type") if (value := item.get(key)) is not None
                    and re.fullmatch(r"(?:[A-Za-z][A-Za-z0-9_.-]{1,63}|[1-9][0-9]{2,8})", str(value))
                )
    signals = {
        "permission": r"permission|authoriz|whitelist|forbidden|权限|未开通|不允许",
        "sample": r"sample|语料|样本|人声|静音|speech|voice.?clon",
        "format": r"format|decode|codec|bit.?rate|sample.?rate|格式|解码|采样率",
        "input": r"missing|required|invalid|file|upload|url|payload|字段|参数|上传|文件",
        "network": r"network|download|fetch|proxy|connect|channel|下载|拉取|线路|渠道",
        "limit": r"quota|balance|limit|额度|余额|上限",
    }
    return ",".join(dict.fromkeys(codes)) or "-", ",".join(
        name for name, pattern in signals.items() if re.search(pattern, details, re.I)
    ) or "-"


def voice_validation_reason(data):
    error = data.get("error") if isinstance(data, dict) else None
    message = error.get("message") if isinstance(error, dict) else None
    if not isinstance(message, str) or len(message) > 400:
        return "-"
    clauses = re.split(r"[.;。；\r\n]", message)
    validation_words = re.compile(
        r"^(?:[A-Za-z0-9_ '\",():\-]+|[\u3400-\u9fffA-Za-z0-9_ ，、‘’“”'\",():：\-]+)$"
    )
    allowed = []
    for clause in clauses:
        item = clause.strip()
        if not item or not validation_words.fullmatch(item) or re.search(r"[A-Za-z0-9_-]{18,}", item):
            continue
        if re.search(r"sample|audio|voice|file|input|upload|样本|音频|文件", item,re.I):
            allowed.append(item[:160])
    return " | ".join(allowed[:2]) or "-"


def request_api(method, path, service, *, payload=None, files=None, params=None):
    service = Connection(service) if isinstance(service, str) else service
    try:
        status, headers, chunks = service.send(method, path, payload=payload, files=files, params=params)
        try:
            data = json.loads(chunks)
        except ValueError:
            data = {}
        if method == "DELETE" and (
            status == 204 or (200 <= status < 300 and isinstance(data, dict) and data.get("code") == 200)
        ):
            return {}
        if (
            path.startswith("/uploads/")
            and 200 <= status < 300
            and isinstance(data, dict)
            and safe_media_url(data.get("url"))
        ):
            return data
        if 200 <= status < 300 and isinstance(data, dict) and data.get("code", 200) == 200 and "data" in data:
            return data["data"]
        effective = (
            data.get("code")
            if isinstance(data, dict)
            and type(data.get("code")) is int
            and data.get("code") in (400, 401, 402, 403, 404, 409, 422, 429)
            else status
        )
        if effective in (400, 401, 402, 403, 404, 409, 422, 429):
            if method == "POST" and path == "/audios/voices" and service.standard_service:
                code, signals = voice_rejection_details(data)
                logger.warning("Seed Audio voice registration rejected: http=%s code=%s signals=%s", effective, code, signals)
                if effective == 400 and code == "invalid_request_error":
                    logger.warning("Seed Audio voice validation: %s", voice_validation_reason(data))
            if effective in (400, 422) and path == "/audios/generations" and failure_code(data) == SPEECH_REQUIRED:
                raise MusicError(SPEECH_REQUIRED, REASONS[SPEECH_REQUIRED], effective)
            message = {
                401: "API Key 无效。",
                402: "服务商余额不足。",
                403: "API Key 没有此服务权限。",
                404: "服务商未找到指定的任务或音色。",
                429: "服务商当前请求过多或音色注册额度已用完。",
            }.get(effective, "服务商拒绝了请求，请检查素材和参数。")
            err = MusicError("SEED_AUDIO_PROVIDER_REJECTED", message, effective)
            retry = headers.get("Retry-After", "")
            err.retry_after = retry if re.fullmatch(r"[0-9]{1,8}", retry) else None
            raise err
        raise ValueError()
    except (requests.RequestException, ValueError):
        raise MusicError(
            "SEED_AUDIO_UNCONFIRMED", "服务响应暂未确认，请稍后查询原任务。", 502, method == "POST"
        ) from None


def submit(service, params):
    data = request_api("POST", "/audios/generations", service, payload=params)
    row = data[0] if isinstance(data, list) and len(data) == 1 else None
    task = row.get("task_id") if isinstance(row, dict) else None
    if not isinstance(task, str) or not TASK.fullmatch(task):
        raise MusicError(
            "SEED_AUDIO_UNCONFIRMED", "服务商已响应，但未确认任务号，请保留原请求编号。", 502, True
        )
    return task


def media_urls(value):
    items = value if isinstance(value, list) else [value]
    return [url for item in items if (url := safe_media_url(item))]


def result_fields(raw):
    raw = raw if isinstance(raw, dict) else {}
    tracks = []
    groups = raw.get("audios")
    for group in groups if isinstance(groups, list) else []:
        if not isinstance(group, dict):
            continue
        urls = media_urls(group.get("url"))
        items = group.get("items")
        if not isinstance(items, list):
            items = []
        for i in range(max(len(urls), len(items))):
            item = items[i] if i < len(items) and isinstance(items[i], dict) else {}
            sources = media_urls(item.get("url")) or urls[i : i + 1]
            for url in sources:
                tracks.append(
                    {
                        "url": url,
                        "type": str(item.get("type") or "")[:64],
                        "description": str(item.get("description") or "")[:2000],
                    }
                )
    video = raw.get("dubbed_video") or {}
    video_urls = media_urls(video.get("url") if isinstance(video, dict) else video)
    result = {
        "audios": tracks,
        "video_url": next(iter(video_urls), ""),
        "output_format": raw.get("output_format") if raw.get("output_format") in FORMATS else None,
    }
    for key in ("subtitles", "subtitles_source"):
        subtitles = raw.get(key)
        result[key] = [
            {"url": url, "format": str(s.get("format") or "")[:16]}
            for s in (subtitles if isinstance(subtitles, list) else [])
            if isinstance(s, dict)
            for url in media_urls(s.get("url"))
        ]
    ms = raw.get("duration_ms")
    result["duration_ms"] = ms if type(ms) is int and ms > 0 else None
    return result
