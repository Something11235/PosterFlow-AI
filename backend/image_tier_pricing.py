"""Server-authoritative resolution tiers. Never trust a client's unit price."""
import re
import unicodedata
from decimal import Decimal

VERSION = 3
# The tier ledger and its reconciliation RPCs remain v3. Only these models
# require a new client quote when the amount changes.
APIMART_VERSION = 4
NANO3 = 'gemini-nano-banana-3'
NANO_MODELS = frozenset({NANO3, 'gemini-nano-banana-2.1'})
APIMART_REPRICED = NANO_MODELS | {'seedream-5-5', 'grok-imagine-image-2.0'}
SVG_MAX = {'1K': Decimal('2.5'), '2K': Decimal('6')}
SEEDREAM_SURCHARGE_FROM = {'1K': 5, '1.5K': 5, '2K': 7}
GPT25 = frozenset({'gpt-image-2.5-flare', 'gpt-image-2.5-sunburst'})
GPT26 = frozenset({'gpt-image-2.6-flare', 'gpt-image-2.6-sunburst'})
TIERS = {**{model: ('1K', '2K', '4K') for model in GPT25 | GPT26},
         'gemini-nano-banana-3': ('1K', '2K', '4K'),
         'gemini-nano-banana-2.1': ('1K', '2K', '4K'),
         'grok-imagine-image-2.0': ('1K', '2K'),
         'seedream-5-5': ('1K', '1.5K', '2K'),
         'seedream-5-0-pro': ('1K', '1.5K', '2K')}


def resolution(model, data):
    choices = TIERS.get(model)
    if not choices:
        return None
    value = data.get('resolution', choices[0])
    if not isinstance(value, str) or value.upper() not in choices:
        raise ValueError('请选择当前模型支持的分辨率档位。')
    value = value.upper()
    if model in ('seedream-5-0-pro', 'seedream-5-5') and data.get('size') == 'custom':
        try:
            pixels = int(data['custom_width']) * int(data['custom_height'])
        except (KeyError, ValueError, TypeError):
            raise ValueError('自定义尺寸无效。') from None
        value = '2K' if pixels > 2601124 else '1K'
    return value


def unit_cost(model, tier, references=0, *, svg=False, version=APIMART_VERSION):
    """Maximum per result. The database settles SVG from the provider receipt."""
    if model not in TIERS or tier not in TIERS[model]:
        raise ValueError('不支持的模型或分辨率。')
    if svg:
        if model != NANO3 or tier not in SVG_MAX:
            raise ValueError('不支持的分层 SVG 档位。')
        if version == APIMART_VERSION:
            return SVG_MAX[tier]
    base = Decimal('2') if model == 'seedream-5-0-pro' else Decimal('1')
    rank = (1 if tier == '2K' else 0) if model in ('seedream-5-0-pro', 'seedream-5-5') else TIERS[model].index(tier)
    if references and model in GPT26:
        base += Decimal('0.5')
    if references and model == 'grok-imagine-image-2.0':
        base += Decimal('1')
    if svg:  # Quote from a v3 browser, for the stale-price check only.
        base += Decimal('0.5')
    if version == APIMART_VERSION and (
        (model == 'seedream-5-5' and references >= SEEDREAM_SURCHARGE_FROM[tier])
        or (model == 'grok-imagine-image-2.0' and not references)
        or (model in NANO_MODELS and tier == '4K')
    ):
        base += Decimal('0.5')
    return base + Decimal('0.5') * rank


# Pixel-only image routes cannot send "auto". Only use a supported, explicit
# aspect cue from the positive prompt. Preserve the provider's square fallback.
_PROMPT_ASPECTS = {
    '16:9': 'landscape_16_9', '9:16': 'portrait_9_16', '4:3': 'landscape_4_3',
    '3:4': 'portrait_3_4', '21:9': 'wide_21_9', '1:1': 'square_1_1',
}
_ASPECT = re.compile(r'(?<![\d.:])(?:16\s*:\s*9|9\s*:\s*16|4\s*:\s*3|3\s*:\s*4|21\s*:\s*9|1\s*:\s*1)(?![\d.:])')
_DIRECTION = re.compile(r'横[屏版幅向]|竖[屏版幅向]|纵[版向]|正方形|方图|\b(?:landscape|portrait) (?:format|orientation)\b', re.I)
_NEGATED = re.compile(r'(?:不要|不用|避免|不使用|不选|非|去掉|排除|拒绝|not|avoid)\s*(?:使用|选择|用)?\s*$', re.I)


def prompt_aspect(prompt):
    if not isinstance(prompt, str):
        return None
    text = unicodedata.normalize('NFKC', prompt[:6000]).replace('∶', ':')
    for pattern in (_ASPECT, _DIRECTION):
        for match in reversed(list(pattern.finditer(text))):
            if _NEGATED.search(text[max(0, match.start() - 16):match.start()]):
                continue
            value = match.group().lower()
            if pattern is _ASPECT:
                return _PROMPT_ASPECTS[''.join(value.split())]
            if value.startswith(('横', 'landscape')):
                return 'landscape_16_9'
            if value.startswith(('竖', '纵', 'portrait')):
                return 'portrait_9_16'
            return 'square_1_1'
    return None


def pixels(server, data):
    """Use documented pixel-size input for BuyToken, retaining selected aspect."""
    tier = resolution(data.get('model'), data)
    if not tier:
        return None
    side = {'1K': 1024, '2K': 2048, '4K': 4096}[tier]
    size = data.get('size')
    if not size and data.get('model') in GPT25 | GPT26:
        size = prompt_aspect(data.get('prompt'))
    shape = server.SIZE_OPTIONS.get(size, {'width': 1, 'height': 1})
    if data.get('size') == 'custom':
        shape = {'width': int(data['custom_width']), 'height': int(data['custom_height'])}
    # Bound the longest edge; the API receives concrete pixels, not an
    # undocumented quality/resolution enum. Custom sizes supply the aspect.
    scale = side / max(shape['width'], shape['height'])
    width = max(64, round(shape['width'] * scale / 8) * 8)
    height = max(64, round(shape['height'] * scale / 8) * 8)
    return f'{width}x{height}'
