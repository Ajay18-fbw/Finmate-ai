"""Usage limits, so one person or script can't use up the AI quota or slow FinMate for everyone.

Who is counted: the signed-in user, otherwise the visitor's address. Behind some hosts'
proxies that address can be faked (X-Forwarded-For), so nothing costly relies on it: AI
endpoints need a login, password tries are counted per email, and ai_client caps the AI
calls of the whole site.

Counts are kept in memory. That is right for one server process, which is how render.yaml
runs it; they start again when the server restarts.
"""
import math
import threading
import time
from collections import deque

from fastapi import Depends, HTTPException, Request

from auth import bearer, decode_token, get_current_user

MINUTE, HOUR, DAY = 60, 60 * 60, 24 * 60 * 60

# (most allowed, in this many seconds). A page uses a few requests a minute, so real use
# stays far below these. "AI" counts AI calls: /news makes six for one request.
EVERY_REQUEST = [(300, MINUTE)]
AI            = [(30, MINUTE), (300, DAY)]
PASSWORD_TRY  = [(10, 15 * MINUTE)]
REGISTER      = [(30, HOUR)]          # per address: a whole class may share one Wi-Fi


class Limiter:
    """Sliding windows: allows a use while every rule still has room."""
    SWEEP_SECONDS = 60

    def __init__(self):
        self._uses = {}               # key -> (longest window, deque of (time, cost))
        self._lock = threading.Lock()
        self._swept = 0.0

    def use(self, key, rules, cost: int = 1):
        """Count a use. Returns None, or (seconds to wait, the rule's window) when over a
        limit; a refused use isn't counted, so waiting always helps."""
        now, longest = time.monotonic(), max(window for _, window in rules)
        with self._lock:
            self._sweep(now)
            _, uses = self._uses.setdefault(key, (longest, deque()))
            while uses and uses[0][0] <= now - longest:
                uses.popleft()
            refused = None
            for most, window in rules:
                recent = [(at, c) for at, c in uses if at > now - window]
                over = sum(c for _, c in recent) + cost - most
                for at, c in recent:
                    if over <= 0:
                        break
                    over -= c
                    if over <= 0:
                        wait = at + window - now
                        if refused is None or wait > refused[0]:
                            refused = (wait, window)
            if refused is None:
                uses.append((now, cost))
            return refused

    def forget(self, key):
        with self._lock:
            self._uses.pop(key, None)

    def reset(self):
        with self._lock:
            self._uses.clear()

    def _sweep(self, now):
        """Drop keys with nothing left in their window, so memory can't grow without end."""
        if now - self._swept < self.SWEEP_SECONDS:
            return
        self._swept = now
        for key in [k for k, (longest, uses) in self._uses.items() if not uses or uses[-1][0] <= now - longest]:
            del self._uses[key]


limiter = Limiter()


def wait_text(seconds: float) -> str:
    """45 -> "45 seconds", 600 -> "10 minutes", 7200 -> "2 hours" (always rounded up)."""
    for size, unit in ((HOUR, "hour"), (MINUTE, "minute"), (1, "second")):
        if seconds > size or size == 1:
            n = max(1, math.ceil(seconds / size))
            return f"{n} {unit}" + ("" if n == 1 else "s")


def limit(key, rules, message, cost: int = 1):
    """Count a use, or raise 429. `message` is text with {wait}, or a function of the window."""
    refused = limiter.use(key, rules, cost)
    if refused:
        seconds, window = refused
        text = message(window) if callable(message) else message
        raise HTTPException(status_code=429, detail=text.format(wait=wait_text(seconds)),
                            headers={"Retry-After": str(max(1, math.ceil(seconds)))})


# ─── Used by the endpoints ────────────────────────────────────────
def address(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def every_request(request: Request, credentials=Depends(bearer)):
    """On every endpoint. Signed-in people are counted one by one, even on shared Wi-Fi."""
    user = decode_token(credentials.credentials) if credentials else None
    limit(("request", f"user {user['sub']}" if user else f"address {address(request)}"), EVERY_REQUEST,
          "You're sending requests too quickly. Please wait {wait} and try again.")


def ai_use(calls: int = 1):
    """For endpoints that call the AI: needs a login, and counts `calls` AI calls."""
    def check(user: dict = Depends(get_current_user)):
        limit(("ai", user["user_id"]), AI, lambda window: (
            "You've used all of today's AI requests. Please try again in {wait}." if window == DAY
            else "That's a lot of AI requests at once. Please wait {wait} and try again."), cost=calls)
    return check


def password_try(who: str):
    """Before checking a password. Counted per email, so guessing from many addresses doesn't help."""
    limit(("password", who), PASSWORD_TRY, "Too many tries. Please wait {wait} and try again.")


def password_ok(who: str):
    limiter.forget(("password", who))


def new_account(request: Request):
    limit(("register", address(request)), REGISTER,
          "Too many new accounts from this network. Please wait {wait} and try again.")
