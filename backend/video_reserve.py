"""Platform video holds. Charge the provider's actual cost using the existing price snapshot."""
from decimal import Decimal, ROUND_CEILING
import json
from pathlib import Path


TIERS = json.loads(Path(__file__).with_name('video_reserve_tiers.json').read_text(encoding='utf-8'))


def reserve_amount(model, version, resolution, duration, reference_ms, estimate, ceiling):
    """Keep the original, unrounded-cost hold for new tariffs and unverified 4K."""
    policy = TIERS.get(model)
    if (not policy or policy['version'] != version or policy['fixedPercent'] is None
            or not resolution or resolution.lower() == '4k'):
        return ceiling
    pct = policy['fixedPercent'] if duration > 0 and reference_ms == 0 else 20
    halves = (estimate * (100 + pct) / 50).to_integral_value(rounding=ROUND_CEILING)
    return min(ceiling, halves / 2)


def video_estimate(model, resolution, duration, reference_ms, usd, profile, charge, *, reserve_usd=None):
    """Quote with the model's own input pricing, time rounding and credit conversion."""
    estimate = charge(usd)
    ceiling = charge((usd if reserve_usd is None else reserve_usd) * Decimal('1.6'))
    reserved = reserve_amount(model, profile['version'], resolution, duration, reference_ms, estimate, ceiling)
    return {'estimated': estimate, 'reserved': reserved, 'estimated_usd': usd,
            'reference_ms': reference_ms, 'profile': profile}
