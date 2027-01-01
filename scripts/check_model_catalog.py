"""Compare local model catalogs without starting Flask or calling a provider.

Before editing use --snapshot artifacts/models-before.json, then --compare
artifacts/models-before.json. The snapshot contains only public IDs and names.
"""
import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
if __name__ == '__main__':
    sys.path.insert(0, str(ROOT))


# Evaluate source exports, not the last build or a regex over JavaScript.
PROBE = """
import {MODEL_BADGE_GROUPS} from './modelBadgeCatalog.js';
import {DEFAULT_MODEL_BADGES, BADGE_LABELS} from './modelBadges.js';
import {canvasModelOptions, canvasGenerationSettings} from './creationCanvasGeneration.js';
import {defaultVideoForModel} from './video.js';

const groups = {}, names = {}, canvas = {};
for (const {value: group, options} of MODEL_BADGE_GROUPS) {
  if (Object.hasOwn(groups, group)) throw Error('duplicate group ' + group);
  groups[group] = options.map(({value, label}) => {
    if (!value?.trim() || value !== value.trim() || !label?.trim()) {
      throw Error('Invalid model ID or name in ' + group + ' (' + value + ')');
    }
    names[value] = label;
    return value;
  });
}
for (const kind of ['image', 'video']) {
  canvas[kind] = canvasModelOptions(kind).map(({value: model}) => {
    const settings = canvasGenerationSettings({kind, model, billingMode:'platform'});
    if (kind === 'video' && defaultVideoForModel(model).model !== model) {
      throw Error('video.js falls back to another model for ' + model);
    }
    return settings.model;
  });
}
console.log(JSON.stringify({groups, names, canvas, badges:DEFAULT_MODEL_BADGES, tags:Object.keys(BADGE_LABELS)}));
"""


def same_members(area, expected, actual):
    missing = sorted((Counter(expected) - Counter(actual)).elements())
    extra = sorted((Counter(actual) - Counter(expected)).elements())
    if missing or extra:
        raise ValueError(f'{area} missing {missing}, extra {extra}')


def compare(client, groups, defaults):
    same_members('modelBadgeCatalog.js groups', groups.keys(), client['groups'].keys())
    ids = [model for models in groups.values() for model in models]
    for model, count in Counter(ids).items():
        if count > 1:
            raise ValueError(f'model_badges.py duplicate ID {model}')
    for group, models in groups.items():
        options = client['groups'][group]
        same_members(f'modelBadgeCatalog.js {group}', models, options)
        if list(models) != options:
            raise ValueError(f'{group} default order differs between modelBadgeCatalog.js and model_badges.py')
    for group in ('image', 'video'):
        same_members(f'canvas {group}', groups[group], client['canvas'][group])
    same_members('model_badges.py defaults', ids, defaults.keys())
    same_members('modelBadges.js defaults', ids, client['badges'].keys())
    for model in ids:
        if defaults[model] != client['badges'][model]:
            raise ValueError(f'default badge differs for {model} in modelBadges.js and model_badges.py')


def check_workspace():
    from backend import model_badges as api
    from backend.video_routes import VIDEO_MODELS

    probe = subprocess.run(
        ['node', '--input-type=module', '-'], input=PROBE, cwd=ROOT / 'frontend/src/lib',
        encoding='utf-8', stdout=subprocess.PIPE, check=True, timeout=30,
    )
    client = json.loads(probe.stdout)
    compare(client, api.MODEL_GROUPS, api.DEFAULTS)
    same_members('badge values', api.BADGE_VALUES, client['tags'])
    same_members('health model IDs', client['names'].keys(), api.HEALTH_MODEL_IDS)
    same_members('video_routes.py VIDEO_MODELS', api.MODEL_GROUPS['video'], VIDEO_MODELS)
    return client['names']


def addition_notices(old, names, video_models):
    for model in sorted(names.keys() - old.keys()):
        notice = (f'+ {names[model]} [目录 ID {model}] 部署前核实服务商和实际请求 ID，提醒站主开通正式 Key。'
                  '若未确认，交付时再提醒。')
        if model in video_models:
            notice += ' 按 docs/video-reservation.md 核对计费版本与积分预留档位，无可比实单时先保守预留。'
        yield notice


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--snapshot', type=Path, help='create a new baseline file, never overwrite')
    mode.add_argument('--compare', type=Path, help='list changes since a verified baseline')
    args = parser.parse_args()
    names = check_workspace()
    if args.snapshot:
        args.snapshot.parent.mkdir(parents=True, exist_ok=True)
        with args.snapshot.open('x', encoding='utf-8') as out:
            json.dump({'model_catalog_v1': names}, out, ensure_ascii=False, indent=2)
    if args.compare:
        data = json.loads(args.compare.read_text(encoding='utf-8-sig'))
        old = data.get('model_catalog_v1') if isinstance(data, dict) else None
        if not isinstance(old, dict) or not old or not all(isinstance(v, str) for v in old.values()):
            raise ValueError('expected a catalog snapshot, use --snapshot before editing')
        for model in sorted(old.keys() - names.keys()):
            print(f'- {model} (verify historical jobs)')
        from backend.video_routes import VIDEO_MODELS
        for notice in addition_notices(old, names, VIDEO_MODELS):
            print(notice)
    print(f'[pass] {len(names)} catalog IDs, order, badges, canvas and video routes. Provider access untested.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f'[fail] model catalog: {error}')
