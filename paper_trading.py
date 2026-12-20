"""Paper trading: practise buying and selling Indian shares with virtual money.

Virtual only. There is no broker, payment or real-money integration, and there never will be.

The rules
- Every account starts with ₹10,00,000 of virtual cash. Starting over deletes the orders and
  resets the cash.
- Only shares and ETFs listed on NSE or BSE can be traded (symbols ending .NS or .BO): the
  account is in rupees and the charges below are Indian ones.
- Every order is a market order at Yahoo Finance's latest price, fetched by the server when the
  order is placed. A price sent by the browser is never used.
- Orders are accepted only while NSE is open, Monday to Friday from 9:15 AM to 3:30 PM IST.
  Outside those hours an order is refused with a message saying when trading reopens; nothing is
  queued. On a market holiday Yahoo has no price from today, so orders are refused then too.
- Charges are an estimate for delivery trades at a typical discount broker (see charges()). They
  come out of the virtual cash, so beginners see what trading really costs.

Money is kept in whole paise, so balances add up exactly. Holdings are worked out from the orders
with the average cost method: selling part of a holding keeps its average buy price.
"""
import logging
import re
import threading
import time as clock
from concurrent.futures import ThreadPoolExecutor, wait as wait_for
from datetime import date, datetime, time, timedelta, timezone

import pytz
import yfinance as yf

import learn
from ai_client import AINotConfigured, complete
from auth import USE_POSTGRES, get_db

logger = logging.getLogger(__name__)

IST = pytz.timezone("Asia/Kolkata")
STARTING_CASH = 10_00_000 * 100           # paise: ₹10,00,000
MAX_QTY = 100_000                         # shares in one order
OPEN_AT, CLOSE_AT = time(9, 15), time(15, 30)
HOURS_TEXT = "Monday to Friday, 9:15 AM to 3:30 PM IST"
HOLIDAY_GRACE = time(9, 45)               # no price from today by then: NSE is probably closed
SHARE = re.compile(r"[A-Z0-9][A-Z0-9&-]{0,19}\.(NS|BO)")
TRADABLE = {"EQUITY", "ETF"}
NIFTY = "^NSEI"

QUOTE_SECONDS = 30                        # a price is reused for this long
ORDER_QUOTE_SECONDS = 5                   # orders fill at a price at most this old
QUOTE_TIMEOUT = 5                         # seconds per Yahoo request
PRICES_WAIT = 8                           # a page waits at most this long for prices
CLOSES_SECONDS = 600                      # daily closes for the performance chart
COACH_SECONDS = 3600
ORDERS_SHOWN = 200

VIRTUAL_NOTE = "Virtual money for practice. No real trades."
EDU_NOTE = "For education only, not SEBI-registered investment advice."
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


class PaperError(Exception):
    """A refused request: `status` is the HTTP status and `message` is shown to the user."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


# ─── Small helpers ────────────────────────────────────────────────
def now_ist() -> datetime:
    return datetime.now(IST)


def _stamp(moment: datetime) -> str:
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _moment(value) -> datetime:
    """A stored time as an aware datetime: Postgres returns datetimes, SQLite returns text."""
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


def _midnight(day: date) -> datetime:
    return IST.localize(datetime.combine(day, time()))


def rupees(paise) -> float:
    return round(paise / 100, 2)


def inr(paise: int) -> str:
    """₹10,00,000.00: Indian digit grouping, with paise."""
    whole, part = divmod(abs(int(paise)), 100)
    text = str(whole)
    if len(text) > 3:
        text = re.sub(r"(\d)(?=(\d\d)+$)", r"\1,", text[:-3]) + "," + text[-3:]
    return f"{'-' if paise < 0 else ''}₹{text}.{part:02d}"


def _sql(query: str) -> str:
    return query.replace("?", "%s") if USE_POSTGRES else query


def _round(x: float) -> int:
    return int(x + 0.5)


# ─── Checking what the user sent ──────────────────────────────────
def clean_symbol(raw) -> str:
    symbol = str(raw or "").strip().upper()
    if not symbol:
        raise PaperError(422, "Pick a share to trade, for example RELIANCE.NS.")
    if not SHARE.fullmatch(symbol):
        raise PaperError(422, "Paper trading covers shares listed on NSE or BSE. "
                              "Use a symbol that ends in .NS or .BO, for example RELIANCE.NS.")
    return symbol


def clean_side(raw) -> str:
    side = str(raw or "").strip().upper()
    if side not in ("BUY", "SELL"):
        raise PaperError(422, "Choose whether to buy or sell.")
    return side


def clean_qty(raw) -> int:
    qty = raw
    if isinstance(qty, str) and qty.strip().isdigit() and qty.strip().isascii():
        qty = int(qty.strip())
    elif isinstance(qty, float) and qty.is_integer():
        qty = int(qty)
    if isinstance(qty, bool) or not isinstance(qty, int):
        raise PaperError(422, "Quantity should be a whole number of shares, like 10.")
    if qty <= 0:
        raise PaperError(422, "Quantity should be at least 1 share.")
    if qty > MAX_QTY:
        raise PaperError(422, f"One order can be for at most {MAX_QTY:,} shares.")
    return qty


# ─── Market hours ─────────────────────────────────────────────────
def _next_open(now: datetime) -> datetime:
    day = now.date()
    if now.weekday() < 5 and now.time() < OPEN_AT:
        return IST.localize(datetime.combine(day, OPEN_AT))
    day += timedelta(days=1)
    while day.weekday() >= 5:
        day += timedelta(days=1)
    return IST.localize(datetime.combine(day, OPEN_AT))


def market_state(now: datetime | None = None, last_session: date | None = None) -> dict:
    """Whether NSE is open by the clock. `last_session`, the date of the latest Nifty price,
    catches holidays: open by the clock but no price from today by 9:45 AM."""
    now = (now or now_ist()).astimezone(IST)
    if now.weekday() < 5 and OPEN_AT <= now.time() < CLOSE_AT:
        if last_session and last_session < now.date() and now.time() >= HOLIDAY_GRACE:
            return {"open": False, "next_open": None,
                    "message": "NSE seems to be closed today: there are no prices from today, "
                               "so it's probably a market holiday."}
        return {"open": True, "next_open": None, "message": "NSE is open until 3:30 PM IST."}
    nxt = _next_open(now)
    if now.weekday() >= 5:
        status = "NSE is closed for the weekend."
    elif now.time() < OPEN_AT:
        status = "NSE isn't open yet."
    else:
        status = "NSE has closed for the day."
    if nxt.date() == now.date():
        when = "today"
    elif nxt.date() == now.date() + timedelta(days=1):
        when = "tomorrow"
    else:
        when = f"on {WEEKDAYS[nxt.weekday()]}"
    return {"open": False, "next_open": nxt.isoformat(), "message": f"{status} It opens {when} at 9:15 AM IST."}


def closed_message(state: dict) -> str:
    return f"Orders can only be placed while NSE is open ({HOURS_TEXT}). {state['message']}"


# ─── Charges ──────────────────────────────────────────────────────
# Delivery trades (bought to hold, not sold the same day) at a typical Indian discount broker,
# simplified. Real brokers differ, mostly in brokerage and the DP charge.
BROKERAGE_RATE, BROKERAGE_CAP = 0.001, 2000   # 0.1% of the order, at most ₹20
STT_RATE = 0.001                              # Securities Transaction Tax, on buys and sells
EXCHANGE_RATE = 0.0000307                     # NSE transaction charge
SEBI_RATE = 0.000001                          # ₹10 a crore
STAMP_RATE = 0.00015                          # on buys only
DP_CHARGE = 2000                              # depository charge, ₹20 a sell
GST_RATE = 0.18                               # on brokerage, exchange, SEBI and DP charges


def charges(side: str, value: int) -> dict:
    """Estimated charges, in paise, for an order worth `value` paise."""
    brokerage = min(BROKERAGE_CAP, _round(value * BROKERAGE_RATE))
    exchange = _round(value * EXCHANGE_RATE)
    sebi = _round(value * SEBI_RATE)
    dp = DP_CHARGE if side == "SELL" else 0
    items = [
        ("brokerage", "Brokerage", brokerage, "0.1% of the order, at most ₹20"),
        ("stt", "Securities Transaction Tax", _round(value * STT_RATE), "0.1%, on buys and sells"),
        ("exchange", "Exchange charges", exchange, "0.00307%, to NSE"),
        ("sebi", "SEBI fee", sebi, "₹10 a crore"),
    ]
    if side == "BUY":
        items.append(("stamp", "Stamp duty", _round(value * STAMP_RATE), "0.015%, on buys only"))
    else:
        items.append(("dp", "DP charge", dp, "₹20 a sell, to the depository"))
    items.append(("gst", "GST", _round((brokerage + exchange + sebi + dp) * GST_RATE),
                  "18% on brokerage, exchange, SEBI and DP charges"))
    return {"total": sum(amount for _, _, amount, _ in items),
            "items": [{"key": k, "label": label, "amount": amount, "rule": rule} for k, label, amount, rule in items]}


def _charges_view(side: str, value: int) -> dict:
    c = charges(side, value)
    return {"total": rupees(c["total"]), "items": [{**i, "amount": rupees(i["amount"])} for i in c["items"]]}


def max_affordable(price: int, cash: int) -> int:
    """The most shares at `price` paise that `cash` paise pays for, charges included."""
    low, high = 0, min(MAX_QTY, cash // price)
    while low < high:                      # the cost only grows with the quantity: binary search
        mid = (low + high + 1) // 2
        if mid * price + charges("BUY", mid * price)["total"] <= cash:
            low = mid
        else:
            high = mid - 1
    return low


# ─── Prices from Yahoo ────────────────────────────────────────────
def _number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number > 0 else None


def fetch_quote(symbol: str):
    """Yahoo's latest price for one share, or None when Yahoo has no price for the symbol.
    The only place quotes come from Yahoo (the tests replace it)."""
    ticker = yf.Ticker(symbol)
    hist = ticker.history(period="5d", interval="1d", auto_adjust=False, timeout=QUOTE_TIMEOUT)
    meta = ticker.history_metadata or {}
    closes = hist["Close"].dropna() if len(hist) else None
    price = _number(meta.get("regularMarketPrice"))
    if price is None and closes is not None and len(closes):
        price = _number(closes.iloc[-1])
    if price is None:
        return None
    at = meta.get("regularMarketTime")
    if hasattr(at, "to_pydatetime"):
        at = at.to_pydatetime()
    elif isinstance(at, (int, float)):
        at = datetime.fromtimestamp(at, timezone.utc)
    elif closes is not None and len(closes):
        at = closes.index[-1].to_pydatetime()
    else:
        at = None
    session = at.astimezone(IST).date() if at else None
    prev = None
    if closes is not None:
        for stamp, close in zip(reversed(list(closes.index)), reversed(list(closes.values))):
            if session is None or stamp.date() < session:
                prev = _number(close)
                break
    return {"price": price, "prev_close": prev, "at": at,
            "name": meta.get("longName") or meta.get("shortName") or symbol,
            "currency": meta.get("currency"), "type": meta.get("instrumentType")}


_quotes: dict = {}                         # symbol -> (monotonic time, quote)
_closes: dict = {}                         # (symbol, first day) -> (monotonic time, {date: close})
_coach: dict = {}                          # user id -> (fingerprint, review)
_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=8, thread_name_prefix="paper-prices")


def clear_caches():
    with _lock:
        _quotes.clear()
        _closes.clear()
        _coach.clear()


def get_quote(symbol: str, max_age: float = QUOTE_SECONDS):
    """One share's quote (None when Yahoo doesn't know it). PaperError 503 when Yahoo fails."""
    with _lock:
        hit = _quotes.get(symbol)
    if hit and clock.monotonic() - hit[0] < max_age:
        return hit[1]
    try:
        quote = fetch_quote(symbol)
    except Exception:
        logger.warning("Paper trading: no quote for %s", symbol, exc_info=True)
        raise PaperError(503, f"Couldn't get a price for {symbol} right now. Please try again in a minute.")
    if quote:
        with _lock:
            _quotes[symbol] = (clock.monotonic(), quote)
    return quote


def _fetch_all(fetch, keys, cache, max_age):
    """{key: value} for many keys, fetched in parallel for at most PRICES_WAIT seconds. A key
    that fails or is slow keeps its last cached value, or is left out."""
    out, todo = {}, []
    with _lock:
        for key in keys:
            hit = cache.get(key)
            if hit and clock.monotonic() - hit[0] < max_age:
                out[key] = hit[1]
            else:
                todo.append(key)
    if todo:
        jobs = {_pool.submit(fetch, *(key if isinstance(key, tuple) else (key,))): key for key in todo}
        done, _ = wait_for(jobs, timeout=PRICES_WAIT)
        for job in done:
            key = jobs[job]
            try:
                value = job.result()
            except Exception:
                logger.warning("Paper trading: price fetch failed for %s", key, exc_info=True)
                continue
            if value:
                out[key] = value
                with _lock:
                    cache[key] = (clock.monotonic(), value)
        with _lock:
            for key in todo:
                if key not in out and key in cache:
                    out[key] = cache[key][1]
    return out


def get_quotes(symbols) -> dict:
    return _fetch_all(fetch_quote, sorted(set(symbols)), _quotes, QUOTE_SECONDS)


def check_quote(symbol: str, quote) -> None:
    if not quote:
        raise PaperError(422, f"We couldn't find a price for {symbol}. Check that it's an NSE or BSE share, "
                              "for example RELIANCE.NS. If the symbol is right, Yahoo Finance may be down, "
                              "so try again in a minute.")
    if quote.get("currency") not in (None, "INR"):
        raise PaperError(422, f"{symbol} isn't priced in rupees, so it can't be traded here.")
    if quote.get("type") and quote["type"] not in TRADABLE:
        raise PaperError(422, f"{symbol} isn't a share or an ETF, so it can't be traded here.")


def _stale(quote, now: datetime) -> bool:
    return not quote.get("at") or quote["at"].astimezone(IST).date() < now.date()


def stale_message(symbol: str) -> str:
    return (f"There's no price for {symbol} from today's session yet. NSE may be closed for a holiday, "
            "or the share hasn't traded today. Please try again later.")


# ─── Tables ───────────────────────────────────────────────────────
def init_tables():
    """New tables only: nothing existing is changed, so current users' data is untouched."""
    conn = get_db()
    try:
        c = conn.cursor()
        when = "TIMESTAMPTZ" if USE_POSTGRES else "TEXT"
        key = "SERIAL PRIMARY KEY" if USE_POSTGRES else "INTEGER PRIMARY KEY AUTOINCREMENT"
        c.execute(f"""
            CREATE TABLE IF NOT EXISTS paper_accounts (
                user_id             INTEGER PRIMARY KEY REFERENCES users(id),
                cash_paise          BIGINT  NOT NULL CHECK (cash_paise >= 0),
                starting_cash_paise BIGINT  NOT NULL CHECK (starting_cash_paise > 0),
                created_at          {when}  NOT NULL,
                started_at          {when}  NOT NULL
            )
        """)
        c.execute(f"""
            CREATE TABLE IF NOT EXISTS paper_orders (
                id            {key},
                user_id       INTEGER NOT NULL REFERENCES users(id),
                symbol        TEXT    NOT NULL,
                name          TEXT    NOT NULL,
                side          TEXT    NOT NULL CHECK (side IN ('BUY', 'SELL')),
                qty           INTEGER NOT NULL CHECK (qty > 0),
                price_paise   BIGINT  NOT NULL CHECK (price_paise > 0),
                charges_paise BIGINT  NOT NULL CHECK (charges_paise >= 0),
                created_at    {when}  NOT NULL
            )
        """)
        c.execute("CREATE INDEX IF NOT EXISTS paper_orders_user ON paper_orders (user_id, id)")
        conn.commit()
    finally:
        conn.close()


def _ensure_account(c, user_id: int):
    now = _stamp(now_ist())
    c.execute(_sql("INSERT INTO paper_accounts (user_id, cash_paise, starting_cash_paise, created_at, started_at) "
                   "VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id) DO NOTHING"),
              (user_id, STARTING_CASH, STARTING_CASH, now, now))


def _account_row(c, user_id: int, lock: bool = False) -> dict:
    c.execute(_sql("SELECT cash_paise, starting_cash_paise, created_at, started_at FROM paper_accounts "
                   "WHERE user_id = ?" + (" FOR UPDATE" if lock and USE_POSTGRES else "")), (user_id,))
    return dict(c.fetchone())


def _order_rows(c, user_id: int) -> list:
    c.execute(_sql("SELECT id, symbol, name, side, qty, price_paise, charges_paise, created_at FROM paper_orders "
                   "WHERE user_id = ? ORDER BY id"), (user_id,))
    return [dict(r) for r in c.fetchall()]


def _begin(c):
    """Start a write transaction. SQLite: take the write lock now, so two orders from the same
    user can't both spend the same cash. Postgres locks the account row (FOR UPDATE) instead."""
    if not USE_POSTGRES:
        c.execute("BEGIN IMMEDIATE")


def load(user_id: int):
    """(account, orders oldest first). Opens the account with ₹10,00,000 on first use."""
    conn = get_db()
    try:
        c = conn.cursor()
        _ensure_account(c, user_id)
        conn.commit()
        return _account_row(c, user_id), _order_rows(c, user_id)
    finally:
        conn.close()


# ─── Holdings from orders ─────────────────────────────────────────
def replay(orders: list, until: datetime | None = None):
    """Positions from orders placed before `until` (all when None), average cost method.
    Returns ({symbol: {"qty", "basis", "name"}}, cash change, realised P&L, charges), in paise."""
    positions, flow, realised, paid = {}, 0, 0, 0
    for o in orders:
        if until is not None and _moment(o["created_at"]) >= until:
            continue
        p = positions.setdefault(o["symbol"], {"qty": 0, "basis": 0, "name": o["name"]})
        p["name"] = o["name"]
        value = o["qty"] * o["price_paise"]
        paid += o["charges_paise"]
        if o["side"] == "BUY":
            p["qty"] += o["qty"]
            p["basis"] += value
            flow -= value + o["charges_paise"]
        else:
            if o["qty"] >= p["qty"]:
                removed = p["basis"]
            else:
                removed = (p["basis"] * o["qty"] + p["qty"] // 2) // p["qty"]
            realised += value - removed
            p["qty"] -= o["qty"]
            p["basis"] -= removed
            flow += value - o["charges_paise"]
    return positions, flow, realised, paid


def _last_fill(orders: list, symbol: str) -> int:
    return next(o["price_paise"] for o in reversed(orders) if o["symbol"] == symbol)


def snapshot(user_id: int) -> dict:
    """Everything the account page needs, valued at the latest prices."""
    account, orders = load(user_id)
    now = now_ist()
    start = account["starting_cash_paise"]
    cash = account["cash_paise"]
    positions, _, realised, paid = replay(orders)
    held = {s: p for s, p in positions.items() if p["qty"] > 0}

    # Prices for everything held now or traded in the last week: enough to value the day's change.
    week_ago = now - timedelta(days=7)
    recent = {o["symbol"] for o in orders if _moment(o["created_at"]) >= week_ago}
    quotes = get_quotes([NIFTY, *held, *recent])
    nifty = quotes.get(NIFTY)
    last_session = nifty["at"].astimezone(IST).date() if nifty and nifty.get("at") else None
    session = last_session or now.date()

    # The day's change: value now against the value at the previous close, before this session.
    cutoff = _midnight(session)
    before, before_flow, _, _ = replay(orders, until=cutoff)
    net_today, charges_today = {}, 0
    for o in orders:
        if _moment(o["created_at"]) >= cutoff:
            sign = 1 if o["side"] == "BUY" else -1
            net_today[o["symbol"]] = net_today.get(o["symbol"], 0) + sign * o["qty"] * o["price_paise"]
            charges_today += o["charges_paise"]

    def price_of(symbol):
        q = quotes.get(symbol)
        return (_round(q["price"] * 100), True) if q else (_last_fill(orders, symbol), False)

    def prev_of(symbol, price):
        q = quotes.get(symbol)
        if q and q.get("prev_close") and q.get("at") and q["at"].astimezone(IST).date() >= session:
            return _round(q["prev_close"] * 100)
        return price                       # no price from this session: no move today

    rows, day_total, value_before = [], -charges_today, start + before_flow
    for symbol in sorted(set(held) | {s for s, p in before.items() if p["qty"] > 0} | set(net_today)):
        price, ok = price_of(symbol)
        qty = held.get(symbol, {}).get("qty", 0)
        qty_before = before.get(symbol, {}).get("qty", 0)
        prev = prev_of(symbol, price)
        day = qty * price - qty_before * prev - net_today.get(symbol, 0)
        day_total += day
        value_before += qty_before * prev
        if qty:
            p = held[symbol]
            base = qty_before * prev + max(0, net_today.get(symbol, 0))
            rows.append({"symbol": symbol, "name": p["name"], "qty": qty, "price_ok": ok,
                         "avg_price": rupees(p["basis"] / qty), "price": rupees(price),
                         "invested": rupees(p["basis"]), "value": qty * price,
                         "pnl": rupees(qty * price - p["basis"]),
                         "pnl_pct": round((qty * price - p["basis"]) / p["basis"] * 100, 2) if p["basis"] else 0.0,
                         "day_change": rupees(day), "day_change_pct": round(day / base * 100, 2) if base else 0.0})

    holdings_value = sum(r["value"] for r in rows)
    invested = sum(held[r["symbol"]]["basis"] for r in rows)
    total = cash + holdings_value
    for r in rows:
        r["weight_pct"] = round(r["value"] / total * 100, 1) if total else 0.0
        r["value"] = rupees(r["value"])
    rows.sort(key=lambda r: r["value"], reverse=True)
    return {
        "cash": rupees(cash), "starting_cash": rupees(start),
        "created_at": _stamp(_moment(account["created_at"])), "started_at": _stamp(_moment(account["started_at"])),
        "holdings": rows, "invested": rupees(invested), "holdings_value": rupees(holdings_value),
        "total_value": rupees(total), "total_pnl": rupees(total - start),
        "return_pct": round((total - start) / start * 100, 2) + 0.0,      # + 0.0: no "-0.0"
        "unrealised_pnl": rupees(holdings_value - invested), "realised_pnl": rupees(realised),
        "charges_paid": rupees(paid), "day_change": rupees(day_total),
        "day_change_pct": round(day_total / value_before * 100, 2) + 0.0 if value_before else 0.0,
        "session_date": session.isoformat(), "prices_ok": all(r["price_ok"] for r in rows),
        "order_count": len(orders), "market": market_state(now, last_session), "note": VIRTUAL_NOTE,
    }


def _order_view(o: dict) -> dict:
    value = o["qty"] * o["price_paise"]
    total = value + o["charges_paise"] if o["side"] == "BUY" else value - o["charges_paise"]
    return {"id": o["id"], "symbol": o["symbol"], "name": o["name"], "side": o["side"], "qty": o["qty"],
            "price": rupees(o["price_paise"]), "value": rupees(value), "charges": rupees(o["charges_paise"]),
            "total": rupees(total), "created_at": _stamp(_moment(o["created_at"]))}


def order_list(user_id: int) -> list:
    _, orders = load(user_id)
    return [_order_view(o) for o in reversed(orders[-ORDERS_SHOWN:])]


# ─── Quotes, orders and starting over ─────────────────────────────
def _problem(side: str, symbol: str, qty: int, value: int, fee: int, cash: int, held: int, price: int):
    """Why this order can't go through (not enough cash or shares), or None."""
    if side == "BUY" and value + fee > cash:
        most = max_affordable(price, cash)
        return (f"Not enough virtual cash. This order needs {inr(value + fee)}, including {inr(fee)} of charges, "
                f"and you have {inr(cash)}. " + (f"You can afford up to {most:,} shares." if most else ""))
    if side == "SELL" and qty > held:
        if not held:
            return f"You don't own any {symbol} shares, so there's nothing to sell."
        return f"You own {held:,} {symbol} shares, so you can sell at most {held:,}."
    if side == "SELL" and cash + value - fee < 0:
        return f"This sale's charges of {inr(fee)} are more than your cash plus the sale. Sell more shares at once."
    return None


def quote_view(user_id: int, symbol, side, qty) -> dict:
    """The order panel's estimate: price, charges, total, and anything stopping the order."""
    symbol, side, qty = clean_symbol(symbol), clean_side(side), clean_qty(qty)
    quote = get_quote(symbol)
    check_quote(symbol, quote)
    account, orders = load(user_id)
    positions, _, _, _ = replay(orders)
    held = positions.get(symbol, {}).get("qty", 0)
    cash = account["cash_paise"]
    price = _round(quote["price"] * 100)
    value = qty * price
    fee = charges(side, value)["total"]
    now = now_ist()
    state = market_state(now)
    # Closed by the clock (a weekend, say): the page shows that message, so no stale-price warning.
    stale = state["open"] and _stale(quote, now)
    problem = stale_message(symbol) if stale else _problem(side, symbol, qty, value, fee, cash, held, price)
    prev = quote.get("prev_close")
    return {"symbol": symbol, "name": quote["name"], "price": rupees(price),
            "prev_close": prev, "change_pct": round((quote["price"] - prev) / prev * 100, 2) if prev else None,
            "at": _stamp(quote["at"]) if quote.get("at") else None,
            "side": side, "qty": qty, "value": rupees(value), "charges": _charges_view(side, value),
            "total": rupees(value + fee if side == "BUY" else value - fee),
            "cash": rupees(cash), "held": held, "max_qty": max_affordable(price, cash) if side == "BUY" else held,
            "problem": problem, "market": state, "note": VIRTUAL_NOTE}


def place_order(user_id: int, symbol, side, qty) -> dict:
    """A market order at the server's latest price. Every check runs again inside the
    transaction, so two orders at once can't spend the same cash or sell the same shares."""
    symbol, side, qty = clean_symbol(symbol), clean_side(side), clean_qty(qty)
    now = now_ist()
    state = market_state(now)
    if not state["open"]:
        raise PaperError(409, closed_message(state))
    quote = get_quote(symbol, max_age=ORDER_QUOTE_SECONDS)
    check_quote(symbol, quote)
    if _stale(quote, now):
        raise PaperError(409, stale_message(symbol))
    price = _round(quote["price"] * 100)
    value = qty * price
    fee = charges(side, value)["total"]

    conn = get_db()
    try:
        c = conn.cursor()
        _begin(c)
        _ensure_account(c, user_id)
        cash = _account_row(c, user_id, lock=True)["cash_paise"]
        c.execute(_sql("SELECT COALESCE(SUM(CASE WHEN side = 'BUY' THEN qty ELSE -qty END), 0) AS held "
                       "FROM paper_orders WHERE user_id = ? AND symbol = ?"), (user_id, symbol))
        held = int(dict(c.fetchone())["held"])
        problem = _problem(side, symbol, qty, value, fee, cash, held, price)
        if problem:
            raise PaperError(422, problem)
        cash += -(value + fee) if side == "BUY" else value - fee
        row = (user_id, symbol, quote["name"][:120], side, qty, price, fee, _stamp(now))
        insert = ("INSERT INTO paper_orders (user_id, symbol, name, side, qty, price_paise, charges_paise, created_at) "
                  "VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        if USE_POSTGRES:
            c.execute(_sql(insert + " RETURNING id"), row)
            order_id = dict(c.fetchone())["id"]
        else:
            c.execute(insert, row)
            order_id = c.lastrowid
        c.execute(_sql("UPDATE paper_accounts SET cash_paise = ? WHERE user_id = ?"), (cash, user_id))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    order = {"id": order_id, "symbol": symbol, "name": row[2], "side": side, "qty": qty,
             "price_paise": price, "charges_paise": fee, "created_at": row[7]}
    return {**_order_view(order), "cash": rupees(cash)}


def reset(user_id: int):
    """Start over: delete the orders and put the cash back to the starting amount."""
    conn = get_db()
    try:
        c = conn.cursor()
        _begin(c)
        _ensure_account(c, user_id)
        _account_row(c, user_id, lock=True)
        c.execute(_sql("DELETE FROM paper_orders WHERE user_id = ?"), (user_id,))
        c.execute(_sql("UPDATE paper_accounts SET cash_paise = starting_cash_paise, started_at = ? WHERE user_id = ?"),
                  (_stamp(now_ist()), user_id))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    with _lock:
        _coach.pop(user_id, None)


# ─── Performance against the Nifty 50 ─────────────────────────────
def fetch_closes(symbol: str, first: date) -> dict:
    """{date: close} from `first` to today. The only place daily closes come from Yahoo."""
    hist = yf.Ticker(symbol).history(start=first.isoformat(), interval="1d", auto_adjust=False, timeout=QUOTE_TIMEOUT)
    return {stamp.date(): float(close) for stamp, close in hist["Close"].dropna().items()} if len(hist) else {}


def performance(user_id: int) -> dict:
    """Account value at each day's close since the start (or the last restart), and the Nifty 50's
    return over the same days. Both start at 0% at the close before the first day."""
    account, orders = load(user_id)
    started = _moment(account["started_at"]).astimezone(IST)
    first = started.date()
    start = account["starting_cash_paise"]
    symbols = sorted({o["symbol"] for o in orders})
    lookback = first - timedelta(days=10)
    closes = {key[0]: value for key, value in
              _fetch_all(fetch_closes, [(s, lookback) for s in (NIFTY, *symbols)], _closes, CLOSES_SECONDS).items()}
    base = {"started_at": _stamp(started), "starting_cash": rupees(start), "note": VIRTUAL_NOTE}
    nifty = closes.get(NIFTY) or {}
    before = [d for d in nifty if d < first]
    if not before:
        return {**base, "status": "unavailable", "points": [], "partial": False}
    base_day = max(before)
    points = [{"date": base_day.isoformat(), "value": rupees(start), "return_pct": 0.0, "nifty_pct": 0.0}]
    partial = any(s not in closes for s in symbols)
    for day in sorted(d for d in nifty if d >= first):
        until = _midnight(day + timedelta(days=1))
        positions, flow, _, _ = replay(orders, until=until)
        value = start + flow
        for symbol, p in positions.items():
            if p["qty"] <= 0:
                continue
            series = closes.get(symbol) or {}
            known = [d for d in series if d <= day]
            if known:                      # that day's close, or the latest before it
                close = _round(series[max(known)] * 100)
            else:                          # no close from Yahoo: the last price paid
                close = _last_fill([o for o in orders if _moment(o["created_at"]) < until], symbol)
            value += p["qty"] * close
        points.append({"date": day.isoformat(), "value": rupees(value),
                       "return_pct": round((value - start) / start * 100, 2),
                       "nifty_pct": round((nifty[day] / nifty[base_day] - 1) * 100, 2)})
    return {**base, "status": "ok", "points": points, "partial": partial}


# ─── AI coach ─────────────────────────────────────────────────────
def _coach_facts(view: dict, orders: list) -> dict:
    traded = sum(o["qty"] * o["price_paise"] for o in orders)
    sells = [o for o in orders if o["side"] == "SELL"]
    per_day = {}
    for o in orders:
        day = _moment(o["created_at"]).astimezone(IST).date()
        per_day[day] = per_day.get(day, 0) + 1
    top = max((h["weight_pct"] for h in view["holdings"]), default=0.0)
    return {"orders": len(orders), "buys": len(orders) - len(sells), "sells": len(sells),
            "shares_traded": len({o["symbol"] for o in orders}), "most_orders_in_a_day": max(per_day.values()),
            "charges_pct_of_traded": round(sum(o["charges_paise"] for o in orders) / traded * 100, 2) if traded else 0,
            "largest_holding_pct": top, "cash_pct": round(view["cash"] / view["total_value"] * 100, 1),
            "holdings": [{k: h[k] for k in ("symbol", "name", "qty", "avg_price", "price", "pnl_pct", "weight_pct")}
                         for h in view["holdings"][:10]],
            "realised_pnl": view["realised_pnl"], "unrealised_pnl": view["unrealised_pnl"],
            "charges_paid": view["charges_paid"], "return_pct": view["return_pct"]}


def coach_lessons(facts: dict) -> list:
    """Learn lessons that fit what the trades show (at most three, only ones that exist)."""
    picks = []
    if facts["largest_holding_pct"] >= 40 or (facts["holdings"] and len(facts["holdings"]) <= 2 and facts["cash_pct"] < 50):
        picks.append("risk")
    if facts["most_orders_in_a_day"] >= 4 or facts["charges_pct_of_traded"] >= 0.5 or facts["orders"] >= 15:
        picks.append("how-nse-works")
    if facts["sells"]:
        picks.append("capital-gains")
    if facts["return_pct"] < 0:
        picks.append("index-funds")
    picks.append("shares")
    lessons = []
    for lesson_id in dict.fromkeys(picks):
        lesson = learn.get_lesson(lesson_id)
        if lesson:
            lessons.append({"id": lesson["id"], "title": lesson["title"]})
    return lessons[:3]


def _facts_text(f: dict) -> str:
    """The facts as labelled sentences: bare numbers like 0.2 were misread as 20%."""
    rs = lambda v: inr(_round(v * 100)) if v >= 0 else "-" + inr(_round(-v * 100))
    lines = [
        f"- Orders: {f['orders']} ({f['buys']} buys, {f['sells']} sells) in {f['shares_traded']} different shares; "
        f"the most orders on one day: {f['most_orders_in_a_day']}.",
        f"- Charges paid: {rs(f['charges_paid'])}, which is {f['charges_pct_of_traded']}% of the total value traded.",
        f"- Cash is {f['cash_pct']}% of the account. The largest holding is {f['largest_holding_pct']}% of the account.",
        f"- Profit or loss: realised {rs(f['realised_pnl'])}, unrealised {rs(f['unrealised_pnl'])}; "
        f"total return since the start {f['return_pct']}% (charges included).",
    ]
    for h in f["holdings"]:
        lines.append(f"- Holding {h['symbol']} ({h['name']}): {h['qty']} shares, average buy price {rs(h['avg_price'])}, "
                     f"now {rs(h['price'])}, profit or loss {h['pnl_pct']}%, {h['weight_pct']}% of the account.")
    return "\n".join(lines)


def _coach_prompt(facts: dict, lessons: list) -> str:
    titles = "; ".join(f'"{l["title"]}"' for l in lessons) or "none"
    return (
        "You are a friendly coach for a beginner who is practising stock trading in India with a paper-trading "
        "account (virtual money, starting with ₹10,00,000). Review their practice trades from the facts below.\n"
        "Rules: be educational, warm and specific to the numbers. Explain common beginner mistakes gently where "
        "the facts show them, for example putting most of the money in one share, trading so often that charges "
        "add up, selling winners quickly or holding on to losers. Never tell them to buy, sell or hold any "
        "particular share and never predict prices. Percentages are exactly as written: 0.2% is a fifth of one "
        "percent, not 20%. Plain English, under 180 words, in three short parts that start with these labels on "
        "their own lines: What went well, What to watch, One habit to try. "
        f"Where it fits, point them to these FinMate lessons by title: {titles}.\n"
        f"Facts:\n{_facts_text(facts)}"
    )


def coach(user_id: int) -> dict:
    view = snapshot(user_id)
    account, orders = load(user_id)
    if not orders:
        raise PaperError(422, "Place a few practice trades first, then ask the coach to review them.")
    fingerprint = (account["started_at"], len(orders), orders[-1]["id"])
    with _lock:
        hit = _coach.get(user_id)
    if hit and hit[0] == fingerprint and clock.monotonic() - hit[1]["_t"] < COACH_SECONDS:
        return {k: v for k, v in hit[1].items() if k != "_t"}
    facts = _coach_facts(view, orders)
    lessons = coach_lessons(facts)
    try:
        text = complete([{"role": "user", "content": _coach_prompt(facts, lessons)}],
                        max_tokens=700, temperature=0.4, timeout=25)
    except AINotConfigured:
        raise PaperError(503, "The AI coach is switched off: the server has no GROQ_API_KEY.")
    except Exception:
        logger.warning("Paper trading coach failed", exc_info=True)
        raise PaperError(503, "The AI coach isn't responding right now. Please try again in a minute.")
    text = text.strip()
    if not text:
        raise PaperError(503, "The AI coach isn't responding right now. Please try again in a minute.")
    review = {"text": text, "lessons": lessons, "at": _stamp(now_ist()), "note": EDU_NOTE}
    with _lock:
        _coach[user_id] = (fingerprint, {**review, "_t": clock.monotonic()})
    return review
