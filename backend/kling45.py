"""APIMart Kling 4.5 Preview — fixed duration and native audio."""
from decimal import Decimal

try:
    from backend.video_reserve import video_estimate
    from backend.music_provider import safe_media_url
    from backend.seedance25 import cost_credits
    from backend.video_provider import KLING45 as MODEL, SIZES, VideoError, video_text
except ModuleNotFoundError:
    from video_reserve import video_estimate
    from music_provider import safe_media_url
    from seedance25 import cost_credits
    from video_provider import KLING45 as MODEL, SIZES, VideoError, video_text

PROFILE = {'version': 'kling45-gold-usd-half-v1', 'usd_cny': '7', 'credit_cny': '0.38', 'markup': '1.2'}
RATES = {'480p': Decimal('0.05294'), '1080p': Decimal('0.19853')}


def normalized_parameters(data):
    if data.get('model') != MODEL or set(data) - {'model', 'prompt', 'duration', 'resolution', 'aspect_ratio', 'nsfw_check'}:
        raise VideoError('INVALID_VIDEO_INPUT', '请使用（可灵）Kling 4.5 Preview 支持的参数。')
    prompt = video_text(data.get('prompt'), '提示词', 32000)
    if not prompt:
        raise VideoError('INVALID_VIDEO_INPUT', 'Kling 文生和图生视频都需要提示词。')
    duration = data.get('duration', 5)
    resolution = data.get('resolution', '1080p')
    ratio = data.get('aspect_ratio', '16:9')
    check = data.get('nsfw_check', False)
    if (type(duration) is not int or not 3 <= duration <= 45 or not isinstance(resolution, str)
            or resolution not in RATES or not isinstance(ratio, str) or ratio not in SIZES - {'adaptive'}
            or type(check) is not bool):
        raise VideoError('INVALID_VIDEO_INPUT', '请选择 3–45 秒整数时长、480P 或 1080P 及有效画幅。')
    return dict(model=MODEL, prompt=prompt, duration=duration, resolution=resolution, aspect_ratio=ratio, nsfw_check=check)


def validate_references(refs, body):
    if len(refs) > 2:
        raise VideoError('VIDEO_REFERENCE_COUNT', 'Kling 最多支持首帧和尾帧各一张。')
    roles = set()
    ids = set()
    for ref in refs:
        if not isinstance(ref, dict) or ref.get('kind') != 'image' or 'asset_url' in ref:
            raise VideoError('VIDEO_REFERENCE_TYPE', '请上传或导入首帧、尾帧图片。')
        role = ref.get('role')
        identifier = ref.get('id')
        if not isinstance(identifier, str) or not identifier or identifier in ids:
            raise VideoError('VIDEO_REFERENCE_INVALID', '图片无效或重复。')
        if role not in ('first_frame', 'last_frame') or role in roles:
            raise VideoError('VIDEO_REFERENCE_ROLE', '请指定首帧和可选的尾帧。')
        roles.add(role)
        ids.add(identifier)
    if refs and 'first_frame' not in roles:
        raise VideoError('VIDEO_REFERENCE_ROLE', '尾帧必须搭配首帧使用。')
    return 0


def estimate(body, refs):
    validate_references(refs, body)
    usd = body['duration'] * RATES[body['resolution']]
    return video_estimate(MODEL, body['resolution'], body['duration'], 0, usd, PROFILE, cost_credits)


def payload(body, refs, urls):
    validate_references(refs, body)
    result = normalized_parameters(body)
    if len(urls) != len(refs) or any(not safe_media_url(url) for url in urls):
        raise VideoError('VIDEO_REFERENCE_INVALID', '请重新添加有效的帧图。')
    if refs:
        # The API rejects aspect_ratio when frames are supplied.
        result.pop('aspect_ratio')
        frames = {ref['role']: url for ref, url in zip(refs, urls)}
        result['image_urls'] = [frames[role] for role in ('first_frame', 'last_frame') if role in frames]
    return result
