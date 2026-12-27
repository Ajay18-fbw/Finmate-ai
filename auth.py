# auth.py — FinMate AI Authentication System
# PostgreSQL (production) + SQLite (local dev) dual mode

from datetime import datetime, timedelta
from typing import Optional
from jose import JWTError, jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from dotenv import load_dotenv
import os, json, logging, bcrypt as _bcrypt, hashlib, base64

load_dotenv()
logger = logging.getLogger("finmate.auth")

# The old hardcoded fallback was public, so anyone could forge tokens with it.
_OLD_PUBLIC_DEFAULT = "finmate-super-secret-key-2024"
SECRET_KEY = os.getenv("JWT_SECRET", "").strip()
if not SECRET_KEY or SECRET_KEY == _OLD_PUBLIC_DEFAULT:
    raise RuntimeError(
        "JWT_SECRET is not set (or is the old public default). Add a long random value to .env "
        "or your host's environment, e.g. generate one with: "
        "python -c \"import secrets; print(secrets.token_urlsafe(48))\""
    )
if len(SECRET_KEY) < 32:
    logger.warning("JWT_SECRET is shorter than 32 characters; use a longer random value.")

ALGORITHM                = "HS256"
ACCESS_TOKEN_EXPIRE_DAYS = 7
DATABASE_URL             = os.getenv("DATABASE_URL", "").strip()
DB_FILE                  = "finmate.db"

bearer       = HTTPBearer(auto_error=False)
# Hosts write the address either way. Anything else stops the start: quietly using the SQLite
# file instead would lose every account at the host's next deploy.
USE_POSTGRES = DATABASE_URL.startswith(("postgresql://", "postgres://"))
if DATABASE_URL and not USE_POSTGRES:
    raise RuntimeError('DATABASE_URL must start with "postgresql://" or "postgres://" '
                       "(leave it empty to use a local SQLite file).")

if USE_POSTGRES:
    import psycopg2
    import psycopg2.extras
    print("✓ Using PostgreSQL")
else:
    import sqlite3
    print("✓ Using SQLite (local dev)")

# ─── DB Connection ────────────────────────────────────────────────
def get_db():
    if USE_POSTGRES:
        # Encrypted unless the address itself says otherwise (?sslmode=disable, for a local database).
        ssl = {} if "sslmode=" in DATABASE_URL else {"sslmode": "require"}
        return psycopg2.connect(DATABASE_URL, connect_timeout=10,
                                cursor_factory=psycopg2.extras.RealDictCursor, **ssl)
    else:
        conn = sqlite3.connect(DB_FILE)
        conn.row_factory = sqlite3.Row
        return conn

# ─── DB Init ──────────────────────────────────────────────────────
def init_db():
    conn = get_db()
    c    = conn.cursor()

    if USE_POSTGRES:
        c.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id            SERIAL PRIMARY KEY,
                name          TEXT      NOT NULL,
                email         TEXT      UNIQUE NOT NULL,
                password_hash TEXT      NOT NULL,
                created_at    TIMESTAMP DEFAULT NOW(),
                last_login    TIMESTAMP
            )
        """)
        c.execute("""
            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id       INTEGER   PRIMARY KEY REFERENCES users(id),
                salary        INTEGER   DEFAULT 0,
                expenses      INTEGER   DEFAULT 0,
                goals         TEXT      DEFAULT '[]',
                risk_profile  TEXT      DEFAULT 'moderate',
                trading_style TEXT      DEFAULT 'swing',
                conversation  TEXT      DEFAULT '[]',
                watchlist     TEXT      DEFAULT '[]',
                updated_at    TIMESTAMP DEFAULT NOW()
            )
        """)
        try:
            c.execute("ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS trading_style TEXT DEFAULT 'swing'")
        except: pass
    else:
        c.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                name          TEXT    NOT NULL,
                email         TEXT    UNIQUE NOT NULL,
                password_hash TEXT    NOT NULL,
                created_at    TEXT    DEFAULT (datetime('now')),
                last_login    TEXT
            )
        """)
        c.execute("""
            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id       INTEGER PRIMARY KEY,
                salary        INTEGER DEFAULT 0,
                expenses      INTEGER DEFAULT 0,
                goals         TEXT    DEFAULT '[]',
                risk_profile  TEXT    DEFAULT 'moderate',
                trading_style TEXT    DEFAULT 'swing',
                conversation  TEXT    DEFAULT '[]',
                watchlist     TEXT    DEFAULT '[]',
                updated_at    TEXT    DEFAULT (datetime('now')),
                FOREIGN KEY (user_id) REFERENCES users(id)
            )
        """)
        try:
            c.execute("ALTER TABLE user_profiles ADD COLUMN trading_style TEXT DEFAULT 'swing'")
        except: pass

    conn.commit()
    conn.close()
    if not USE_POSTGRES:
        logger.warning("Using SQLite file %s. On hosts with ephemeral disks (e.g. Render) "
                       "set DATABASE_URL to Postgres or user data is lost on redeploy.",
                       os.path.abspath(DB_FILE))
    print("✓ Database initialized")

# ─── Password Utils ───────────────────────────────────────────────
def _prepare(password: str) -> bytes:
    digest = hashlib.sha256(password.encode("utf-8")).digest()
    return base64.b64encode(digest)

def hash_password(password: str) -> str:
    return _bcrypt.hashpw(_prepare(password), _bcrypt.gensalt(12)).decode("utf-8")

def verify_password(plain: str, hashed: str) -> bool:
    try:
        return _bcrypt.checkpw(_prepare(plain), hashed.encode("utf-8"))
    except Exception:
        return False

# ─── JWT Utils ────────────────────────────────────────────────────
def create_token(user_id: int, email: str, name: str) -> str:
    expire  = datetime.utcnow() + timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS)
    payload = {
        "sub"  : str(user_id),
        "email": email,
        "name" : name,
        "exp"  : expire,
        "iat"  : datetime.utcnow(),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)

def decode_token(token: str) -> Optional[dict]:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except JWTError:
        return None

# ─── Auth Dependency ──────────────────────────────────────────────
def get_current_user(credentials: HTTPAuthorizationCredentials = Depends(bearer)):
    if not credentials:
        raise HTTPException(status_code=401, detail="Not authenticated")
    payload = decode_token(credentials.credentials)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    return {
        "user_id": int(payload["sub"]),
        "email"  : payload["email"],
        "name"   : payload["name"],
    }

def get_optional_user(credentials: HTTPAuthorizationCredentials = Depends(bearer)):
    """For endpoints that also work logged out: None without a token, 401 for a bad one."""
    return get_current_user(credentials) if credentials else None

# ─── DB query helper ──────────────────────────────────────────────
def fetchone(conn, query, params=()):
    """Execute query and return one row as dict."""
    c = conn.cursor()
    # Replace ? with %s for postgres
    if USE_POSTGRES:
        query = query.replace("?", "%s")
    c.execute(query, params)
    row = c.fetchone()
    if row is None:
        return None
    if USE_POSTGRES:
        return dict(row)  # RealDictCursor returns dict-like
    return dict(row)      # sqlite3.Row also supports dict()

# ─── Profile Helpers ──────────────────────────────────────────────
def normalize_goal(goal, index: int = 0) -> dict:
    """Goals used to be plain strings; store them as records with an id."""
    if isinstance(goal, str):
        goal = {"name": goal}
    if not isinstance(goal, dict):
        goal = {}
    def num(key):
        try:
            return max(0.0, float(goal.get(key) or 0))
        except (TypeError, ValueError):
            return 0.0
    year = goal.get("target_year")
    try:
        year = int(year) if year not in (None, "") else None
    except (TypeError, ValueError):
        year = None
    return {
        "id"           : str(goal.get("id") or f"g{index + 1}"),
        "name"         : str(goal.get("name") or "Untitled goal")[:80],
        "target_amount": num("target_amount"),
        "saved_amount" : num("saved_amount"),
        "target_year"  : year,
    }

def load_user_profile(user_id: int) -> dict:
    conn = get_db()
    try:
        row = fetchone(conn, "SELECT * FROM user_profiles WHERE user_id = ?", (user_id,))
    finally:
        conn.close()

    if not row:
        return {
            "user_id"      : user_id,
            "salary"       : 0,
            "expenses"     : 0,
            "goals"        : [],
            "risk_profile" : "moderate",
            "trading_style": "swing",
            "watchlist"    : [],
        }
    return {
        "user_id"      : user_id,
        "salary"       : row.get("salary", 0),
        "expenses"     : row.get("expenses", 0),
        "goals"        : [normalize_goal(g, i) for i, g in enumerate(json.loads(row.get("goals") or "[]"))],
        "risk_profile" : row.get("risk_profile") or "moderate",
        "trading_style": row.get("trading_style") or "swing",
        "watchlist"    : json.loads(row.get("watchlist") or "[]"),
    }

# Chats live in the conversations and messages tables (conversations.py). The old
# user_profiles.conversation column is only read once, when its chat is moved there.

def save_user_profile(user_id: int, profile: dict):
    conn = get_db()
    try:
        goals  = json.dumps(profile.get("goals",     []))
        watchl = json.dumps(profile.get("watchlist", []))

        if USE_POSTGRES:
            c = conn.cursor()
            c.execute("""
                INSERT INTO user_profiles
                    (user_id, salary, expenses, goals, risk_profile, trading_style, watchlist, updated_at)
                VALUES (%s, %s, %s, %s, %s, %s, %s, NOW())
                ON CONFLICT (user_id) DO UPDATE SET
                    salary        = EXCLUDED.salary,
                    expenses      = EXCLUDED.expenses,
                    goals         = EXCLUDED.goals,
                    risk_profile  = EXCLUDED.risk_profile,
                    trading_style = EXCLUDED.trading_style,
                    watchlist     = EXCLUDED.watchlist,
                    updated_at    = NOW()
            """, (
                user_id,
                profile.get("salary",        0),
                profile.get("expenses",      0),
                goals,
                profile.get("risk_profile",  "moderate"),
                profile.get("trading_style", "swing"),
                watchl,
            ))
        else:
            c = conn.cursor()
            c.execute("""
                INSERT INTO user_profiles
                    (user_id, salary, expenses, goals, risk_profile, trading_style, watchlist, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(user_id) DO UPDATE SET
                    salary        = excluded.salary,
                    expenses      = excluded.expenses,
                    goals         = excluded.goals,
                    risk_profile  = excluded.risk_profile,
                    trading_style = excluded.trading_style,
                    watchlist     = excluded.watchlist,
                    updated_at    = excluded.updated_at
            """, (
                user_id,
                profile.get("salary",        0),
                profile.get("expenses",      0),
                goals,
                profile.get("risk_profile",  "moderate"),
                profile.get("trading_style", "swing"),
                watchl,
            ))
        conn.commit()
    finally:
        conn.close()