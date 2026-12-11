"""Server-side Seed Audio estimates; only provider usage settles a completed job."""

from decimal import Decimal, ROUND_CEILING
import re

try:
    from backend import seed_audio as api
except ModuleNotFoundError:
    import seed_audio as api

MAX_SOURCE_MS = 360_000
CJK = re.compile(r"[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]")
WORDS = re.compile(r"[^\W_]+(?:['’-][^\W_]+)*", re.UNICODE)
NUMBER = r"(?<![\d.])(\d{1,6}(?:\.\d{1,3})?|[一二两三四五六七八九十百零]{1,7}|半)"
TIME = re.compile(
    NUMBER + r"\s*[- ]?\s*(分钟|分(?!贝|轨|离|辨)|秒钟?|minutes?\b|mins?\b|seconds?\b|secs?\b|s\b)", re.I
)
ANCHOR = re.compile(r"\[\s*\d+(?:\.\d+)?\s*s?\s*:\s*(\d{1,6}(?:\.\d{1,3})?)\s*s?\s*\]", re.I)
QUOTED = re.compile(r'“[^”]*”|「[^」]*」|『[^』]*』|‘[^’]*’|"[^"]*"')
BEFORE_TIME = re.compile(
    r"(?:时长|长度|长约|持续|限时|总长|生成|做成|制作|录制|合成|generate|create|duration|lasting)\s*(?:为|是|约|大约|约为|控制在|不超过|大概|一段|一个|of|about|a|an)?[\s：:=]*$",
    re.I,
)
AFTER_TIME = re.compile(
    r"^\s*的?\s*(?:旁白|配音|音频|广告|短片|音效|音乐|对白|台词|voiceover\b|audio\b|speech\b|soundtrack\b|clip\b)",
    re.I,
)
OUTPUT_CONTEXT = re.compile(
    r"(?:旁白|配音|音频|音乐|音效|视频|成片|广告|输出|片段|录音|作品|设定|设为|要求|预计|控制|请|帮我|为我|帮忙|我要|希望|一段|一个|一则|一首|\ba|\ban|\bplease)$",
    re.I,
)
TRACK_WORDS = {
    "一": 1,
    "二": 2,
    "两": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
}
TRACKS = re.compile(
    r"(?<!\d)(\d{1,3}|[一二两三四五六七八九十]|one|two|three|four|five|six)\s*(?:个|条)?\s*(?:音轨|声轨|轨|tracks?\b|stems?\b)",
    re.I,
)


def duration_error(message):
    raise api.MusicError("SEED_AUDIO_DURATION_REQUIRED", message, 422)


def check_duration(value, kind):
    if type(value) is not int or value <= 0:
        duration_error("暂时无法读到素材时长，请上传原文件或更换可播放的链接。")
    if value > MAX_SOURCE_MS:
        raise api.MusicError("SEED_AUDIO_DURATION_LIMIT", f"{kind}超过 6 分钟，请先裁剪或分段。", 422)
    return value


def time_number(token):
    if token == "半":
        return Decimal(".5")
    if token[0].isdecimal():
        return Decimal(token)
    total = digit = 0
    for char in token.replace("两", "二"):
        if char in "十百":
            total += (digit or 1) * (10 if char == "十" else 100)
            digit = 0
        else:
            digit = "零一二三四五六七八九".index(char)
    return Decimal(total + digit)


def explicit_seconds(prompt):
    instructions = QUOTED.sub(lambda m: " " * len(m[0]), prompt)
    times = [Decimal(m) for m in ANCHOR.findall(instructions)]
    parts = list(TIME.finditer(instructions))
    i = 0
    while i < len(parts):
        match = parts[i]
        start, end = match.span()
        seconds = time_number(match[1])
        if match[2].lower().startswith(("分", "min")):
            seconds *= 60
            if i + 1 < len(parts):
                following = parts[i + 1]
                if not instructions[end : following.start()].strip() and not following[2].lower().startswith(
                    ("分", "min")
                ):
                    seconds += time_number(following[1])
                    end = following.end()
                    i += 1
        before, after = instructions[:start].rstrip(), instructions[end:].lstrip()
        directive = BEFORE_TIME.search(before)
        prefix = before[: directive.start()].rstrip() if directive else before
        begins_instruction = not prefix or prefix[-1] in "，、,。；;:：!！\n" or OUTPUT_CONTEXT.search(prefix)
        if (
            ((directive or AFTER_TIME.match(after)) and begins_instruction)
            or not before
            and not after.strip("。.!！")
        ):
            times.append(seconds)
        i += 1
    return max(times, default=Decimal(0))


def script_duration(prompt, speed):
    if not prompt:
        return 0
    requested = explicit_seconds(prompt)
    if requested > 0:
        return check_duration(int((requested * 1000).to_integral_value(rounding=ROUND_CEILING)), "指定时长")
    cjk = len(CJK.findall(prompt))
    other_words = len(WORDS.findall(CJK.sub(" ", prompt)))
    seconds = Decimal(cjk) / 4 + Decimal(other_words) / Decimal("2.5")
    milliseconds = seconds * 100_000 / (100 + Decimal(str(speed)))
    return min(MAX_SOURCE_MS, max(5000, int(milliseconds.to_integral_value(rounding=ROUND_CEILING))))


def stem_count(prompt):
    match = TRACKS.search(prompt)
    if not match:
        return 1
    word = match[1].lower()
    number = int(word) if word.isdecimal() else TRACK_WORDS.get(word, 0)
    if not 1 <= number <= 6:
        api.invalid("音轨分离最多支持 6 轨，请填写 1–6 轨。")
    return number


def estimate(params, durations):
    kind = api.price_kind(params)
    tracks = 1
    source_ms = None
    prompt = params.get("prompt", "")
    if kind in ("dubbing", "reference-video"):
        source_ms = check_duration(durations.get(params["video_urls"][0]), "参考视频")
        estimated, source = source_ms, "media"
    elif kind == "separate":
        tracks = stem_count(prompt)
        source_ms = check_duration(durations.get(params["audio_urls"][0]), "分轨音频")
        estimated, source = source_ms * tracks, "stems"
    else:
        estimated, source = (
            script_duration(prompt, params.get("audio_config", {}).get("speech_rate", 0)),
            "text",
        )
        files = [url for url in params.get("audio_urls", []) if not url.startswith(("speaker://", "file://"))]
        if files:
            source_ms = max(check_duration(durations.get(url), "参考音频") for url in files)
            if source_ms >= estimated:
                estimated, source = source_ms, "media"
        if not estimated:
            duration_error("填写台词、声音说明或指定时长后即可估算本次预留。")
    return {
        "price_kind": kind,
        "estimate_source": source,
        "estimated_duration_ms": estimated,
        "source_duration_ms": source_ms,
        "estimated_tracks": tracks,
        "reserved_credits": float(api.reserve_credits(kind, estimated)),
        "usd_per_minute": float(api.RATES[kind]),
    }
