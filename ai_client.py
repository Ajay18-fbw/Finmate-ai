"""The one Groq client. Without GROQ_API_KEY the app still starts: market data,
calculators, accounts and goals work, and AI features say they are switched off."""
import logging
import os

from dotenv import load_dotenv
from groq import Groq

load_dotenv()
logger = logging.getLogger("finmate")

_key = os.getenv("GROQ_API_KEY", "").strip()
client = Groq(api_key=_key) if _key else None
if client is None:
    logger.warning("GROQ_API_KEY is not set: AI chat, reports and comparisons are switched off.")

AI_OFF_MESSAGE = "AI features are switched off: the server has no GROQ_API_KEY. Add it to the .env file and restart."


class AINotConfigured(Exception):
    """Raised when an AI feature is used without an API key."""


def require_client() -> Groq:
    if client is None:
        raise AINotConfigured(AI_OFF_MESSAGE)
    return client
