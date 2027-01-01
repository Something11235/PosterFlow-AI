"""Public workflow v1. Only creative choices and a typed, acyclic graph may cross accounts."""
import math
import re

INPUTS = {
    'image': {'prompt', 'reference', 'image', 'frame'},
    'video': {'prompt', 'reference', 'image', 'frame', 'video', 'audio', 'tts'},
    'audio': {'prompt', 'reference', 'image', 'frame', 'video', 'audio', 'tts'},
    'tts': {'prompt'}, 'frame': {'video', 'reference'}, 'reference': set(), 'prompt': set(),
}
PARAMS = set(('size resolution duration imageMode aspect_ratio ratio generation_type workflow task '
              'omni_reference_task_type mj_speed mj_action mj_hd mj_thinking audio generate_audio watermark return_last_frame '
              'seed output_format speed volume language_code mode').split())
UNSAFE = re.compile(
    r'(?:[a-z]{2,15}://|(?:file|data|blob|speaker):|[a-z]:[\\/]|\\\\|/(?:Users|home|private|tmp)/'
    r'|bearer\s+|(?:api[_ -]?key|secret|token|authorization|password|signature|密钥)\s*[:=：]'
    r'|(?:sk[-_]|pk[-_]|sb_secret_|AIza|gh[pousr]_)[\w-]{6,}|eyJ[\w-]+\.[\w-]+\.|[A-Za-z0-9_+/=-]{80,})',
    re.IGNORECASE)


def check(ok, message='工作流含失效节点或不支持的参数，请在画布中检查。'):
    if not ok:
        raise ValueError(message)


def public_text(text, limit):
    check(isinstance(text, str) and len(text) <= limit and not UNSAFE.search(text)
          and not any(ord(c) < 32 and c not in '\n\r\t' for c in text),
          '公开信息可能含密钥、链接、私有路径或过长内容。请先移除，再预览。')
    return text


def check_workflow(data):
    check(isinstance(data, dict) and set(data) == {'format', 'nodes', 'edges'}
          and data['format'] == 'posterflow-workflow-1')
    nodes, edges = data['nodes'], data['edges']
    check(isinstance(nodes, list) and 2 <= len(nodes) <= 100 and isinstance(edges, list) and 1 <= len(edges) <= 256,
          '请分享含 2 至 100 个节点、1 至 256 条连线的工作流。')
    for index, item in enumerate(nodes):
        check(isinstance(item, dict) and not item.keys() - {'type', 'x', 'y', 'assetKind', 'text', 'params', 'model'})
        kind = item.get('type')
        check(isinstance(kind, str) and kind in INPUTS)
        for coord in ('x', 'y'):
            check(type(item.get(coord)) is int and abs(item[coord]) <= 100000)
        if 'assetKind' in item:
            check(kind == 'reference' and item['assetKind'] in ('image', 'video', 'audio', 'document'))
        if 'text' in item:
            check(kind == 'prompt')
            public_text(item['text'], 6000)
        if 'model' in item:
            check(kind in ('image', 'video', 'tts', 'audio')
                  and re.fullmatch(r'[a-zA-Z0-9._-]{1,80}', public_text(item['model'], 80)))
        params = item.get('params', {})
        check(isinstance(params, dict) and not params.keys() - PARAMS)
        for value in params.values():
            if isinstance(value, str):
                check(re.fullmatch(r'[a-zA-Z0-9._:-]{0,40}', public_text(value, 40)))
            else:
                check(type(value) is bool or type(value) in (int, float)
                      and -2147483648 <= value <= 2147483647 and math.isfinite(value))

    parents = [set() for _ in nodes]
    for edge in edges:
        check(isinstance(edge, list) and len(edge) == 2 and
              all(type(i) is int and 0 <= i < len(nodes) for i in edge))
        a, b = edge
        source, target = nodes[a], nodes[b]['type']
        check(a != b and source['type'] in INPUTS[target] and a not in parents[b] and
              (target != 'frame' or not parents[b]))
        if source['type'] == 'reference':
            check(target != 'frame' or source.get('assetKind', 'video') == 'video')
            check(target != 'image' or source.get('assetKind', 'image') == 'image')
            check(target != 'audio' or source.get('assetKind') != 'document')
        parents[b].add(a)
    pending = set(range(len(nodes)))
    while pending:
        ready = {i for i in pending if not parents[i].intersection(pending)}
        check(ready, '工作流含循环连线，请先断开回路。')
        pending -= ready
    return data
