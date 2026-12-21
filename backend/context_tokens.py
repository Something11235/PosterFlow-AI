"""Local model vocabulary counts. No cache downloads, metering or user text on disk."""
import base64
import gzip
import re
from functools import lru_cache
from pathlib import Path

VOCAB = Path(__file__).with_name("token_data")
DEEPSEEK = "deepseek-v4.1-flash"

# o200k_base, tiktoken 0.12.0, OpenAI (MIT). The bundled ranks keep cold starts offline.
_PATTERN = "|".join((
    r"[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?i:'s|'t|'re|'ve|'m|'ll|'d)?",
    r"[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:'s|'t|'re|'ve|'m|'ll|'d)?",
    r"\p{N}{1,3}", r" ?[^\s\p{L}\p{N}]+[\r\n/]*", r"\s*[\r\n]+", r"\s+(?!\S)", r"\s+",
))
_LONG_RUN = re.compile(r"(?<!\S)\S{4096,}|(?<!\s)\s{4096,}")


@lru_cache(maxsize=2)
def _counter(deepseek):
    if deepseek:
        from tokenizers import Tokenizer

        tokenizer = Tokenizer.from_buffer(gzip.decompress((VOCAB / "deepseek-v4.1.bin").read_bytes()))
        return lambda text: len(tokenizer.encode(text, add_special_tokens=False))

    import tiktoken

    raw = gzip.decompress((VOCAB / "o200k_base.bin").read_bytes())
    ranks = {base64.b64decode(token): int(rank) for token, rank in (line.split() for line in raw.splitlines())}
    tokenizer = tiktoken.Encoding("o200k_base", pat_str=_PATTERN, mergeable_ranks=ranks, special_tokens={})
    return lambda text: len(tokenizer.encode_ordinary(text))


def count_tokens(model, text):
    # Mirror the worker's pathological-run guard and reject unpaired surrogates.
    text.encode("utf-8")
    counter = _counter(model == DEEPSEEK)
    start = total = 0
    for match in _LONG_RUN.finditer(text):
        if start < match.start():
            total += counter(text[start:match.start()])
        for index in range(match.start(), match.end(), 2048):
            total += counter(text[index:min(match.end(), index + 2048)])
        start = match.end()
    return total + (counter(text[start:]) if start < len(text) else 0)
