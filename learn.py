"""Learn section: lessons kept as files in lessons/, and each user's progress.

Content (edit these, no code changes needed):
  lessons/tracks.json   the tracks in order, each listing its lesson ids in order
  lessons/<id>.md       one lesson: a header, the reading, "## Example", then "## Quiz"

A lesson file looks like this:

    ---
    title: What is RSI?
    summary: One line shown on the lesson card.
    minutes: 4
    ---
    The reading, in Markdown.

    ## Example
    A worked example in rupees.

    ## Quiz

    ### The question?
    - [ ] A wrong option
    - [x] The right option (exactly one per question)
    > The explanation shown after answering.

Each quiz has 3 to 5 questions with 2 to 5 options. A file that breaks these rules is
skipped and logged, so one typo never takes the section down; tests check every file.
Files are re-read when they change, so edits show without a restart.

Progress (lesson_progress table): one row per user and lesson, written when the quiz is
taken: the best score so far (as a percentage) and when it was last taken.
"""
import json
import logging
import os
import re
import threading
from pathlib import Path

from auth import get_db, USE_POSTGRES
from conversations import now_iso, _iso

logger = logging.getLogger("finmate")

LESSONS_DIR = Path(__file__).resolve().parent / "lessons"
LESSON_ID = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+){0,7}$")
MIN_QUESTIONS, MAX_QUESTIONS = 3, 5
MIN_OPTIONS, MAX_OPTIONS = 2, 5


class LessonError(ValueError):
    pass


# ─── Reading lesson files ─────────────────────────────────────────
_HEADER = re.compile(r"\A---\n(.*?)\n---\n(.*)\Z", re.S)
_SECTION = re.compile(r"^##[ \t]+(Example|Quiz)[ \t]*$", re.M)
_QUESTION = re.compile(r"^###[ \t]+(.+?)[ \t]*$", re.M)
_OPTION = re.compile(r"^[-*][ \t]+\[([ xX])\][ \t]+(.+)$")


def parse_lesson(text: str) -> dict:
    """One lesson file -> {title, summary, minutes, reading, example, quiz}. Raises LessonError."""
    m = _HEADER.match(text.replace("\r\n", "\n").lstrip("\ufeff"))
    if not m:
        raise LessonError("the file must start with a header between two '---' lines")
    meta = {}
    for line in m.group(1).splitlines():
        if not line.strip():
            continue
        key, colon, value = line.partition(":")
        if not colon:
            raise LessonError(f"header line has no colon: {line.strip()!r}")
        meta[key.strip().lower()] = value.strip()
    for key in ("title", "summary", "minutes"):
        if not meta.get(key):
            raise LessonError(f"header is missing '{key}'")
    if not meta["minutes"].isdigit() or not 1 <= int(meta["minutes"]) <= 30:
        raise LessonError("'minutes' must be a whole number from 1 to 30")

    parts = _SECTION.split(m.group(2))
    if len(parts) != 5 or parts[1] != "Example" or parts[3] != "Quiz":
        raise LessonError("needs one '## Example' heading, then one '## Quiz' heading")
    reading, example = parts[0].strip(), parts[2].strip()
    if not reading or not example:
        raise LessonError("the reading and the example can't be empty")
    return {"title": meta["title"], "summary": meta["summary"], "minutes": int(meta["minutes"]),
            "reading": reading, "example": example, "quiz": parse_quiz(parts[4])}


def parse_quiz(text: str) -> list:
    chunks = _QUESTION.split(text)
    if chunks[0].strip():
        raise LessonError("put each quiz question under its own '### ' heading")
    questions = []
    for n, (question, block) in enumerate(zip(chunks[1::2], chunks[2::2]), start=1):
        options, answer, explanation = [], None, []
        for line in block.splitlines():
            s = line.strip()
            if not s:
                continue
            opt = _OPTION.match(s)
            if opt:
                if opt.group(1).lower() == "x":
                    if answer is not None:
                        raise LessonError(f"question {n} has more than one [x] answer")
                    answer = len(options)
                options.append(opt.group(2).strip())
            elif s.startswith(">"):
                explanation.append(s[1:].strip())
            else:
                raise LessonError(f"question {n}: unexpected line {s!r}")
        if not MIN_OPTIONS <= len(options) <= MAX_OPTIONS:
            raise LessonError(f"question {n} needs {MIN_OPTIONS} to {MAX_OPTIONS} options")
        if answer is None:
            raise LessonError(f"question {n} has no answer marked [x]")
        if not explanation:
            raise LessonError(f"question {n} has no explanation (a line starting with '>')")
        questions.append({"question": question, "options": options, "answer": answer,
                          "explanation": " ".join(explanation)})
    if not MIN_QUESTIONS <= len(questions) <= MAX_QUESTIONS:
        raise LessonError(f"the quiz needs {MIN_QUESTIONS} to {MAX_QUESTIONS} questions, not {len(questions)}")
    return questions


def load_catalog(folder: Path) -> dict:
    """All tracks and lessons in `folder`, with any problems found (bad files are left out)."""
    problems = []
    try:
        tracks_in = json.loads((folder / "tracks.json").read_text(encoding="utf-8"))
        if not isinstance(tracks_in, list):
            raise ValueError("tracks.json must be a list")
    except (OSError, ValueError) as e:
        return {"tracks": [], "lessons": {}, "order": [], "problems": [f"tracks.json: {e}"]}

    tracks, lessons, order, seen = [], {}, [], set()
    for t in tracks_in:
        if not isinstance(t, dict) or not t.get("id") or not t.get("title") or not isinstance(t.get("lessons"), list):
            problems.append(f"tracks.json: a track needs id, title and a lessons list ({t!r:.60})")
            continue
        ids = []
        for lesson_id in t["lessons"]:
            if not isinstance(lesson_id, str) or not LESSON_ID.match(lesson_id):
                problems.append(f"tracks.json: {lesson_id!r} isn't a valid lesson id (lowercase words and dashes)")
                continue
            if lesson_id in seen:
                problems.append(f"tracks.json: {lesson_id} is listed twice")
                continue
            seen.add(lesson_id)
            try:
                lesson = parse_lesson((folder / f"{lesson_id}.md").read_text(encoding="utf-8"))
            except OSError:
                problems.append(f"{lesson_id}.md: file not found")
                continue
            except LessonError as e:
                problems.append(f"{lesson_id}.md: {e}")
                continue
            lessons[lesson_id] = {**lesson, "id": lesson_id, "track": t["id"]}
            ids.append(lesson_id)
            order.append(lesson_id)
        tracks.append({"id": t["id"], "title": t["title"], "summary": t.get("summary", ""), "lessons": ids})
    for problem in problems:
        logger.error("Lesson content problem: %s", problem)
    return {"tracks": tracks, "lessons": lessons, "order": order, "problems": problems}


_cache = {"signature": None, "catalog": None}
_lock = threading.Lock()


def _signature(folder: Path):
    try:
        return tuple(sorted((e.name, e.stat().st_mtime_ns, e.stat().st_size) for e in os.scandir(folder) if e.is_file()))
    except OSError:
        return None


def catalog() -> dict:
    """The lesson catalog, re-read only when a file in lessons/ changed."""
    sig = _signature(LESSONS_DIR)
    with _lock:
        if _cache["catalog"] is None or sig != _cache["signature"]:
            _cache["catalog"], _cache["signature"] = load_catalog(LESSONS_DIR), sig
        return _cache["catalog"]


def get_lesson(lesson_id: str):
    return catalog()["lessons"].get(lesson_id) if lesson_id and LESSON_ID.match(lesson_id) else None


# ─── What the API shows (never the answers) ───────────────────────
def _card(lesson: dict) -> dict:
    return {"id": lesson["id"], "title": lesson["title"], "summary": lesson["summary"], "minutes": lesson["minutes"]}


def tracks_view() -> list:
    cat = catalog()
    return [{**{k: t[k] for k in ("id", "title", "summary")}, "lessons": [_card(cat["lessons"][i]) for i in t["lessons"]]}
            for t in cat["tracks"] if t["lessons"]]


def lesson_view(lesson: dict) -> dict:
    cat = catalog()
    track = next(t for t in cat["tracks"] if t["id"] == lesson["track"])
    pos = track["lessons"].index(lesson["id"])
    i = cat["order"].index(lesson["id"])
    neighbour = lambda j: _card(cat["lessons"][cat["order"][j]]) if 0 <= j < len(cat["order"]) else None
    return {**_card(lesson), "reading": lesson["reading"], "example": lesson["example"],
            "track": {"id": track["id"], "title": track["title"]}, "position": pos + 1, "count": len(track["lessons"]),
            "quiz": [{"question": q["question"], "options": q["options"]} for q in lesson["quiz"]],
            "prev": neighbour(i - 1), "next": neighbour(i + 1)}


def score_quiz(lesson: dict, answers: list) -> dict:
    """answers: the chosen option index for each question, in order (already checked)."""
    results = [{"correct": a == q["answer"], "answer": q["answer"], "explanation": q["explanation"]}
               for q, a in zip(lesson["quiz"], answers)]
    correct = sum(r["correct"] for r in results)
    return {"score": correct, "total": len(results), "percent": round(100 * correct / len(results)), "results": results}


def lesson_context(lesson: dict, limit: int = 3000) -> str:
    """The lesson as context for the AI chat."""
    text = f"Lesson: {lesson['title']}\n{lesson['reading']}\n\nExample:\n{lesson['example']}"
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


# ─── Progress ─────────────────────────────────────────────────────
def init_tables():
    conn = get_db()
    try:
        c = conn.cursor()
        when_type = "TIMESTAMPTZ" if USE_POSTGRES else "TEXT"
        c.execute(f"""
            CREATE TABLE IF NOT EXISTS lesson_progress (
                user_id      INTEGER NOT NULL REFERENCES users(id),
                lesson_id    TEXT    NOT NULL,
                completed_at {when_type} NOT NULL,
                quiz_score   INTEGER NOT NULL CHECK (quiz_score BETWEEN 0 AND 100),
                PRIMARY KEY (user_id, lesson_id)
            )
        """)
        conn.commit()
    finally:
        conn.close()


def record_quiz(user_id: int, lesson_id: str, percent: int) -> dict:
    """Mark the lesson done for this user, keeping their best score. Returns the saved row."""
    conn = get_db()
    try:
        c = conn.cursor()
        if USE_POSTGRES:
            c.execute("""
                INSERT INTO lesson_progress (user_id, lesson_id, completed_at, quiz_score) VALUES (%s, %s, %s, %s)
                ON CONFLICT (user_id, lesson_id) DO UPDATE SET
                    completed_at = EXCLUDED.completed_at,
                    quiz_score   = GREATEST(lesson_progress.quiz_score, EXCLUDED.quiz_score)
            """, (user_id, lesson_id, now_iso(), percent))
        else:
            c.execute("""
                INSERT INTO lesson_progress (user_id, lesson_id, completed_at, quiz_score) VALUES (?, ?, ?, ?)
                ON CONFLICT (user_id, lesson_id) DO UPDATE SET
                    completed_at = excluded.completed_at,
                    quiz_score   = MAX(lesson_progress.quiz_score, excluded.quiz_score)
            """, (user_id, lesson_id, now_iso(), percent))
        conn.commit()
    finally:
        conn.close()
    return get_progress(user_id).get(lesson_id)


def get_progress(user_id: int) -> dict:
    """{lesson_id: {lesson_id, completed_at, quiz_score}} for lessons that still exist."""
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(("SELECT lesson_id, completed_at, quiz_score FROM lesson_progress WHERE user_id = %s" if USE_POSTGRES
                   else "SELECT lesson_id, completed_at, quiz_score FROM lesson_progress WHERE user_id = ?"), (user_id,))
        rows = [dict(r) for r in c.fetchall()]
    finally:
        conn.close()
    lessons = catalog()["lessons"]
    return {r["lesson_id"]: {"lesson_id": r["lesson_id"], "completed_at": _iso(r["completed_at"]), "quiz_score": r["quiz_score"]}
            for r in rows if r["lesson_id"] in lessons}


def next_lesson(progress: dict):
    """Where to continue: the first lesson not done after the one finished most recently,
    else the first not done anywhere. None once every lesson is done."""
    cat = catalog()
    order = cat["order"]
    todo = [i for i in order if i not in progress]
    if not todo:
        return None
    start = 0
    if progress:
        latest = max(progress.values(), key=lambda p: p["completed_at"] or "")["lesson_id"]
        start = order.index(latest) + 1
    pick = next((i for i in order[start:] if i not in progress), todo[0])
    lesson = cat["lessons"][pick]
    track = next(t for t in cat["tracks"] if t["id"] == lesson["track"])
    return {**_card(lesson), "track": {"id": track["id"], "title": track["title"]}}
