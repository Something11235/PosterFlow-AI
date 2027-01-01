"""APIMart Muse Video 2.0 Ext. One 720p clip with native audio per request."""
from decimal import Decimal

try:
    from backend.video_reserve import video_estimate
    from backend.music_provider import safe_media_url
    from backend.seedance25 import cost_credits
    from backend.video_provider import MUSE_VIDEO as MODEL, VideoError, video_text
except ModuleNotFoundError:
    from video_reserve import video_estimate
    from music_provider import safe_media_url
    from seedance25 import cost_credits
    from video_provider import MUSE_VIDEO as MODEL, VideoError, video_text


PROFILE = {'version': 'muse-video-gold-usd-half-v1', 'usd_cny': '7', 'credit_cny': '0.38', 'markup': '1.2'}
DEFAULT_USD_PER_SECOND = Decimal('0.012')
RATIOS = ('auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9')
MAX_IMAGES = 10
MAX_IMAGE_BYTES = 11 * 1024 * 1024


def normalized_parameters(data):
    allowed = {'model', 'prompt', 'duration', 'resolution', 'aspect_ratio', 'generation_type'}
    if data.get('model') != MODEL or set(data) - allowed:
        raise VideoError('INVALID_VIDEO_INPUT', '请使用 Muse Video 2.0 Ext 支持的参数。')
    prompt = video_text(data.get('prompt', ''), '提示词', 32000)
    if not prompt:
        raise VideoError('INVALID_VIDEO_INPUT', 'Muse Video 文生和图生视频都需要提示词。')
    duration = data.get('duration', 10)
    ratio = data.get('aspect_ratio', 'auto')
    if (type(duration) is not int or not 4 <= duration <= 30 or ratio not in RATIOS
            or data.get('resolution', '720p') != '720p'):
        raise VideoError('INVALID_VIDEO_INPUT', 'Muse Video 固定为 720P，请选择 4–30 秒的整数时长和有效画幅。')
    body = dict(model=MODEL, prompt=prompt, duration=duration, resolution='720p', aspect_ratio=ratio)
    # Automatic mode is represented by omitting generation_type on the wire.
    mode = data.get('generation_type', 'auto')
    if mode not in ('auto', 'frame', 'reference'):
        raise VideoError('INVALID_VIDEO_INPUT', '请选择自动、首帧或参考图模式。')
    if mode != 'auto':
        body['generation_type'] = mode
    return body


def validate_references(refs, body):
    if not isinstance(refs, list) or len(refs) > MAX_IMAGES:
        raise VideoError('VIDEO_REFERENCE_COUNT', 'Muse Video 最多支持 10 张图片。')
    if body.get('generation_type') == 'frame' and len(refs) != 1:
        raise VideoError('VIDEO_REFERENCE_COUNT', '首帧模式需要且只能使用 1 张图片。')
    if body.get('generation_type') == 'reference' and not refs:
        raise VideoError('VIDEO_REFERENCE_COUNT', '参考图模式需要 1–10 张图片。')
    seen = set()
    size = 0
    for ref in refs:
        if not isinstance(ref, dict) or ref.get('kind') != 'image' or 'asset_url' in ref:
            raise VideoError('VIDEO_REFERENCE_TYPE', 'Muse Video 仅支持上传或导入 JPG、PNG、WebP 图片。')
        if 'role' in ref:
            raise VideoError('VIDEO_REFERENCE_ROLE', 'Muse Video 请在生成模式中选择图片用途。')
        identifier = ref.get('id')
        if not isinstance(identifier, str) or not identifier or identifier in seen:
            raise VideoError('VIDEO_REFERENCE_INVALID', '图片无效或重复。')
        seen.add(identifier)
        if type(ref.get('size')) is not int or ref['size'] <= 0:
            raise VideoError('VIDEO_REFERENCE_SIZE', '未能核实图片大小，请重新上传。')
        size += ref['size']
    if size > MAX_IMAGE_BYTES:
        raise VideoError('VIDEO_REFERENCE_SIZE', 'Muse Video 所有参考图片合计不得超过 11 MiB。')
    return 0


def estimate(body, refs):
    """Offline fallback. The reservation uses the database's latest verified rate."""
    validate_references(refs, body)
    usd = body['duration'] * DEFAULT_USD_PER_SECOND
    return video_estimate(MODEL, '720p', body['duration'], 0, usd, PROFILE, cost_credits)


def payload(body, refs, urls):
    result = normalized_parameters(body)
    validate_references(refs, result)
    if len(urls) != len(refs) or any(not safe_media_url(url) for url in urls):
        raise VideoError('VIDEO_REFERENCE_INVALID', '请重新添加有效的参考图片。')
    result['n'] = 1
    if refs:
        # In automatic mode the first image is the first frame. Preserve the order.
        result['image_urls'] = list(urls)
    return result
