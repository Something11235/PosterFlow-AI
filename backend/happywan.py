"""APIMart HappyWan Standard and Prime video parameters, references and Gold estimates."""
import re
from decimal import Decimal, ROUND_CEILING

try:
    from backend.video_reserve import video_estimate
    from backend.music_provider import safe_media_url
    from backend.seedance25 import cost_credits
    from backend.video_provider import HAPPYWAN_MODELS as MODELS, SIZES, VideoError, video_text
except ModuleNotFoundError:
    from video_reserve import video_estimate
    from music_provider import safe_media_url
    from seedance25 import cost_credits
    from video_provider import HAPPYWAN_MODELS as MODELS, SIZES, VideoError, video_text

LIMITS = {'image': 30 << 20, 'video': 200 << 20, 'audio': 15 << 20}
COUNTS = {'image': 50, 'video': 10, 'audio': 10}
PROFILE = {'version': 'happywan-gold-usd-half-v1', 'usd_cny': '7', 'credit_cny': '0.38', 'markup': '1.2'}
# USD per second, ordered as output and input. The supplier quotes 10 Gold credits per USD.
RATES = {
    'happywan': {'480p': ('.04286', '.04286'), '720p': ('.08571', '.08571'), '1080p': ('.17143', '.17143')},
    'happywan-prime': {'480p': ('.06429', '.03857'), '720p': ('.12857', '.07714'), '1080p': ('.25714', '.15429')},
}
AUDIO_CODECS = {'mp4a', '.mp3', 'mp3 ', 'mp3'}
PCM_CODECS = {'sowt', 'twos', 'lpcm', 'in24', 'in32', 'fl32', 'fl64', 'raw ', 'ipcm', 'fpcm'}
FIELDS = {'model', 'prompt', 'resolution', 'size', 'aspect_ratio', 'duration', 'omni_reference_task_type',
          'generation_type', 'audio', 'watermark', 'return_last_frame', 'nsfw_check', 'seed', 'output_format'}
MENTION = re.compile(r'@(图片|视频|音频)([1-9][0-9]*)')


def normalized_parameters(data):
    if not isinstance(data, dict) or data.get('model') not in MODELS or set(data) - FIELDS:
        raise VideoError('INVALID_VIDEO_INPUT', '请选择 HappyWan 支持的模型与参数。')
    kind = data.get('omni_reference_task_type', 'auto')
    resolution = data.get('resolution', '1080p')
    ratio = data.get('aspect_ratio', data.get('size', 'adaptive'))
    duration = data.get('duration', -1 if kind == 'edit' else 5)
    if kind not in ('auto', 'reference', 'edit', 'extend'):
        raise VideoError('INVALID_VIDEO_INPUT', '请选择自动、参考生成、编辑或延长。')
    if not isinstance(resolution, str) or resolution.lower() not in RATES[data['model']]:
        raise VideoError('INVALID_VIDEO_INPUT', 'HappyWan 支持 480P、720P 和 1080P。')
    if not isinstance(ratio, str) or ratio not in SIZES or data.get('size', ratio) != ratio:
        raise VideoError('INVALID_VIDEO_INPUT', '请选择有效且一致的画幅。')
    if type(duration) is not int or not (duration == -1 or 2 <= duration <= 45):
        raise VideoError('INVALID_VIDEO_INPUT', 'HappyWan 支持 2–45 整秒或自动时长。')
    if kind in ('edit', 'extend') and ratio != 'adaptive':
        raise VideoError('VIDEO_TASK_CONSTRAINT', '视频编辑和延长须使用自适应画幅。')
    if kind == 'edit' and duration != -1:
        raise VideoError('VIDEO_TASK_CONSTRAINT', '视频编辑须使用自动时长。')
    if data.get('seed', -1) != -1 or type(data.get('seed', -1)) is not int or data.get('output_format', 'mp4') != 'mp4':
        raise VideoError('INVALID_VIDEO_INPUT', 'HappyWan 仅支持自动种子与 MP4 输出。')
    body = {'model': data['model'], 'prompt': video_text(data.get('prompt', ''), '提示词', 20000),
            'resolution': resolution.lower(), 'aspect_ratio': ratio, 'duration': duration, 'omni_reference_task_type': kind}
    if 'generation_type' in data:
        if data['generation_type'] not in ('frame', 'reference'):
            raise VideoError('INVALID_VIDEO_INPUT', '图片用途须为帧图或参考图。')
        body['generation_type'] = data['generation_type']
    for name in ('audio', 'watermark', 'return_last_frame', 'nsfw_check'):
        value = data.get(name, name == 'audio')
        if type(value) is not bool:
            raise VideoError('INVALID_VIDEO_INPUT', 'HappyWan 的声音、水印、尾帧和审核开关须为布尔值。')
        body[name] = value
    return body


def check_dimensions(width, height, maximum):
    if type(width) is not int or type(height) is not int or min(width, height) < 240 or max(width, height) > maximum or max(width, height) > 8 * min(width, height):
        raise VideoError('VIDEO_REFERENCE_RESOLUTION', f'素材宽高须在 240–{maximum} 像素之间，长边最多为短边的 8 倍。')


def check_media(ref):
    kind = ref.get('kind')
    if kind not in ('image', 'audio', 'video') or ref.get('asset_url'):
        raise VideoError('VIDEO_REFERENCE_TYPE', 'HappyWan 仅接受已上传或链接导入的图片、视频和音频。')
    if type(ref.get('size')) is not int or not 0 < ref['size'] <= LIMITS[kind]:
        raise VideoError('VIDEO_REFERENCE_SIZE', '图片、视频、音频单份上限分别为 30、200、15 MB。')
    if kind in ('image', 'video'):
        check_dimensions(ref.get('width'), ref.get('height'), 8000 if kind == 'image' else 4096)
    if kind in ('video', 'audio'):
        if type(ref.get('duration_ms')) is not int or not 2000 <= ref['duration_ms'] <= 45000:
            raise VideoError('VIDEO_REFERENCE_DURATION', '每段视频和音频须为 2–45 秒。')
        if ref.get('role') is not None:
            raise VideoError('VIDEO_REFERENCE_ROLE', '只有图片可以选择帧或参考图角色。')
    if kind == 'video':
        fps, codec, container = ref.get('fps'), ref.get('codec'), ref.get('container')
        audio = ref.get('audio_codecs')
        supported_audio = AUDIO_CODECS | PCM_CODECS if container == 'mov' else AUDIO_CODECS
        if (type(fps) not in (int, float) or not 24 <= fps <= 60 or codec not in ('avc1', 'avc3', 'hvc1', 'hev1')
                or container not in ('mp4', 'mov') or not isinstance(audio, list)
                or any(not isinstance(c, str) or c not in supported_audio for c in audio)):
            raise VideoError('VIDEO_REFERENCE_FORMAT', '参考视频须为 24–60 FPS 的 H.264/H.265 MP4 或 MOV。音轨支持 AAC/MP3，MOV 另支持 PCM。')


def image_roles(refs, generation):
    roles = []
    for image in (item for item in refs if item['kind'] == 'image'):
        role = image.get('role')
        if role is None:
            role = ('first_frame' if not roles else 'last_frame') if generation == 'frame' else 'reference_image'
        if role not in ('first_frame', 'last_frame', 'reference_image'):
            raise VideoError('VIDEO_REFERENCE_ROLE', '请选择首帧、尾帧或参考图。')
        roles.append(role)
    return roles


def validate_references(refs, body):
    if not isinstance(refs, list) or len(refs) > sum(COUNTS.values()):
        raise VideoError('VIDEO_REFERENCE_COUNT', '最多 50 张图片、10 段视频、10 段音频。')
    identifiers = set()
    counts = dict.fromkeys(COUNTS, 0)
    durations = {'video': 0, 'audio': 0}
    for ref in refs:
        if not isinstance(ref, dict) or not isinstance(ref.get('id'), str) or not ref['id'] or ref['id'] in identifiers:
            raise VideoError('VIDEO_REFERENCE_INVALID', '素材无效或重复，请重新选择。')
        check_media(ref)
        identifiers.add(ref['id'])
        counts[ref['kind']] += 1
        if ref['kind'] in durations:
            durations[ref['kind']] += ref['duration_ms']
    if any(counts[kind] > limit for kind, limit in COUNTS.items()):
        raise VideoError('VIDEO_REFERENCE_COUNT', '最多 50 张图片、10 段视频、10 段音频。')
    if max(durations.values()) > 45000:
        raise VideoError('VIDEO_REFERENCE_DURATION', '参考视频和参考音频各自总时长最多 45 秒。')
    generation = body.get('generation_type')
    roles = image_roles(refs, generation)
    frames = any(role != 'reference_image' for role in roles)
    kind = body['omni_reference_task_type']
    if frames and (len(set(roles)) != len(roles) or 'reference_image' in roles or counts['video'] or counts['audio'] or kind != 'auto'):
        raise VideoError('VIDEO_REFERENCE_ROLE', '首帧和尾帧各最多一张，须使用自动模式，不能混合参考素材。')
    if roles and generation and generation != ('frame' if frames else 'reference'):
        raise VideoError('VIDEO_REFERENCE_ROLE', '图片用途与所选角色不一致。')
    if kind in ('edit', 'extend') and not counts['video']:
        raise VideoError('VIDEO_TASK_CONSTRAINT', '编辑或延长须提供源视频。')
    if kind == 'extend' and counts['audio']:
        raise VideoError('VIDEO_TASK_CONSTRAINT', '延长视频时请移除独立参考音频。')
    if not refs and (not body['prompt'] or kind == 'reference'):
        raise VideoError('INVALID_VIDEO_INPUT', '请填写提示词；参考生成须添加至少一份参考素材。')
    kinds = {'图片': 'image', '视频': 'video', '音频': 'audio'}
    for label, number in MENTION.findall(body['prompt']):
        if len(number) > 2 or int(number) > counts[kinds[label]]:
            raise VideoError('VIDEO_REFERENCE_INVALID', '提示词引用了未添加的素材，请核对编号。')
    return durations['video']


def estimate(body, refs):
    reference_ms = validate_references(refs, body)
    output_seconds = Decimal(45 if body['duration'] == -1 else body['duration'])
    input_seconds = Decimal(reference_ms) / 1000
    output_rate, input_rate = map(Decimal, RATES[body['model']][body['resolution']])
    usd = output_seconds * output_rate + input_seconds * input_rate
    reserve_seconds = (output_seconds + input_seconds * input_rate / output_rate).to_integral_value(rounding=ROUND_CEILING)
    return video_estimate(body['model'], body['resolution'], body['duration'], reference_ms, usd,
                          PROFILE, cost_credits, reserve_usd=reserve_seconds * output_rate)


def payload(body, refs, urls):
    validate_references(refs, body)
    if len(refs) != len(urls) or any(not safe_media_url(url) for url in urls):
        raise VideoError('VIDEO_REFERENCE_INVALID', '素材下载地址无效，请重新添加。')
    result = {**body, 'resolution': body['resolution'].upper()}
    result['prompt'] = MENTION.sub(lambda match: ('图' if match[1] == '图片' else match[1]) + match[2], body['prompt'])
    roles = iter(image_roles(refs, body.get('generation_type')))
    for ref, url in zip(refs, urls):
        if ref['kind'] == 'image':
            result.setdefault('image_with_roles', []).append({'url': url, 'role': next(roles)})
        else:
            result.setdefault(ref['kind'] + '_urls', []).append(url)
    if 'image_with_roles' in result:
        result['generation_type'] = 'reference' if result['image_with_roles'][0]['role'] == 'reference_image' else 'frame'
    return result
