"""Tavern metering bounds and examples. SQL prices and reserves each new request."""
from decimal import Context, Decimal, ROUND_CEILING, localcontext

try:
    from backend.supplier_prices import supplier_prices
    from backend.credits import credit_amount
except ModuleNotFoundError:
    from supplier_prices import supplier_prices
    from credits import credit_amount


PRICING_VERSION = 1
PRICING_MODEL = "deepseek-v4.1-flash"
CLAUDE_MODEL = "claude-opus-5-6"
CLAUDE_CONTEXT_LIMIT = 1_000_000
TOKEN_UNIT = 1_000_000
PRECISION = "0.0001"
MAX_SAFE_TOKENS = 2 ** 53 - 1
TAVERN_MODELS = {
    "gpt-6.3-astra": ("GPT-6.3 Astra", 128000),
    "gpt-6.2-sol": ("GPT-6.2 Sol", 128000),
    CLAUDE_MODEL: ("Claude Opus 5.6", 128000),
    PRICING_MODEL: ("DeepSeek 4.1 Flash", 393216),
}
# Match the SQL defaults when there is no supplier price card. A request's
# own rate_snapshot, never these display quotes, determines the final debit.
_RATES = {
    PRICING_MODEL: {"input_uncached": "6", "output": "24", "cache_read": "0.12"},
    "gpt-6.3-astra": {"input_uncached": "24", "output": "120", "cache_read": "1.2", "cache_write": "30"},
    "gpt-6.2-sol": {"input_uncached": "12", "output": "60", "cache_read": "0.6", "cache_write": "15"},
    CLAUDE_MODEL: {"input_uncached": "60", "output": "300", "cache_read": "3",
                   "cache_write": "75", "cache_write_1h": "120"},
}


def _safe_count(value):
    return type(value) is int and 0 <= value <= MAX_SAFE_TOKENS


def quote_tavern_credits(model, normalized_usage, rates=None):
    """Return a four-decimal quote, or None when actual usage is unpriceable.

    Confirmed input/output counts produce a quote. Unreported cache reads get
    no cache discount; a reported miss count can determine the cached portion.
    Optional miss/reasoning
    details are checked when present, but are never charged a second time.
    """
    if not isinstance(model, str) or model not in TAVERN_MODELS or not isinstance(normalized_usage, dict):
        return None
    if normalized_usage.get("status") != "confirmed":
        return None
    incoming = normalized_usage.get("input_tokens")
    outgoing = normalized_usage.get("output_tokens")
    total = normalized_usage.get("total_tokens")
    cached = normalized_usage.get("cache_read_tokens")
    missed = normalized_usage.get("cache_miss_tokens")
    if not all(_safe_count(value) for value in (incoming, outgoing, total)):
        return None
    if cached is None:
        if missed is not None and (not _safe_count(missed) or missed > incoming):
            return None
        cached = incoming - missed if missed is not None else 0
    if not _safe_count(cached):
        return None
    if incoming + outgoing > MAX_SAFE_TOKENS or total != incoming + outgoing or cached > incoming:
        return None
    uncached = incoming - cached
    reasoning = normalized_usage.get("reasoning_tokens")
    if missed is not None and (not _safe_count(missed) or missed != uncached):
        return None
    if reasoning is not None and (not _safe_count(reasoning) or reasoning > outgoing):
        return None
    rates = rates or _RATES[model]
    written = normalized_usage.get("cache_write_tokens")
    if written is None:
        written = 0
    if not _safe_count(written) or written > uncached or (written and "cache_write" not in rates):
        return None
    hourly = normalized_usage.get("cache_write_1h_tokens", 0)
    if not _safe_count(hourly) or hourly > written or (hourly and "cache_write_1h" not in rates):
        return None
    # Isolate precision/rounding from callers' Decimal contexts. All inputs and
    # rates are exact; round once only after summing all charge categories.
    with localcontext(Context(prec=50)):
        credits = (Decimal(uncached - written) * Decimal(rates["input_uncached"])
                   + Decimal(written - hourly) * Decimal(rates.get("cache_write", 0))
                   + Decimal(hourly) * Decimal(rates.get("cache_write_1h", 0))
                   + Decimal(outgoing) * Decimal(rates["output"])
                   + Decimal(cached) * Decimal(rates["cache_read"])) / Decimal(TOKEN_UNIT)
        rounded = credits.quantize(Decimal(PRECISION), rounding=ROUND_CEILING)
        try:
            credit_amount(rounded)
        except ValueError:
            return None
        return format(rounded, ".4f")


def tavern_bounds(body):
    """Estimate a hold, never actual usage: UTF-8 bytes plus framing allowance.

    Cached input is deliberately not assumed. A provider result above this
    reservation must enter review rather than silently debit extra credits.
    """
    incoming = 1024 + sum(len(message["content"].encode("utf-8"))
                          + len(message["role"].encode("utf-8")) + 64
                          for message in body["messages"])
    return incoming, body["max_tokens"]


def reserve_tavern_credits(body):
    incoming, outgoing = tavern_bounds(body)
    return quote_tavern_credits(body["model"], {
        "status": "confirmed", "input_tokens": incoming, "output_tokens": outgoing,
        "total_tokens": incoming + outgoing, "cache_read_tokens": 0,
    })


def get_tavern_pricing(billing_enabled=False, model=PRICING_MODEL):
    live = supplier_prices().get("tavern", {}).get(model, {})
    # The client accepts only decimal notation, including for very small cache rates.
    rates = {
        key: format(Decimal(str(live.get("input" if key == "input_uncached" else key, fallback))), "f")
        for key, fallback in _RATES[model].items()
    }
    examples = []
    for cached in (0, 8000):
        usage = {"status": "confirmed", "input_tokens": 10000, "output_tokens": 1000,
                 "total_tokens": 11000, "cache_read_tokens": cached}
        examples.append({"input_tokens": 10000, "output_tokens": 1000, "cache_read_tokens": cached,
                         "credits": quote_tavern_credits(model, usage, rates)})
    return {"version": PRICING_VERSION, "model": model, "precision": PRECISION,
            "rounding": "ceil_after_sum", "token_unit": TOKEN_UNIT, "billing_enabled": billing_enabled is True,
            "rates": dict(rates), "examples": examples}
