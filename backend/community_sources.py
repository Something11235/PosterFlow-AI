"""Resolve original outputs through the authenticated owner's completed job ledger."""
import os
import logging
import re
import uuid
from pathlib import Path

if __package__:
    from . import music_provider, video_provider
    from .community_store import CommunityError
    from .prompt_history import creation_result_metadata, music_prompt_snapshot
    from .supabase_service import SupabaseError, SupabaseGateway
    from .apimart_image_provider import MODELS as ASYNC_IMAGE_MODELS
else:
    import music_provider, video_provider
    from community_store import CommunityError
    from prompt_history import creation_result_metadata, music_prompt_snapshot
    from supabase_service import SupabaseError, SupabaseGateway
    from apimart_image_provider import MODELS as ASYNC_IMAGE_MODELS


MEDIA = {'image', 'music', 'video'}
DEMO = {
    'image': ('海岸晨光 · 本地示例图', '绘制海岸风景，让远处的光映在海面上。'),
    'music': ('海岸序曲 · 本地示例音乐', '用一小段明亮的旋律作为开场。'),
    'video': ('海岸光影 · 本地示例视频', '将海岸的光影做成一段简短视频。'),
}
FILENAME = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9_.-]{0,180}\.(?:png|jpe?g|webp|gif)', re.I)


def original_image_name(value):
    return value if isinstance(value, str) and FILENAME.fullmatch(value) else None


def demo_source(viewer, kind):
    title, prompt = DEMO[kind]
    return {'id': str(uuid.uuid5(uuid.NAMESPACE_URL, 'community/' + viewer['id'] + '/' + kind)),
            'title': title, 'prompt': prompt, 'model': '本地演示', 'parameters': {}, 'asset_count': 1,
            'created_at': '', 'demo': True}


def owned_rows(viewer, kind, source_id=None):
    uid = viewer['id']
    params = {'user_id': 'eq.' + uid, 'billing_mode': 'eq.platform', 'order': 'created_at.desc', 'limit': '1' if source_id else '50'}
    if source_id:
        params['request_id'] = 'eq.' + source_id
    if kind == 'image':
        table = 'generation_jobs'
        params.update(status='eq.succeeded', select='request_id,created_at,provider,model,prompt,metadata,image_keys')
    else:
        table = 'music_jobs' if kind == 'music' else 'video_jobs'
        params.update(owner_scope='eq.user-' + uid, billing_status='eq.settled',
                      status='eq.completed', provider_task_id='not.is.null',
                      select='request_id,created_at,model,history_prompt,history_parameters,generated_count,provider_task_id')
        if kind == 'video':
            params['operation'] = 'eq.generate'
            params['select'] += ',resolution,requested_duration,is_draft'
        else:
            params['select'] += ',version,operation'
    gateway = SupabaseGateway()
    rows = gateway._request('GET', '/rest/v1/' + table, params=params) or []
    if kind == 'image':
        # Older async jobs may store the selected resolution only on the
        # provider job. Look up all missing values in one owner-scoped query.
        missing = {r['request_id']: r for r in rows if (r.get('provider') == 'api.apimart.ai' or r.get('model') in ASYNC_IMAGE_MODELS)
                   and not (r.get('metadata') or {}).get('resolution')}
        if missing:
            try:
                details = gateway._request('GET','/rest/v1/apimart_image_jobs', params={
                    'owner_scope':'eq.user-' + uid, 'user_id':'eq.' + uid, 'billing_mode':'eq.platform',
                    'request_id':'in.(' + ','.join(missing) + ')', 'select':'request_id,pricing_resolution'}) or []
                for job in details:
                    row = missing.get(job['request_id'])
                    if row is not None and job.get('pricing_resolution'):
                        row['metadata'] = {**(row.get('metadata') or {}), 'resolution':job['pricing_resolution']}
            except SupabaseError as exc:
                # A temporary history lookup failure must not suppress an original.
                logging.getLogger(__name__).warning('image_source_resolution code=%s', exc.code)
    return rows


def source_data(row, kind):
    if kind == 'image':
        meta = row.get('metadata') or {}
        fields = {'size','custom_width','custom_height','quality','strength','aspect_ratio','resolution','style','seed','output_format'}
        parameters = {k: v for k, v in meta.items() if k in fields and isinstance(v, (str,int,float,bool))} if isinstance(meta,dict) else {}
        prompt = row.get('prompt') or ''
        count = len(row.get('image_keys') or [])
    else:
        creation = creation_result_metadata(row)
        prompt, parameters = creation['prompt'], creation['parameters']
        # Music's history_prompt is a formatted reading copy. Keep lyrics, sound
        # description and title as separate controls for an exact form refill.
        history = row.get('history_parameters')
        history = history if isinstance(history, dict) else {}
        if kind == 'music':
            for key in ('prompt','sound_prompt','title','lyrics','parameter_format'):
                if isinstance(history.get(key),str):
                    parameters[key] = history[key]
            if not prompt and any(parameters.get(key) for key in ('prompt', 'sound_prompt', 'lyrics', 'style', 'negative_tags')):
                prompt = music_prompt_snapshot(history)['prompt']
            for key in ('version','operation'):
                if row.get(key):
                    parameters.setdefault(key,row[key])
        else:
            if row.get('resolution'):
                parameters.setdefault('resolution',row['resolution'])
            if row.get('requested_duration'):
                parameters.setdefault('duration',row['requested_duration'])
            if row.get('is_draft'):
                parameters.setdefault('draft',True)
        count = row.get('generated_count') or 0
    return {'id': row['request_id'], 'title': prompt[:80] or row.get('model') or '未命名生成作品',
            'model': row.get('model') or '', 'prompt': prompt, 'parameters': parameters,
            'asset_count': count, 'created_at': row['created_at']}


def list_sources(viewer, kind, source_id=None):
    if viewer['local']:
        source = demo_source(viewer, kind)
        return [source] if source_id in (None, source['id']) else []
    available = []
    for row in owned_rows(viewer, kind, source_id):
        source = source_data(row, kind)
        if kind == 'image':
            # Preserve result positions. Never expose an unrecognized key as a path or URL.
            source['preview_filenames'] = [original_image_name(name) for name in row.get('image_keys') or []]
        if source_id and kind == 'video':
            # The billing ledger counts a successful task once, even when its
            # provider supplies several distinct videos. Only resolve the one
            # task selected for publication, never all fifty at list time.
            source['asset_count'] = len(provider_outputs(row, kind))
        if source['asset_count'] > 0:
            available.append(source)
    return available


def provider_outputs(row, kind):
    key = os.getenv('APIMART_MUSIC_API_KEY' if kind == 'music' else 'APIMART_VIDEO_API_KEY', '').strip()
    if not key:
        raise CommunityError('SOURCE_PROVIDER_UNAVAILABLE', '尚未配置原生成任务服务，暂时无法读取文件。', 503)
    task = row['provider_task_id']
    if kind == 'music':
        result = music_provider.query_music(key, task)
        files = [(track['audio_url'], track.get('wav_url')) for track in result['tracks']]
    else:
        if not video_provider.TASK_ID.fullmatch(task):
            return []
        result = video_provider.normalize_video_task(video_provider.video_request('GET', '/tasks/' + task + '?language=zh', key), task)
        files = [(video['url'], *video.get('download_urls', [])) for video in result['videos']]
    if result['status'] != 'completed':
        return []
    return [tuple(dict.fromkeys(url for url in candidates if url)) for candidates in files]


def copy_source(server, media, viewer, item, post_id):
    kind, source_id, index = item['kind'], item['source_id'], item['asset_index']
    missing = CommunityError('SOURCE_UNAVAILABLE', '未找到本人可发布的生成结果，原文件可能已过期。', 404)
    if viewer['local']:
        source = demo_source(viewer, kind)
        if source['id'] != source_id or index != 0:
            raise missing
        return media.put_demo_media(post_id=post_id, kind=kind), source

    rows = owned_rows(viewer, kind, source_id)
    if not rows:
        raise missing
    row = rows[0]
    source = source_data(row, kind)
    if kind == 'image':
        if not 0 <= index < source['asset_count']:
            raise missing
        name = original_image_name(row['image_keys'][index])
        if not name:
            raise missing
        if server._storage_backend() == 'local':
            path = Path(server.SAVE_FOLDER) / ('user-' + viewer['id']) / name
            if not path.is_file():
                raise missing
            with path.open('rb') as original:
                data = original.read(media.LIMITS['image'] + 1)
            return media.put_public_bytes(data, post_id=post_id, kind=kind), source
        source_url = server._supabase_create_signed_url('posterflow/user-' + viewer['id'] + '/images/' + name)
        return media.put_public_media(source_url, post_id=post_id, kind=kind), source

    outputs = provider_outputs(row, kind)
    if not 0 <= index < len(outputs) or not outputs[index]:
        raise missing
    source_url, *alternatives = outputs[index]
    return media.put_public_media(source_url, post_id=post_id, kind=kind, alternatives=alternatives), source
