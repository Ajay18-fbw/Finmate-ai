"""Chat conversations: each user has many, each with its own messages.

Tables (created at startup, on SQLite and on Postgres):
  conversations (id, user_id, title, created_at, updated_at)
  messages      (id, conversation_id, role, content, created_at)

Every function takes the signed-in user's id and only ever reads or changes that
user's rows: someone else's conversation behaves exactly like one that doesn't exist.
Times go out as ISO-8601 UTC strings, e.g. 2026-12-19T13:31:02.123456Z.
"""
import json
import logging
import re
from datetime import datetime, timezone

from auth import get_db, USE_POSTGRES
from ai_client import complete

logger = logging.getLogger("finmate")

TITLE_MAX = 80
DEFAULT_TITLE = "New chat"
MIGRATED_TITLE = "Earlier chat"
_TIME_FORMAT = "%Y-%m-%dT%H:%M:%S.%fZ"


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime(_TIME_FORMAT)


def _iso(value):
    """A stored time as an ISO string: Postgres returns datetimes, SQLite returns text."""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc).strftime(_TIME_FORMAT)
    text = str(value)
    if " " in text and "T" not in text:            # SQLite datetime('now'): "YYYY-MM-DD HH:MM:SS", UTC
        try:
            return datetime.strptime(text[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc).strftime(_TIME_FORMAT)
        except ValueError:
            return text
    return text


def _sql(query: str) -> str:
    return query.replace("?", "%s") if USE_POSTGRES else query


def _conversation(row) -> dict:
    return {"id": row["id"], "title": row["title"],
            "created_at": _iso(row["created_at"]), "updated_at": _iso(row["updated_at"])}


def _message(row) -> dict:
    return {"id": row["id"], "role": row["role"], "content": row["content"], "created_at": _iso(row["created_at"])}


# ─── Tables and the one-time move of old chats ────────────────────
def init_tables():
    conn = get_db()
    try:
        c = conn.cursor()
        if USE_POSTGRES:
            c.execute("""
                CREATE TABLE IF NOT EXISTS conversations (
                    id         SERIAL      PRIMARY KEY,
                    user_id    INTEGER     NOT NULL REFERENCES users(id),
                    title      TEXT        NOT NULL DEFAULT 'New chat',
                    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS messages (
                    id              SERIAL      PRIMARY KEY,
                    conversation_id INTEGER     NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                    role            TEXT        NOT NULL CHECK (role IN ('user', 'assistant')),
                    content         TEXT        NOT NULL,
                    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
            """)
        else:
            c.execute("""
                CREATE TABLE IF NOT EXISTS conversations (
                    id         INTEGER PRIMARY KEY AUTOINCREMENT,
                    user_id    INTEGER NOT NULL REFERENCES users(id),
                    title      TEXT    NOT NULL DEFAULT 'New chat',
                    created_at TEXT    NOT NULL,
                    updated_at TEXT    NOT NULL
                )
            """)
            c.execute("""
                CREATE TABLE IF NOT EXISTS messages (
                    id              INTEGER PRIMARY KEY AUTOINCREMENT,
                    conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                    role            TEXT    NOT NULL CHECK (role IN ('user', 'assistant')),
                    content         TEXT    NOT NULL,
                    created_at      TEXT    NOT NULL
                )
            """)
        c.execute("CREATE INDEX IF NOT EXISTS conversations_user_updated ON conversations (user_id, updated_at)")
        c.execute("CREATE INDEX IF NOT EXISTS messages_conversation ON messages (conversation_id, id)")
        conn.commit()
    finally:
        conn.close()
    migrate_profile_history()


def migrate_profile_history() -> int:
    """Move each user's old single chat (user_profiles.conversation, a JSON list) into a
    first conversation called "Earlier chat", then empty the old column. Both happen in one
    transaction per user, so a message is never lost or copied twice. Safe on every start:
    users already moved have '[]' there. Returns how many users had a chat moved."""
    conn = get_db()
    moved = 0
    try:
        c = conn.cursor()
        c.execute("SELECT user_id, conversation, updated_at FROM user_profiles "
                  "WHERE conversation IS NOT NULL AND conversation NOT IN ('', '[]')")
        for row in [dict(r) for r in c.fetchall()]:
            try:
                old = json.loads(row["conversation"])
            except ValueError:
                logger.warning("Old chat of user %s isn't valid JSON; left where it is", row["user_id"])
                continue
            history = [m for m in old if isinstance(m, dict) and m.get("role") in ("user", "assistant")
                       and isinstance(m.get("content"), str) and m["content"].strip()]
            try:
                if history:
                    when = _iso(row.get("updated_at")) or now_iso()
                    cid = _insert_conversation(c, row["user_id"], MIGRATED_TITLE, when)
                    for m in history:
                        _insert_message(c, cid, m["role"], m["content"], when)
                c.execute(_sql("UPDATE user_profiles SET conversation = '[]' WHERE user_id = ?"), (row["user_id"],))
                conn.commit()
                moved += bool(history)
            except Exception:
                conn.rollback()
                logger.exception("Moving the old chat of user %s failed; it stays put and is retried next start", row["user_id"])
    finally:
        conn.close()
    if moved:
        logger.info("Moved the old chat history of %d user(s) into conversations", moved)
    return moved


def _insert_conversation(c, user_id: int, title: str, when: str) -> int:
    if USE_POSTGRES:
        c.execute("INSERT INTO conversations (user_id, title, created_at, updated_at) VALUES (%s, %s, %s, %s) RETURNING id",
                  (user_id, title, when, when))
        return c.fetchone()["id"]
    c.execute("INSERT INTO conversations (user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?)",
              (user_id, title, when, when))
    return c.lastrowid


def _insert_message(c, conversation_id: int, role: str, content: str, when: str):
    c.execute(_sql("INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)"),
              (conversation_id, role, content, when))


# ─── Reading and changing a user's conversations ──────────────────
def _fetch_conversation(c, user_id: int, conversation_id: int):
    c.execute(_sql("SELECT id, title, created_at, updated_at FROM conversations WHERE id = ? AND user_id = ?"),
              (conversation_id, user_id))
    row = c.fetchone()
    return _conversation(dict(row)) if row else None


def list_conversations(user_id: int, limit: int = 200) -> list:
    """Newest activity first."""
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(_sql("SELECT id, title, created_at, updated_at FROM conversations WHERE user_id = ? "
                       "ORDER BY updated_at DESC, id DESC LIMIT ?"), (user_id, limit))
        return [_conversation(dict(r)) for r in c.fetchall()]
    finally:
        conn.close()


def get_conversation(user_id: int, conversation_id: int):
    conn = get_db()
    try:
        return _fetch_conversation(conn.cursor(), user_id, conversation_id)
    finally:
        conn.close()


def latest_conversation(user_id: int):
    found = list_conversations(user_id, limit=1)
    return found[0] if found else None


def create_conversation(user_id: int, title: str = DEFAULT_TITLE) -> dict:
    conn = get_db()
    try:
        c = conn.cursor()
        cid = _insert_conversation(c, user_id, title, now_iso())
        conn.commit()
        return _fetch_conversation(c, user_id, cid)
    finally:
        conn.close()


def rename_conversation(user_id: int, conversation_id: int, title: str):
    """The renamed conversation, or None if the user has no such conversation."""
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(_sql("UPDATE conversations SET title = ? WHERE id = ? AND user_id = ?"), (title, conversation_id, user_id))
        conn.commit()
        return _fetch_conversation(c, user_id, conversation_id) if c.rowcount else None
    finally:
        conn.close()


def delete_conversation(user_id: int, conversation_id: int) -> bool:
    """Delete a conversation and all its messages. False if the user has no such conversation."""
    conn = get_db()
    try:
        c = conn.cursor()
        if not _fetch_conversation(c, user_id, conversation_id):
            return False
        c.execute(_sql("DELETE FROM messages WHERE conversation_id = ?"), (conversation_id,))
        c.execute(_sql("DELETE FROM conversations WHERE id = ? AND user_id = ?"), (conversation_id, user_id))
        conn.commit()
        return True
    finally:
        conn.close()


def get_messages(user_id: int, conversation_id: int, last: int | None = None):
    """Messages oldest first (only the last `last` if given), or None if not the user's."""
    conn = get_db()
    try:
        c = conn.cursor()
        if not _fetch_conversation(c, user_id, conversation_id):
            return None
        if last:
            c.execute(_sql("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? "
                           "ORDER BY id DESC LIMIT ?"), (conversation_id, last))
            rows = list(reversed(c.fetchall()))
        else:
            c.execute(_sql("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY id"),
                      (conversation_id,))
            rows = c.fetchall()
        return [_message(dict(r)) for r in rows]
    finally:
        conn.close()


def add_exchange(user_id: int, conversation_id, question: str, reply: str, title: str, asked_at: str):
    """Save a question and its reply. With no conversation_id a new conversation is made,
    titled `title`. Returns (conversation, created), or (None, False) if the conversation
    isn't the user's (for example it was deleted while the reply was on its way)."""
    conn = get_db()
    try:
        c = conn.cursor()
        replied_at = now_iso()
        created = conversation_id is None
        if created:
            conversation_id = _insert_conversation(c, user_id, title or DEFAULT_TITLE, asked_at)
        c.execute(_sql("UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?"),
                  (replied_at, conversation_id, user_id))
        if not c.rowcount:
            conn.rollback()
            return None, False
        _insert_message(c, conversation_id, "user", question, asked_at)
        _insert_message(c, conversation_id, "assistant", reply, replied_at)
        conn.commit()
        return _fetch_conversation(c, user_id, conversation_id), created
    finally:
        conn.close()


# ─── Titles ───────────────────────────────────────────────────────
_TITLE_TRIM = re.compile(r"""^[\s"'“”‘’`*#_\-–—:]+|[\s"'“”‘’`*#_\-–—:.!?।,;]+$""")


def clean_title(text: str, limit: int = 60) -> str:
    """One short line: no quotes, markdown or trailing full stop; cut at a word if long."""
    line = next((ln for ln in (text or "").splitlines() if ln.strip()), "")
    line = _TITLE_TRIM.sub("", " ".join(line.split()))
    line = _TITLE_TRIM.sub("", re.sub(r"^(title|शीर्षक)\s*:\s*", "", line, flags=re.I))
    if len(line) > limit:
        cut = line[:limit].rsplit(" ", 1)[0] or line[:limit]
        line = cut.rstrip(" ,;:-") + "…"
    return line


def fallback_title(message: str) -> str:
    """The first few words of the message, when the AI can't make a title."""
    words = " ".join(message.split()).split(" ")
    title = clean_title(" ".join(words[:6]), limit=50)
    if title and len(words) > 6 and not title.endswith("…"):
        title += "…"
    return title or DEFAULT_TITLE


def ai_title(message: str) -> str:
    """A 2–6 word title for a new chat, from its first message. Never raises."""
    prompt = ("Write a title of 2 to 6 words for a chat that starts with the message below. "
              "Use the same language and script as the message. Reply with the title only: "
              "no quotes, no full stop, no emoji.\n\nMessage: " + message[:500])
    try:
        title = clean_title(complete([{"role": "user", "content": prompt}], max_tokens=300, temperature=0.3, timeout=8))
    except Exception:
        logger.warning("AI chat title failed; using the first words", exc_info=True)
        title = ""
    return title or fallback_title(message)
