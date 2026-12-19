"""The one Groq client. Without GROQ_API_KEY the app still starts: market data,
calculators, accounts and goals work, and AI features say they are switched off."""
import logging
import os
import re

from dotenv import load_dotenv
from groq import Groq

load_dotenv()
logger = logging.getLogger("finmate")

_key = os.getenv("GROQ_API_KEY", "").strip()
client = Groq(api_key=_key) if _key else None
if client is None:
    logger.warning("GROQ_API_KEY is not set: AI chat, reports and comparisons are switched off.")

# Groq retires models now and then (llama-3.3-70b-versatile went in 2026): set GROQ_MODEL
# to switch without a code change. See https://console.groq.com/docs/models
MODEL = os.getenv("GROQ_MODEL", "").strip() or "openai/gpt-oss-120b"

AI_OFF_MESSAGE = "AI features are switched off: the server has no GROQ_API_KEY. Add it to the .env file and restart."
AI_ERROR_MESSAGE = "The AI service is not responding right now. Please try again in a minute."

# The app shows AI text as plain text (no markdown renderer), so ask for plain text...
FORMAT_RULE = ("Formatting: plain text only. Do not use markdown: no tables, no # headings, "
               "no **bold**, no LaTeX or formulas. Use short lines, • bullets and emoji labels.")


class AINotConfigured(Exception):
    """Raised when an AI feature is used without an API key."""


def require_client() -> Groq:
    if client is None:
        raise AINotConfigured(AI_OFF_MESSAGE)
    return client


def complete(messages: list, max_tokens: int, temperature: float, timeout: float | None = None) -> str:
    """One chat completion with the configured model; returns the reply text.
    timeout: seconds per request attempt, for callers that must not wait long."""
    messages = [{"role": "system", "content": FORMAT_RULE}, *messages]
    extra = {}
    if MODEL.startswith("openai/gpt-oss"):
        # A reasoning model: its thinking counts against max_tokens. Low effort keeps
        # replies fast and leaves the budget for the answer.
        extra["reasoning_effort"] = "low"
    if timeout:
        extra["timeout"] = timeout
    response = require_client().chat.completions.create(
        model=MODEL, messages=messages, max_tokens=max_tokens, temperature=temperature, **extra
    )
    return to_plain_text(response.choices[0].message.content or "")


# ── Reply language ──────────────────────────────────────────────────────────
# English by default; Hindi when the user writes Hindi, in the script they used.
ENGLISH = "English"
HINDI = "Hindi, written in Devanagari script"
HINGLISH = "Hinglish: Hindi written in English (Roman) letters, the way the user wrote it"

_DEVANAGARI = re.compile(r"[\u0900-\u097F]")
# Common Hindi words as typed in Roman letters. Words that are also English
# ("me", "to", "is", "hi") are left out so English questions stay English.
_HINDI_WORDS = set("""
    hai hain ho hoga hogi tha thi kya kyu kyun kyon kaise kaisa kaisi kab kahan kaha kidhar kitna kitne kitni kaun
    mein mai main mera meri mere mujhe mujhko hum humko hamara aap aapka aapki aapke apna apni tum tumhara
    ka ki ke ko se par aur ya bhi nahi nahin na mat sirf bahut zyada jyada kam thoda accha acha achha theek thik
    karu karun karoon karna karni karne karo kar kiya kijiye karein chahiye chahta chahti sakta sakti sakte
    lena lelo lun loon le lu dena de du dun batao bataiye bataye samjhao rakhu rakhun rakhna lagana lagau
    khareedu khareedun kharidu kharidun kharidna becho bechna bechu bechun paisa paise rupaye bachat bachaye
    abhi kal aaj saal mahina mahine wala wali wale liye lie yaar bhai ji haan ha nhi kese kuch koi sab
""".split())


def reply_language(message: str) -> str:
    """Which language to answer this message in."""
    if _DEVANAGARI.search(message):
        return HINDI
    words = re.findall(r"[a-z]+", message.lower())
    hits = sum(w in _HINDI_WORDS for w in words)
    if words and (hits >= 2 or hits / len(words) >= 0.3):
        return HINGLISH
    return ENGLISH


_TABLE_RULE = re.compile(r"\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?")


def to_plain_text(text: str) -> str:
    """...and clean up the markdown a model writes anyway."""
    lines = []
    for line in text.replace("\r\n", "\n").split("\n"):
        s = line.rstrip()
        bare = s.strip()
        if bare in ("---", "***", "___") or (bare and _TABLE_RULE.fullmatch(bare)):
            continue                                         # horizontal rule / table divider
        if bare.startswith("|") and bare.endswith("|") and bare.count("|") >= 3:
            s = " · ".join(c.strip() for c in bare.strip("|").split("|") if c.strip())
        s = re.sub(r"^(\s*)#{1,6}\s+", r"\1", s)              # headings
        s = re.sub(r"^(\s*)[-*]\s+", r"\1• ", s)               # list markers
        lines.append(s)
    text = "\n".join(lines)
    text = re.sub(r"\*\*(.+?)\*\*", r"\1", text)
    text = re.sub(r"(?<!\w)__(.+?)__(?!\w)", r"\1", text)
    text = re.sub(r"\\[\[\]()]", "", text)                    # \[ \] \( \) maths fences
    return re.sub(r"\n{3,}", "\n\n", text).strip()
