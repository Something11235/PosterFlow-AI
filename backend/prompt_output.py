"""Narrow output checks shared by chat prompt editing and canvas writing."""
import re

# A literal color, code fence, or mention of SVG is common in design prompts.
# Require repeated drawing operations, not just a keyword.
_DRAW = re.compile(
    r"""(?:\bpath\s*\(\s*['"\x60]\s*[Mm][-\d.\s]|\.\s*(?:lineTo|moveTo|bezierCurveTo|arc|fillRect)\s*\(|<path\s+[^>]{0,100}\bd\s*=)""",
    re.IGNORECASE,
)


def drawing_code(text):
    if len(text) < 160:
        return False
    for i, _ in enumerate(_DRAW.finditer(text), 1):
        if i >= 4:
            return True
    return False
