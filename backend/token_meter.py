"""Incremental, request-scoped credit guard. Price and settlement live in SQL.

Streaming counts size the next hold and protect limited balances when a
relay ignores max_tokens. Never use local estimates to populate an invoice.
"""
from decimal import Decimal, InvalidOperation, ROUND_CEILING

IMAGE_TOKEN_ESTIMATE = 1024

try:
    from backend.context_tokens import count_tokens
    from backend.supabase_service import SupabaseError, SupabaseGateway
except ModuleNotFoundError:
    from context_tokens import count_tokens
    from supabase_service import SupabaseError, SupabaseGateway


class BudgetUnavailable(RuntimeError):
    """No permission to keep generating when the ledger cannot be reached."""


class BudgetExhausted(Exception):
    def __init__(self, usage=None):
        super().__init__("Text credit budget exhausted")
        self.usage = usage


def _units(text):
    # Thirds of a token. Sum before rounding so chunk boundaries don't matter.
    return len(text.encode("utf-8")) if isinstance(text, str) else 0


def _prompt_tokens(body):
    units = _units(body.get("instructions")) + 9
    for message in body.get("messages", body.get("input", [])):
        units += 12
        content = message.get("content")
        if isinstance(content, list):
            for part in content:
                units += 3 * IMAGE_TOKEN_ESTIMATE if part.get("type") in ("image_url", "input_image") else _units(part.get("text"))
        else:
            units += _units(content)
    return (units + 2) // 3


def _number(value):
    n = Decimal(str(value))
    if not n.is_finite() or n < 0:
        raise ValueError("Invalid meter value")
    return n


class TokenMeter:
    def __init__(self, scope, user_id, request_id, grant):
        self.ids = dict(p_scope=scope, p_user_id=user_id, p_request_id=request_id)
        self.grant = grant
        self.held = self.available = Decimal(0)
        self.run_budget = None
        self.limited = False
        self.units = 0
        if grant is not None:
            try:
                self._update(grant)
                if "run_budget" in grant:
                    self.run_budget = _number(grant["run_budget"])
                    if not Decimal(".01") <= self.run_budget <= 100:
                        raise ValueError("Invalid run budget")
            except (KeyError, TypeError, ValueError, InvalidOperation) as error:
                raise BudgetUnavailable("Invalid initial budget") from error

    def _update(self, grant):
        held, available = _number(grant["held"]), _number(grant["available"])
        if held < self.held or available < held:
            raise ValueError("Invalid budget reply")
        self.held, self.available = held, available

    def _extend(self, target, source=None):
        args = {**self.ids, "p_target": str(target.quantize(Decimal(".0001"), rounding=ROUND_CEILING)),
                "p_source": source}
        try:
            self._update(SupabaseGateway().rpc("extend_text_budget", args))
        except (KeyError, TypeError, ValueError, InvalidOperation, SupabaseError) as error:
            # A lost response may already have committed. Never send a new
            # upstream request or infer a debit from local state.
            raise BudgetUnavailable("Text budget unavailable") from error

    def checkpoint(self, source):
        if self.grant is not None:
            self._extend(self.held, source)

    def start(self, model, body, *, input_tokens=None):
        if self.grant is None:
            return body
        try:
            rates = self.grant["rates"][model]
            input_rate = _number(rates["input"])
            self.output_rate = _number(rates["output"]) / 1000000
            if not input_rate or not self.output_rate:
                raise ValueError("Invalid rates")
        except (KeyError, TypeError, ValueError, InvalidOperation) as error:
            raise BudgetUnavailable("Missing rate snapshot") from error
        self.units = 0  # A fallback replaces the previous attempt.
        incoming = _prompt_tokens(body) if input_tokens is None else input_tokens
        self.input_cost = incoming * input_rate / 1000000
        key = next(k for k in ("max_completion_tokens", "max_tokens", "max_output_tokens") if k in body)
        maximum = body[key]
        self.request_bound = self.input_cost + maximum * self.output_rate
        self._cover(self.input_cost + self.output_rate)
        available = min(self.available, self.run_budget) if self.run_budget is not None else self.available
        affordable = int((available - self.input_cost) / self.output_rate)
        if affordable < 1:
            raise BudgetExhausted()
        self.limited = affordable < maximum
        # Some relays accept a small output cap but stream past it.
        self.enforce_output = self.limited and self.ids["p_scope"] in ("ai_chat", "ppt", "tavern")
        self.model, self.affordable = model, affordable
        self.hidden_units = self.visible_tokens = 0
        self.request_bound = self.input_cost + min(maximum, affordable) * self.output_rate
        return {**body, key: min(maximum, affordable)}

    def _cover(self, needed):
        if self.run_budget is not None and needed > self.run_budget:
            raise BudgetExhausted()
        if needed <= self.held:
            return
        # Absolute targets make retries idempotent. Don't lock another
        # request's balance or depend on a stale balance from begin().
        step = min(Decimal("0.25"), 2048 * self.output_rate)
        target = min(needed + step, self.request_bound)
        self._extend(min(target, self.run_budget) if self.run_budget is not None else target)
        if self.held < needed:
            raise BudgetExhausted()

    def observe_reasoning(self, text):
        if self.grant is None or not isinstance(text, str):
            return
        units = _units(text)
        if self.enforce_output:
            # Never retain hidden text or include it in a client checkpoint.
            self.hidden_units += units
            if self.visible_tokens + (self.hidden_units + 2) // 3 > self.affordable:
                raise BudgetExhausted()
        self._observe(units)

    def _observe(self, units):
        self.units += units
        estimate = self.input_cost + ((self.units + 2) // 3) * self.output_rate
        self._cover(min(estimate, self.request_bound))

    def watch(self, work):
        pending, size = [], 0
        try:
            while True:
                try:
                    delta = next(work)
                except StopIteration as done:
                    return done.value
                if self.grant is not None and isinstance(delta, str) and delta:
                    units = _units(delta)
                    if self.enforce_output:
                        pending.append(delta)
                        size += units
                        room = self.affordable - self.visible_tokens - (self.hidden_units + 2) // 3
                        # Recount the short tail near the cap to handle split words.
                        if size >= 4096 or size > room:
                            current = count_tokens(self.model, "".join(pending))
                            if current > room:
                                raise BudgetExhausted()
                            if size >= 4096:
                                self.visible_tokens += current
                                size = 0
                                pending.clear()
                    self._observe(units)
                yield delta
        finally:
            work.close()
