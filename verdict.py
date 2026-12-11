"""Read the machine-readable verdict line the AI report is asked to end with.

The old UI checked report.includes("BUY"), so any report that mentioned BUY
(even "don't BUY") showed a green BUY badge, and AVOID was never detected.
"""
import re

VERDICTS = ("BUY", "HOLD", "SELL", "AVOID", "BULLISH", "NEUTRAL", "BEARISH")
VERDICT_LINE_INSTRUCTION = (
    "On the very last line write exactly `FINAL_VERDICT: <WORD>` where <WORD> is one of {options}. "
    "Nothing after it."
)

# Whole line, tolerating markdown decoration: "**FINAL_VERDICT: SELL**", "▶ Final verdict - Hold"
_LINE_RE = re.compile(
    r"^[^\S\n]*[>*`#_▶\-]*[^\S\n]*FINAL[_ ]VERDICT[^\S\n]*[:=\-][^\S\n]*[`*_]*([A-Za-z]+)[^\n]*\n?",
    re.IGNORECASE | re.MULTILINE,
)


def extract_verdict(report: str):
    """Return (verdict or None, report text without the FINAL_VERDICT line).

    Uses the last FINAL_VERDICT line. If it is missing or not a known word,
    the verdict is None: the UI then shows no badge rather than a wrong one.
    """
    if not report:
        return None, report or ""
    matches = list(_LINE_RE.finditer(report))
    verdict = None
    if matches:
        word = matches[-1].group(1).upper()
        if word in VERDICTS:
            verdict = word
    return verdict, _LINE_RE.sub("", report).rstrip()
