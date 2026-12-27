from dotenv import load_dotenv
load_dotenv()  # before importing modules that read the environment

from fastapi import FastAPI, HTTPException, Depends, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, StringConstraints
from typing import Annotated, Any, Literal, Optional
from datetime import date, timedelta
import uuid
from stock_data import get_stock_data
from ai_report import generate_report
from tax_calculator import calculate_tax
from sip_calculator import calculate_sip, calculate_goal_sip, get_sip_suggestions
from market_utils import get_market_status
import market_summary
import conversations
import learn
import events_calendar
import paper_trading
from conversations import ai_title, fallback_title, now_iso
from symbols import resolve_known, pick_search_result, search_local
from verdict import extract_verdict
from auth import (
    init_db, get_db, hash_password, verify_password,
    create_token, get_current_user, get_optional_user,
    load_user_profile, save_user_profile, normalize_goal
)
from groq import APIError
from ai_client import client, complete, reply_language, AIUnavailable, AI_OFF_MESSAGE, AI_ERROR_MESSAGE
from rate_limit import ai_use, every_request, new_account, password_ok, password_try
import yfinance as yf
import logging, math, re
from concurrent.futures import ThreadPoolExecutor

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("finmate")



def server_error(message: str) -> HTTPException:
    """Log the real exception, send the client a generic message (no internals)."""
    logger.exception(message)
    return HTTPException(status_code=500, detail=message)

app = FastAPI(title="FinMate AI", version="3.0", dependencies=[Depends(every_request)])

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.on_event("startup")
def startup():
    init_db()
    conversations.init_tables()      # also moves each user's old single chat into a conversation
    learn.init_tables()
    paper_trading.init_tables()      # new tables only
    market_summary.warm_up()

def clean_data(obj):
    if isinstance(obj, dict):
        return {k: clean_data(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [clean_data(v) for v in obj]
    elif isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        return None
    return obj

def resolve_symbol(query: str):
    """Return (symbol, name, how). Known names first, then Yahoo search, then the raw text."""
    known = resolve_known(query)
    if known:
        return known
    try:
        found = pick_search_result(yf.Search(query, max_results=8, timeout=8).quotes)
        if found:
            return found[0], found[1], "search"
    except Exception:
        logger.warning("Symbol search failed for %r", query, exc_info=True)
    upper = query.strip().upper()
    return upper, upper, "raw"

# ─── Models ───────────────────────────────────────────────────────
class RegisterRequest(BaseModel):
    name    : str
    email   : str
    password: str

class LoginRequest(BaseModel):
    email   : str
    password: str

class ChatRequest(BaseModel):
    # Salary, expenses and risk profile come from the saved profile only, so the
    # Profile page is the one place they are set (extra fields are ignored).
    message        : str = Field(min_length=1, max_length=2000)
    extra_context  : str = Field("", max_length=4000)
    conversation_id: Optional[int] = Field(None, ge=1)   # missing: start a new conversation
    lesson_id      : Optional[str] = Field(None, max_length=64)   # chat opened from a lesson

ChatTitle = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=conversations.TITLE_MAX)]

class NewConversation(BaseModel):
    title: ChatTitle = conversations.DEFAULT_TITLE

class RenameConversation(BaseModel):
    title: ChatTitle

RiskProfile  = Literal["conservative", "moderate", "aggressive"]
TradingStyle = Literal["intraday", "swing", "positional", "longterm"]

class ProfileUpdate(BaseModel):
    # Every field is optional: only the ones sent are changed.
    salary        : Optional[int]          = Field(None, ge=0, le=100_000_000)
    expenses      : Optional[int]          = Field(None, ge=0, le=100_000_000)
    risk_profile  : Optional[RiskProfile]  = None
    trading_style : Optional[TradingStyle] = None

class GoalIn(BaseModel):
    name         : str           = Field(min_length=1, max_length=80)
    target_amount: float         = Field(ge=0, le=1e11)
    saved_amount : float         = Field(0, ge=0, le=1e11)
    target_year  : Optional[int] = Field(None, ge=2000, le=2100)

class WatchItem(BaseModel):
    symbol: str = Field(min_length=1, max_length=30)
    name  : str = Field("", max_length=120)

class WatchlistIn(BaseModel):
    watchlist: list[WatchItem] = Field(default_factory=list, max_length=50)

class ChangePasswordRequest(BaseModel):
    old_password: str = ""
    new_password: str = ""

class TaxRequest(BaseModel):
    annual_salary  : float = Field(0, ge=0)
    investments_80c: float = Field(0, ge=0)
    insurance_80d  : float = Field(0, ge=0)
    hra            : float = Field(0, ge=0)
    financial_year : str | None = None

class SipRequest(BaseModel):
    mode              : str   = "calculate"
    monthly_investment: float = Field(0, ge=0)
    target_amount     : float = Field(0, ge=0)
    annual_return     : float = Field(12, ge=0, le=100)
    years             : int   = Field(10, ge=0, le=100)

# ─── AUTH ─────────────────────────────────────────────────────────
@app.post("/auth/register")
def register(req: RegisterRequest, request: Request):
    if len(req.password) < 6:
        raise HTTPException(status_code=400, detail="Password must be at least 6 characters")
    if len(req.name.strip()) < 2:
        raise HTTPException(status_code=400, detail="Name must be at least 2 characters")
    new_account(request)
    conn = get_db()
    try:
        from auth import fetchone, USE_POSTGRES
        email    = req.email.lower().strip()
        existing = fetchone(conn, "SELECT id FROM users WHERE email = ?", (email,))
        if existing:
            raise HTTPException(status_code=400, detail="Email already registered")
        hashed = hash_password(req.password)
        if USE_POSTGRES:
            c = conn.cursor()
            c.execute(
                "INSERT INTO users (name, email, password_hash) VALUES (%s, %s, %s) RETURNING id",
                (req.name.strip(), email, hashed)
            )
            user_id = dict(c.fetchone())["id"]
        else:
            c = conn.cursor()
            c.execute(
                "INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)",
                (req.name.strip(), email, hashed)
            )
            user_id = c.lastrowid
        conn.commit()
        save_user_profile(user_id, {
            "salary": 0, "expenses": 0, "goals": [],
            "risk_profile": "moderate", "trading_style": "swing", "watchlist": []
        })
        token = create_token(user_id, email, req.name.strip())
        return {"success": True, "token": token,
                "user": {"id": user_id, "name": req.name.strip(), "email": email}}
    except HTTPException:
        raise
    except Exception as e:
        if "unique" in str(e).lower() or "duplicate" in str(e).lower():
            raise HTTPException(status_code=400, detail="Email already registered")
        raise server_error("Registration failed. Please try again.")
    finally:
        conn.close()

@app.post("/auth/login")
def login(req: LoginRequest):
    email = req.email.lower().strip()
    password_try(email)
    conn = get_db()
    try:
        from auth import fetchone, USE_POSTGRES
        user  = fetchone(conn, "SELECT * FROM users WHERE email = ?", (email,))
        if not user or not verify_password(req.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Invalid email or password")
        password_ok(email)
        c = conn.cursor()
        if USE_POSTGRES:
            c.execute("UPDATE users SET last_login = NOW() WHERE id = %s", (user["id"],))
        else:
            c.execute("UPDATE users SET last_login = datetime('now') WHERE id = ?", (user["id"],))
        conn.commit()
        token = create_token(user["id"], user["email"], user["name"])
        return {"success": True, "token": token,
                "user": {"id": user["id"], "name": user["name"], "email": user["email"]}}
    except HTTPException:
        raise
    except Exception:
        raise server_error("Login failed. Please try again.")
    finally:
        conn.close()

@app.get("/auth/me")
def get_me(current_user: dict = Depends(get_current_user)):
    profile = load_user_profile(current_user["user_id"])
    # "conversation" is for clients from before multiple chats: the latest chat, as they knew it.
    return {"success": True, "user": current_user,
            "profile": {**profile, "goals": goal_views(profile), "conversation": latest_history(current_user["user_id"])}}

@app.post("/auth/update-profile")
def update_profile(req: ProfileUpdate, current_user: dict = Depends(get_current_user)):
    profile = load_user_profile(current_user["user_id"])
    profile.update(req.model_dump(exclude_none=True))
    save_user_profile(current_user["user_id"], profile)
    return {"success": True, "profile": {**profile, "goals": goal_views(profile)}}

@app.post("/auth/change-password")
def change_password(req: ChangePasswordRequest, current_user: dict = Depends(get_current_user)):
    old_pw = req.old_password
    new_pw = req.new_password
    if len(new_pw) < 6:
        raise HTTPException(status_code=400, detail="New password must be at least 6 characters")
    password_try(current_user["email"])
    conn = get_db()
    try:
        from auth import fetchone, USE_POSTGRES
        user = fetchone(conn, "SELECT * FROM users WHERE id = ?", (current_user["user_id"],))
        # 400, not 401: the session is valid, only the typed password is wrong.
        # (A 401 here made the frontend log the user out.)
        if not user or not verify_password(old_pw, user["password_hash"]):
            raise HTTPException(status_code=400, detail="Current password is incorrect")
        password_ok(current_user["email"])
        new_hash = hash_password(new_pw)
        c = conn.cursor()
        if USE_POSTGRES:
            c.execute("UPDATE users SET password_hash = %s WHERE id = %s",
                      (new_hash, current_user["user_id"]))
        else:
            c.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                      (new_hash, current_user["user_id"]))
        conn.commit()
        return {"success": True, "message": "Password changed successfully"}
    except HTTPException:
        raise
    except Exception:
        raise server_error("Could not change password. Please try again.")
    finally:
        conn.close()

# ─── CORE ─────────────────────────────────────────────────────────
@app.get("/")
def home():
    return {"message": "FinMate AI v3.0 🚀"}

# ":path" lets queries such as "USD/INR" reach the handler instead of 404-ing.
@app.get("/search/{query:path}")
def search_stocks(query: str):
    results = search_local(query)
    seen    = {r["symbol"] for r in results}
    if len(results) < 3:
        try:
            search = yf.Search(query, max_results=8)
            for item in search.quotes:
                sym  = item.get("symbol", "")
                name = item.get("shortname") or item.get("longname") or sym
                if sym and sym not in seen:
                    results.append({"symbol": sym, "name": name,
                                    "exchange": item.get("exchange", "US"),
                                    "type": item.get("quoteType")})
                    seen.add(sym)
        except Exception:
            logger.warning("yfinance search failed for %r", query, exc_info=True)
    return {"query": query, "results": results[:8]}

@app.get("/analyze/{query:path}", dependencies=[Depends(ai_use())])
def analyze_stock(query: str, trading_style: str = "swing"):
    try:
        symbol, company, how = resolve_symbol(query)
        logger.info("Analyzing %s (%s) via %s — style %s", company, symbol, how, trading_style)
        data = get_stock_data(symbol)
        if not data:
            raise HTTPException(status_code=404, detail="Stock not found")
        data            = clean_data(data)
        try:
            verdict, report = extract_verdict(generate_report(data, trading_style=trading_style))
        except AIUnavailable as e:
            verdict, report = None, str(e)
        mkt_status      = get_market_status(data.get("asset_type", "stock"), symbol)
        data["market_status"] = mkt_status
        return {
            "success"      : True,
            "symbol"       : symbol,
            "searched"     : query,
            # how the text was matched: alias / ticker / prefix / search / raw
            "resolved"     : {"symbol": symbol, "name": company, "how": how},
            "data"         : data,
            "report"       : report,
            "verdict"      : verdict,   # BUY/HOLD/SELL/AVOID, BULLISH/NEUTRAL/BEARISH, or null
            "trading_style": trading_style,
            "market_status": mkt_status,
        }
    except HTTPException:
        raise
    except Exception:
        raise server_error("Analysis failed. Please try again in a minute.")

_GREETING = re.compile(r"^\s*(namaste|namaskar|hello|hi|hey|नमस्ते|नमस्कार)(?=[\s!,.।🙏]|$)[^\n]{0,40}\n+", re.IGNORECASE)


def drop_greeting(reply: str) -> str:
    """Remove a greeting line from the top of a reply in an ongoing chat."""
    trimmed = _GREETING.sub("", reply, count=1).lstrip()
    return trimmed or reply


def tax_facts(monthly_salary: int) -> str:
    """Correct tax figures for the chat prompt, so the AI doesn't use outdated slabs."""
    if not monthly_salary:
        return ""
    annual = monthly_salary * 12
    plain  = calculate_tax(annual)
    saving = calculate_tax(annual, investments_80c=150000, insurance_80d=25000)
    if saving["old_regime_tax"] == saving["new_regime_tax"]:
        verdict = "a tie after full 80C + 80D, so the New regime wins on simplicity (no proofs needed)"
    else:
        verdict = f"{saving['better_regime']}, even after full 80C + 80D"
    return (f"\nTAX FACTS ({plain['financial_year_label']}; income ≈ ₹{annual:,}/year = salary × 12). "
            "These are correct: state them as plain facts, don't mention where they came from.\n"
            f"• New regime tax: ₹{plain['new_regime_tax']:,} (₹75,000 standard deduction and the 87A rebate included)\n"
            f"• Old regime tax: ₹{plain['old_regime_tax']:,} with no deductions; "
            f"₹{saving['old_regime_tax']:,} with full 80C (₹1,50,000) + 80D (₹25,000)\n"
            f"• Better choice: {verdict}. "
            "80C/80D investments only reduce tax under the old regime.\n")


@app.post("/chat", dependencies=[Depends(ai_use())])
def chat(req: ChatRequest, current_user: dict = Depends(get_current_user)):
    uid = current_user["user_id"]
    try:
        asked_at = now_iso()
        lesson = None
        if req.lesson_id:
            lesson = learn.get_lesson(req.lesson_id)
            if not lesson:
                raise HTTPException(status_code=404, detail=LESSON_NOT_FOUND)
        if req.conversation_id is not None:
            history = conversations.get_messages(uid, req.conversation_id, last=12)
            if history is None:
                raise HTTPException(status_code=404, detail=CHAT_NOT_FOUND)
            history = [{"role": m["role"], "content": m["content"]} for m in history]
            title_job = None
        else:
            history = []
            title_job = _title_pool.submit(ai_title, req.message)   # runs while the reply is written
        profile      = load_user_profile(uid)
        risk_profile = profile.get("risk_profile") or "moderate"
        risk_emoji   = {"conservative": "🛡️", "moderate": "⚖️", "aggressive": "🚀"}.get(risk_profile, "⚖️")
        goals_text   = "; ".join(describe_goal(g) for g in goal_views(profile)) or "Not set"
        salary_text  = f"₹{profile['salary']:,}/month" if profile["salary"] else "Not shared yet — ask for it if the answer depends on it"
        stock_block = ""
        if req.extra_context and req.extra_context.strip():
            stock_block = f"\n════════════════════\nLIVE STOCK DATA:\n{req.extra_context.strip()}\n════════════════════"
        today        = date.today()
        language     = reply_language(req.message)
        tax_block    = tax_facts(profile["salary"])
        lesson_block = ""
        if lesson:
            lesson_block = ("\n════════════════════\nLESSON THE USER IS STUDYING (they opened this chat from it in FinMate's "
                            "Learn section; explain it simply, build on its example, and keep answers educational):\n"
                            f"{learn.lesson_context(lesson)}\n════════════════════")
        system_prompt = f"""You are FinMate AI — a dual-expert financial advisor. Today is {today:%d %B %Y} (Indian financial year {today.year if today.month >= 4 else today.year - 1}-{str((today.year + 1 if today.month >= 4 else today.year) % 100).zfill(2)}); count time to goals from today.
🏦 CA EXPERTISE: Tax planning (80C/80D/HRA/NPS), ITR, old vs new regime, salary structuring
📈 BROKER EXPERTISE: Stock entry/exit/stop-loss/target, portfolio allocation, MF selection, SIP strategy

USER:
• Name        : {current_user['name']}
• Salary      : {salary_text}
• Expenses    : ₹{profile['expenses']:,}/month
• Savings     : ₹{max(0, profile['salary'] - profile['expenses']):,}/month
• Goals       : {goals_text}
• Risk Profile: {risk_emoji} {risk_profile.upper()}
• Trading style: {profile.get('trading_style') or 'swing'}
{tax_block}{stock_block}{lesson_block}

RULES:
1. Specific ₹ amounts + % always
2. Stocks: entry price, stop loss, target (1M/3M/6M), position size %
3. Tax: exact savings + IT section. Use the TAX FACTS above exactly; never use slab rates from memory
4. MF: real fund names + expected CAGR
5. Risk: Conservative=FD/PPF | Moderate=60:40 | Aggressive=stocks/small-cap
6. Conversational, trusted CA friend tone
7. End with "📌 Next Step:" always
8. >₹5L: add a line starting "⚠️" telling them to confirm with a SEBI-registered advisor
9. Use EXACT stock data if provided above
10. Max 300 words

LANGUAGE: Reply in {language}. Always match the language of the user's latest message, even if
earlier messages were in another language. When unsure, use English. Keep ₹ amounts, fund names,
tickers and tax section numbers (80C, 80D) as they are.
"""
        msgs = [{"role": "system", "content": system_prompt}]
        msgs.extend(history)
        msgs.append({"role": "user", "content": req.message})
        # Last word before the reply: models follow this over the style of earlier messages.
        greeting = "You may greet the user briefly." if not history else \
                   "Do not greet or say Namaste/Hello: this is an ongoing chat, answer directly."
        msgs.append({"role": "system", "content": f"Reply in {language}. {greeting}"})
        reply = complete(msgs, max_tokens=1000, temperature=0.65)
        if history:
            reply = drop_greeting(reply)        # models copy the greeting of earlier replies
        if not reply:
            raise HTTPException(status_code=503, detail=AI_ERROR_MESSAGE)
        title = None
        if title_job:
            try:
                title = title_job.result(timeout=TITLE_WAIT_SECONDS)
            except Exception:
                title = fallback_title(req.message)
        conv, created = conversations.add_exchange(uid, req.conversation_id, req.message, reply, title, asked_at)
        if conv is None:                        # deleted while the reply was on its way
            raise HTTPException(status_code=404, detail=CHAT_NOT_FOUND)
        return {"success": True, "reply": reply, "conversation_id": conv["id"], "title": conv["title"],
                "created": created, "updated_at": conv["updated_at"]}
    except AIUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))
    except APIError:
        logger.exception("Groq call failed in /chat")
        raise HTTPException(status_code=503, detail=AI_ERROR_MESSAGE)
    except HTTPException:
        raise
    except Exception:
        raise server_error("Chat is unavailable right now. Please try again.")

# For clients from before multiple chats: these act on the most recent conversation.
def latest_history(user_id: int) -> list:
    """The latest conversation's last 30 messages as [{role, content}], oldest first."""
    latest = conversations.latest_conversation(user_id)
    if not latest:
        return []
    return [{"role": m["role"], "content": m["content"]}
            for m in conversations.get_messages(user_id, latest["id"], last=30) or []]

@app.get("/chat/history")
def chat_history(current_user: dict = Depends(get_current_user)):
    """The latest conversation (last 30 messages), oldest first."""
    return {"success": True, "messages": latest_history(current_user["user_id"])}

@app.delete("/chat/history")
def clear_chat_history(current_user: dict = Depends(get_current_user)):
    """Delete the latest conversation: the AI stops seeing it too."""
    latest = conversations.latest_conversation(current_user["user_id"])
    if latest:
        conversations.delete_conversation(current_user["user_id"], latest["id"])
    return {"success": True}

# ─── CONVERSATIONS ────────────────────────────────────────────────
# Someone else's conversation gets the same 404 as one that doesn't exist.
CHAT_NOT_FOUND = "Chat not found. It may have been deleted."
TITLE_WAIT_SECONDS = 10
_title_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="chat-title")

def _tidy_title(title: str) -> str:
    return " ".join(title.split())

@app.get("/conversations")
def list_conversations(current_user: dict = Depends(get_current_user)):
    """The user's conversations, most recent activity first."""
    return {"success": True, "conversations": conversations.list_conversations(current_user["user_id"])}

@app.post("/conversations")
def create_conversation(req: Optional[NewConversation] = None, current_user: dict = Depends(get_current_user)):
    title = _tidy_title(req.title) if req else conversations.DEFAULT_TITLE
    return {"success": True, "conversation": conversations.create_conversation(current_user["user_id"], title)}

@app.get("/conversations/{conversation_id}/messages")
def conversation_messages(conversation_id: int, current_user: dict = Depends(get_current_user)):
    uid = current_user["user_id"]
    conv = conversations.get_conversation(uid, conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail=CHAT_NOT_FOUND)
    return {"success": True, "conversation": conv, "messages": conversations.get_messages(uid, conversation_id) or []}

@app.patch("/conversations/{conversation_id}")
def rename_conversation(conversation_id: int, req: RenameConversation, current_user: dict = Depends(get_current_user)):
    conv = conversations.rename_conversation(current_user["user_id"], conversation_id, _tidy_title(req.title))
    if not conv:
        raise HTTPException(status_code=404, detail=CHAT_NOT_FOUND)
    return {"success": True, "conversation": conv}

@app.delete("/conversations/{conversation_id}")
def delete_conversation(conversation_id: int, current_user: dict = Depends(get_current_user)):
    if not conversations.delete_conversation(current_user["user_id"], conversation_id):
        raise HTTPException(status_code=404, detail=CHAT_NOT_FOUND)
    return {"success": True}

# ─── LEARN ────────────────────────────────────────────────────────
# Lessons are public; taking a quiz saves progress only when logged in.
LESSON_NOT_FOUND = "Lesson not found. It may have been renamed or removed."

class QuizAnswers(BaseModel):
    answers: list[int] = Field(max_length=10)    # chosen option index for each question, in order

def lesson_or_404(lesson_id: str) -> dict:
    lesson = learn.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail=LESSON_NOT_FOUND)
    return lesson

@app.get("/learn/tracks")
def learn_tracks():
    return {"success": True, "tracks": learn.tracks_view()}

@app.get("/learn/lessons/{lesson_id}")
def learn_lesson(lesson_id: str):
    return {"success": True, "lesson": learn.lesson_view(lesson_or_404(lesson_id))}

@app.post("/learn/lessons/{lesson_id}/quiz")
def learn_quiz(lesson_id: str, req: QuizAnswers, current_user: Optional[dict] = Depends(get_optional_user)):
    lesson = lesson_or_404(lesson_id)
    quiz = lesson["quiz"]
    if len(req.answers) != len(quiz):
        raise HTTPException(status_code=422, detail=f"Answer all {len(quiz)} questions, then check your answers.")
    for n, (answer, q) in enumerate(zip(req.answers, quiz), start=1):
        if not 0 <= answer < len(q["options"]):
            raise HTTPException(status_code=422, detail=f"Question {n} has {len(q['options'])} options. Pick one of them.")
    result = learn.score_quiz(lesson, req.answers)
    progress = learn.record_quiz(current_user["user_id"], lesson["id"], result["percent"]) if current_user else None
    return {"success": True, **result, "saved": progress is not None, "progress": progress}

@app.get("/learn/progress")
def learn_progress(current_user: dict = Depends(get_current_user)):
    progress = learn.get_progress(current_user["user_id"])
    return {"success": True, "progress": sorted(progress.values(), key=lambda p: p["completed_at"], reverse=True),
            "next": learn.next_lesson(progress)}

# ─── CALENDAR ─────────────────────────────────────────────────────
# Results, dividends and splits for the user's watchlist and the Nifty 50, plus IPOs.
DATE_TEXT = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}")

def calendar_day(value: str, which: str) -> date:
    if not DATE_TEXT.fullmatch(value):
        raise HTTPException(status_code=422, detail=f"The {which} date should look like 2026-12-20.")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise HTTPException(status_code=422, detail=f"{value} is not a real date.")

@app.get("/calendar")
def get_calendar(start: Optional[str] = Query(None, alias="from"), end: Optional[str] = Query(None, alias="to"),
                 current_user: dict = Depends(get_current_user)):
    today = events_calendar.today_ist()
    first = calendar_day(start, "start") if start else today
    last = calendar_day(end, "end") if end else first + timedelta(days=30)
    problem = events_calendar.check_range(first, last, today)
    if problem:
        raise HTTPException(status_code=422, detail=problem)
    watchlist = load_user_profile(current_user["user_id"])["watchlist"]
    return {"success": True, **events_calendar.get_calendar(first, last, watchlist)}

# ─── PAPER TRADING ────────────────────────────────────────────────
# Virtual money only: no broker, payment or real-money integration. Each endpoint uses the
# logged-in user's own account and nothing else.
class PaperOrderIn(BaseModel):
    symbol: str = Field("", max_length=40)
    side  : str = Field("", max_length=10)
    qty   : Any = None      # checked by paper_trading.clean_qty, for plain-English errors
    # Any price the browser sends is ignored: orders fill at the server's latest price.

def paper(fn, *args):
    try:
        return fn(*args)
    except paper_trading.PaperError as e:
        raise HTTPException(status_code=e.status, detail=e.message)

@app.get("/paper/account")
def paper_account(current_user: dict = Depends(get_current_user)):
    return {"success": True, **paper(paper_trading.snapshot, current_user["user_id"])}

@app.get("/paper/quote")
def paper_quote(symbol: str = Query("", max_length=40), side: str = Query("BUY", max_length=10),
                qty: str = Query("1", max_length=24), current_user: dict = Depends(get_current_user)):
    return {"success": True, **paper(paper_trading.quote_view, current_user["user_id"], symbol, side, qty)}

@app.post("/paper/order")
def paper_order(req: PaperOrderIn, current_user: dict = Depends(get_current_user)):
    order = paper(paper_trading.place_order, current_user["user_id"], req.symbol, req.side, req.qty)
    return {"success": True, "order": order}

@app.get("/paper/orders")
def paper_orders(current_user: dict = Depends(get_current_user)):
    return {"success": True, "orders": paper_trading.order_list(current_user["user_id"])}

@app.post("/paper/reset")
def paper_reset(current_user: dict = Depends(get_current_user)):
    paper_trading.reset(current_user["user_id"])
    return {"success": True, **paper(paper_trading.snapshot, current_user["user_id"])}

@app.get("/paper/performance")
def paper_performance(current_user: dict = Depends(get_current_user)):
    return {"success": True, **paper(paper_trading.performance, current_user["user_id"])}

@app.post("/paper/coach", dependencies=[Depends(ai_use())])
def paper_coach(current_user: dict = Depends(get_current_user)):
    return {"success": True, **paper(paper_trading.coach, current_user["user_id"])}

# ─── GOALS ────────────────────────────────────────────────────────
# Expected yearly return used for "save ₹X a month" estimates, by risk profile.
GOAL_RETURN = {"conservative": 7.0, "moderate": 10.0, "aggressive": 12.0}

def goal_views(profile: dict) -> list:
    """Goals plus the monthly saving each one needs (an estimate, not advice)."""
    annual = GOAL_RETURN.get(profile.get("risk_profile"), 10.0)
    this_year = date.today().year
    views = []
    for g in profile["goals"]:
        years = (g["target_year"] - this_year) if g["target_year"] else None
        monthly = None
        if years and years > 0 and g["target_amount"] > 0:
            # what is already saved keeps growing; the SIP covers the rest
            grown_savings = g["saved_amount"] * (1 + annual / 100) ** years
            monthly = calculate_goal_sip(max(0.0, g["target_amount"] - grown_savings), annual, years)
        progress = min(100.0, round(g["saved_amount"] / g["target_amount"] * 100, 1)) if g["target_amount"] else 0.0
        views.append({**g, "years_left": years, "monthly_needed": monthly,
                      "assumed_return": annual, "progress_pct": progress})
    return views

def describe_goal(g: dict) -> str:
    text = f"{g['name']} — ₹{g['target_amount']:,.0f}"
    if g["target_year"]:
        text += f" by {g['target_year']}"
    if g["saved_amount"]:
        text += f" (₹{g['saved_amount']:,.0f} saved)"
    if g.get("monthly_needed"):
        text += f", needs ~₹{g['monthly_needed']:,.0f}/month"
    return text

def _find_goal(profile: dict, goal_id: str) -> dict:
    for g in profile["goals"]:
        if g["id"] == goal_id:
            return g
    raise HTTPException(status_code=404, detail="Goal not found")

@app.get("/goals")
def list_goals(current_user: dict = Depends(get_current_user)):
    return {"success": True, "goals": goal_views(load_user_profile(current_user["user_id"]))}

@app.post("/goals")
def add_goal(goal: GoalIn, current_user: dict = Depends(get_current_user)):
    profile = load_user_profile(current_user["user_id"])
    if len(profile["goals"]) >= 20:
        raise HTTPException(status_code=400, detail="You can have up to 20 goals")
    profile["goals"].append(normalize_goal({**goal.model_dump(), "id": uuid.uuid4().hex[:10]}))
    save_user_profile(current_user["user_id"], profile)
    return {"success": True, "goals": goal_views(profile)}

@app.put("/goals/{goal_id}")
def update_goal(goal_id: str, goal: GoalIn, current_user: dict = Depends(get_current_user)):
    profile = load_user_profile(current_user["user_id"])
    _find_goal(profile, goal_id).update(normalize_goal({**goal.model_dump(), "id": goal_id}))
    save_user_profile(current_user["user_id"], profile)
    return {"success": True, "goals": goal_views(profile)}

@app.delete("/goals/{goal_id}")
def delete_goal(goal_id: str, current_user: dict = Depends(get_current_user)):
    profile = load_user_profile(current_user["user_id"])
    profile["goals"].remove(_find_goal(profile, goal_id))
    save_user_profile(current_user["user_id"], profile)
    return {"success": True, "goals": goal_views(profile)}

# ─── WATCHLIST (saved on the account, so it follows you across devices) ──
@app.get("/watchlist")
def get_watchlist(current_user: dict = Depends(get_current_user)):
    return {"success": True, "watchlist": load_user_profile(current_user["user_id"])["watchlist"]}

@app.put("/watchlist")
def put_watchlist(data: WatchlistIn, current_user: dict = Depends(get_current_user)):
    seen, items = set(), []
    for w in data.watchlist:                      # drop duplicates, keep order
        sym = w.symbol.strip().upper()
        if sym and sym not in seen:
            seen.add(sym)
            items.append({"symbol": sym, "name": w.name.strip() or sym})
    profile = load_user_profile(current_user["user_id"])
    profile["watchlist"] = items
    save_user_profile(current_user["user_id"], profile)
    return {"success": True, "watchlist": items}

@app.post("/watchlist/save")   # older clients
def save_watchlist(data: WatchlistIn, current_user: dict = Depends(get_current_user)):
    return put_watchlist(data, current_user)

@app.post("/tax")
def tax_calculator(req: TaxRequest):
    try:
        result = calculate_tax(
            annual_salary   = req.annual_salary,
            investments_80c = req.investments_80c,
            insurance_80d   = req.insurance_80d,
            hra             = req.hra,
            financial_year  = req.financial_year,
        )
        return {"success": True, "result": result}
    except ValueError as e:   # unsupported financial year
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        raise server_error("Tax calculation failed.")

@app.post("/sip")
def sip_calculator(req: SipRequest):
    try:
        if req.mode == "goal":
            monthly = calculate_goal_sip(
                target_amount = req.target_amount,
                annual_return = req.annual_return,
                years         = req.years,
            )
            return {"success": True, "mode": "goal", "monthly_required": monthly}
        result      = calculate_sip(
            monthly_investment = req.monthly_investment,
            annual_return      = req.annual_return,
            years              = req.years,
        )
        suggestions = get_sip_suggestions(req.monthly_investment, req.years)
        return {"success": True, "mode": "calculate", "result": result,
                "suggestions": suggestions}
    except Exception:
        raise server_error("SIP calculation failed.")
    
@app.get("/ticker")
def get_ticker():
    try:
        symbols = {
            "NIFTY 50"  : "^NSEI",
            "SENSEX"    : "^BSESN",
            "RELIANCE"  : "RELIANCE.NS",
            "TCS"       : "TCS.NS",
            "INFOSYS"   : "INFY.NS",
            "HDFC BANK" : "HDFCBANK.NS",
            "WIPRO"     : "WIPRO.NS",
        }
        result = []
        for name, sym in symbols.items():
            entry = {"name": name, "val": 0.0, "price": 0}
            try:
                fast = yf.Ticker(sym).fast_info
                curr = float(fast.last_price)
                prev = float(fast.previous_close) if fast.previous_close else curr
                change = round(((curr - prev) / prev) * 100, 2) if prev else 0.0
                entry = {"name": name, "val": change, "price": round(curr, 2)}
            except Exception:
                # fallback — pull last available daily candles (handles weekends/holidays)
                try:
                    hist = yf.Ticker(sym).history(period="5d")
                    if len(hist) >= 1:
                        curr = float(hist["Close"].iloc[-1])
                        prev = float(hist["Close"].iloc[-2]) if len(hist) >= 2 else curr
                        change = round(((curr - prev) / prev) * 100, 2) if prev else 0.0
                        entry = {"name": name, "val": change, "price": round(curr, 2)}
                except Exception:
                    pass
            result.append(entry)
        return {"success": True, "data": result}
    except Exception:
        raise server_error("Market ticker is unavailable.")

# Public read-only market data, like /ticker: no login, no user data, no input.
@app.get("/market/summary")
def get_market_summary():
    try:
        data, stale = market_summary.get_summary()
    except market_summary.MarketDataUnavailable:
        logger.warning("Market summary unavailable", exc_info=True)
        raise HTTPException(status_code=503, detail="Market data isn't available right now. Please try again in a few minutes.")
    except Exception:
        raise server_error("Market summary is unavailable right now.")
    return {"success": True, **data, "stale": stale, "market": get_market_status("stock", "^NSEI")}

@app.get("/news/{symbol:path}", dependencies=[Depends(ai_use(6))])   # one AI call per headline
def get_news(symbol: str):
    try:
        import feedparser, urllib.parse, datetime
        feeds_to_try = [
            f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={symbol}&region=US&lang=en-US",
            f"https://news.google.com/rss/search?q={urllib.parse.quote(symbol)}+stock+finance&hl=en-IN&gl=IN&ceid=IN:en",
        ]
        articles, seen_titles = [], set()
        for feed_url in feeds_to_try:
            try:
                feed = feedparser.parse(feed_url)
                for entry in feed.entries[:8]:
                    title = entry.get("title", "").strip()
                    if not title or title in seen_titles:
                        continue
                    seen_titles.add(title)
                    pub = entry.get("published", "")
                    try:
                        dt  = datetime.datetime(*entry.published_parsed[:6])
                        pub = dt.strftime("%d %b %Y, %I:%M %p")
                    except:
                        pass
                    articles.append({
                        "title"  : title,
                        "link"   : entry.get("link", "#"),
                        "pub"    : pub,
                        "source" : entry.get("source", {}).get("title", "Finance News"),
                        "summary": entry.get("summary", "")[:200],
                    })
                if len(articles) >= 6:
                    break
            except:
                continue
        if not articles:
            return {"success": True, "symbol": symbol, "articles": []}
        summaries = []
        for art in articles[:6]:
            try:
                prompt = (
                    f'News headline: "{art["title"]}"\n\n'
                    "Reply in EXACTLY this format:\n"
                    "SENTIMENT: Positive\n"
                    "SUMMARY: 1 line English summary for investors (max 15 words)"
                )
                text = complete([{"role": "user", "content": prompt}], max_tokens=200, temperature=0.4)
                sentiment, ai_sum = "Neutral", art["title"]
                for line in text.split("\n"):
                    if line.startswith("SENTIMENT:"):
                        s = line.replace("SENTIMENT:", "").strip()
                        if s in ["Positive", "Negative", "Neutral"]:
                            sentiment = s
                    elif line.startswith("SUMMARY:"):
                        ai_sum = line.replace("SUMMARY:", "").strip()
                summaries.append({**art, "sentiment": sentiment, "ai_summary": ai_sum})
            except:
                summaries.append({**art, "sentiment": "Neutral", "ai_summary": art["title"]})
        return {"success": True, "symbol": symbol, "articles": summaries}
    except Exception:
        raise server_error("News is unavailable right now.")

# Query-param form (/compare?sym1=..&sym2=..) handles symbols that contain "/".
# The path form stays for existing links.
@app.get("/compare", dependencies=[Depends(ai_use())])
def compare_stocks_query(sym1: str, sym2: str):
    return compare_stocks(sym1, sym2)

@app.get("/compare/{sym1}/{sym2}", dependencies=[Depends(ai_use())])
def compare_stocks(sym1: str, sym2: str):
    try:
        results = {}
        for raw in [sym1, sym2]:
            symbol, company, _how = resolve_symbol(raw)
            data = get_stock_data(symbol)
            if not data:
                raise HTTPException(status_code=404, detail=f"{raw} not found")
            results[raw] = {"symbol": symbol, "company": company, "data": clean_data(data)}
        d1, d2 = results[sym1]["data"], results[sym2]["data"]
        prompt = (
            "You are a senior stock broker. Compare these two assets in ENGLISH ONLY.\n\n"
            f"Asset 1: {d1.get('name')} ({sym1}) | Price={d1.get('current_price')} | "
            f"RSI={d1.get('rsi')} | MACD={d1.get('macd_signal')} | Trend={d1.get('trend')} | "
            f"P/E={d1.get('pe_ratio')} | 1Y Return={d1.get('price_change_1y')}%\n"
            f"Asset 2: {d2.get('name')} ({sym2}) | Price={d2.get('current_price')} | "
            f"RSI={d2.get('rsi')} | MACD={d2.get('macd_signal')} | Trend={d2.get('trend')} | "
            f"P/E={d2.get('pe_ratio')} | 1Y Return={d2.get('price_change_1y')}%\n\n"
            "Write comparison in ENGLISH ONLY (max 100 words). "
            "Last line must be exactly: WINNER: [company name]"
        )
        if client is None:
            return {"success": True, "sym1": results[sym1], "sym2": results[sym2],
                    "verdict": AI_OFF_MESSAGE, "winner": None}
        try:
            verdict = complete([{"role": "user", "content": prompt}], max_tokens=400, temperature=0.6)
        except AIUnavailable as e:
            return {"success": True, "sym1": results[sym1], "sym2": results[sym2], "verdict": str(e), "winner": None}
        winner  = None
        vl      = verdict.lower()
        if "winner:" in vl:
            winner = verdict[vl.index("winner:") + 7:].strip().split("\n")[0].strip()
        return {"success": True, "sym1": results[sym1], "sym2": results[sym2],
                "verdict": verdict, "winner": winner}
    except HTTPException:
        raise
    except Exception:
        raise server_error("Comparison failed. Please try again.")

@app.post("/watchlist/prices")
def watchlist_prices(data: dict):
    try:
        symbols = data.get("symbols", [])
        result  = []
        for sym in symbols[:20]:
            try:
                ticker = yf.Ticker(sym)
                hist   = ticker.history(period="2d")
                info   = ticker.fast_info
                closes = hist["Close"].dropna() if len(hist) else hist
                if len(closes) >= 2 and closes.iloc[-2]:
                    prev   = float(closes.iloc[-2])
                    curr   = float(closes.iloc[-1])
                    change = round(((curr - prev) / prev) * 100, 2)
                    result.append({"symbol": sym, "price": round(curr, 2),
                                   "change": change,
                                   "currency": getattr(info, "currency", "INR")})
                else:
                    result.append({"symbol": sym, "price": None, "change": 0, "currency": "INR"})
            except Exception:
                result.append({"symbol": sym, "price": None, "change": 0, "currency": "INR"})
        return {"success": True, "data": result}
    except Exception:
        raise server_error("Watchlist prices are unavailable.")

# ─── SCREENER ─────────────────────────────────────────────────────
SCREENER_SYMBOLS = {
    "RELIANCE.NS":"Reliance Industries","TCS.NS":"TCS","INFY.NS":"Infosys",
    "HDFCBANK.NS":"HDFC Bank","ICICIBANK.NS":"ICICI Bank","WIPRO.NS":"Wipro",
    "TMPV.NS":"Tata Motors PV","SBIN.NS":"SBI","BAJFINANCE.NS":"Bajaj Finance",
    "BHARTIARTL.NS":"Airtel","ASIANPAINT.NS":"Asian Paints","MARUTI.NS":"Maruti Suzuki",
    "HINDUNILVR.NS":"HUL","ITC.NS":"ITC","SUNPHARMA.NS":"Sun Pharma",
    "KOTAKBANK.NS":"Kotak Bank","ADANIENT.NS":"Adani Enterprises","ONGC.NS":"ONGC",
    "NTPC.NS":"NTPC","ETERNAL.NS":"Eternal (Zomato)","NYKAA.NS":"Nykaa","DMART.NS":"DMart",
    "AAPL":"Apple","MSFT":"Microsoft","GOOGL":"Alphabet","AMZN":"Amazon",
    "TSLA":"Tesla","META":"Meta","NVDA":"NVIDIA","NFLX":"Netflix","UBER":"Uber",
    "BTC-USD":"Bitcoin","ETH-USD":"Ethereum","DOGE-USD":"Dogecoin",
    "GC=F":"Gold","SI=F":"Silver","CL=F":"Crude Oil",
    "^NSEI":"Nifty 50","^BSESN":"Sensex","^GSPC":"S&P 500","^IXIC":"Nasdaq",
}

_SCREEN_CACHE = {"at": 0.0, "rows": []}
SCREEN_CACHE_SECONDS = 600            # market data for 41 symbols: refresh at most every 10 min


def _screen_asset_type(symbol: str) -> str:
    s = symbol.upper()
    if s.endswith("=F"):     return "commodity"
    if s.endswith("-USD"):   return "crypto"
    if s.startswith("^"):    return "index"
    return "stock"


def _screen_currency(symbol: str) -> str:
    s = symbol.upper()
    return "INR" if s.endswith((".NS", ".BO")) or s in ("^NSEI", "^BSESN") else "USD"


def _screen_row(symbol: str, name: str, close, pe):
    """Indicators for one symbol from its daily closes (oldest first)."""
    close = close.dropna()
    if len(close) < 30:
        return None
    prev, last = float(close.iloc[-2]), float(close.iloc[-1])
    delta = close.diff()
    gain  = delta.where(delta > 0, 0).rolling(14).mean().iloc[-1]
    loss  = -delta.where(delta < 0, 0).rolling(14).mean().iloc[-1]
    rsi   = 100.0 if not loss else 100 - 100 / (1 + gain / loss)
    macd  = close.ewm(span=12).mean() - close.ewm(span=26).mean()
    ma200 = close.rolling(200).mean().iloc[-1] if len(close) >= 200 else None
    values = [last, prev, rsi, float(close.iloc[0])]
    if any(math.isnan(v) for v in values) or not prev or not close.iloc[0]:
        return None
    return {"symbol": symbol, "name": name, "price": round(last, 2), "currency": _screen_currency(symbol),
            "rsi": round(rsi, 2), "pe": pe,
            "change_1d": round((last - prev) / prev * 100, 2),
            "change_1y": round((last - float(close.iloc[0])) / float(close.iloc[0]) * 100, 2),
            "macd": "Bullish" if macd.iloc[-1] > macd.ewm(span=9).mean().iloc[-1] else "Bearish",
            "trend": "Uptrend" if (ma200 is not None and last > ma200) else "Downtrend",
            "asset_type": _screen_asset_type(symbol)}


def _screen_all():
    """All screener rows: one batched price download plus parallel P/E lookups (~10 s), cached."""
    import concurrent.futures, time
    if _SCREEN_CACHE["rows"] and time.time() - _SCREEN_CACHE["at"] < SCREEN_CACHE_SECONDS:
        return _SCREEN_CACHE["rows"]
    symbols = list(SCREENER_SYMBOLS)
    data = yf.download(symbols, period="1y", group_by="ticker", threads=True,
                       progress=False, auto_adjust=False)

    def pe_ratio(symbol):
        if _screen_asset_type(symbol) != "stock":
            return symbol, None
        try:
            pe = yf.Ticker(symbol).info.get("trailingPE")
            return symbol, round(float(pe), 2) if pe else None
        except Exception:
            return symbol, None

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        pes = dict(ex.map(pe_ratio, symbols))

    rows, have = [], set(data.columns.get_level_values(0)) if len(data.columns) else set()
    for symbol, name in SCREENER_SYMBOLS.items():
        try:
            row = _screen_row(symbol, name, data[symbol]["Close"], pes.get(symbol)) if symbol in have else None
        except Exception:
            logger.exception("Screener row failed for %s", symbol)
            row = None
        if row:
            rows.append(row)
    if rows:
        _SCREEN_CACHE.update(at=time.time(), rows=rows)
    return rows


@app.get("/screener")
def screener(
    min_rsi:float=0, max_rsi:float=100,
    min_pe:float=0,  max_pe:float=9999,
    min_1y:float=-999, max_1y:float=9999,
    min_1d:float=-999, max_1d:float=9999,
    macd_signal:str="any", trend:str="any", asset_type:str="all",
):
    results = _screen_all()

    filtered = []
    for r in results:
        if asset_type != "all" and r["asset_type"] != asset_type: continue
        if not (min_rsi <= r["rsi"] <= max_rsi): continue
        if r["pe"] is not None:
            if not (min_pe <= r["pe"] <= max_pe): continue
        if not (min_1y <= r["change_1y"] <= max_1y): continue
        if not (min_1d <= r["change_1d"] <= max_1d): continue
        if macd_signal != "any":
            if macd_signal.lower() not in r["macd"].lower(): continue
        if trend != "any":
            if trend=="up" and "Down" in r["trend"]: continue
            if trend=="down" and "Up" in r["trend"]: continue
        filtered.append(r)

    filtered.sort(key=lambda x: x["change_1y"], reverse=True)
    return {"success":True,"total":len(filtered),"screened":len(results),"results":filtered}