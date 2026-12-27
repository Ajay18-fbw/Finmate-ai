"""Paper trading: practise buying and selling with virtual money, in any market, at any time.

Virtual only. There is no broker, payment or real-money integration, and there never will be.

The rules
- Every account starts with ₹10,00,000 of virtual cash. Starting over deletes the orders and
  resets the cash.
- Anything Yahoo Finance prices can be traded except indices (nobody can buy an index itself,
  only a fund that follows it): Indian and world shares, ETFs and mutual funds, crypto, forex
  pairs, and commodities priced from futures.
- The account stays in rupees. A price in another currency is converted at Yahoo's live exchange
  rate, so currency moves show up in the profit and loss, as they would for an Indian investor.
- Every order is a market order at Yahoo's latest price, fetched by the server when the order is
  placed. A price sent by the browser is never used.
- Orders are accepted at any time, so people can practise whenever suits them. When the asset's
  market is closed, the order fills at the last price and is marked "after hours"; a real order
  would wait for the market to open and could fill at a different price.
- Indian shares trade in whole shares. Everything else can be bought in parts (see KINDS).
- Charges are rough estimates of what an Indian investor pays for each kind of asset (see
  charges()). They come out of the virtual cash, so beginners see what trading really costs.

Money is kept in whole paise and quantities in hundred-millionths, so balances add up exactly.
Holdings are worked out from the orders with the average cost method: selling part of a holding
keeps its average buy price.
"""
import logging
import re
import threading
import time as clock
from concurrent.futures import ThreadPoolExecutor, wait as wait_for
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal, InvalidOperation

import pytz
import yfinance as yf

import learn
from ai_client import AILimitReached, AINotConfigured, complete
from auth import USE_POSTGRES, get_db

logger = logging.getLogger(__name__)

IST = pytz.timezone("Asia/Kolkata")
STARTING_CASH = 10_00_000 * 100           # paise: ₹10,00,000
UNIT = 10 ** 8                            # quantities are stored in hundred-millionths
MAX_QTY = 10 ** 9                         # in one order
MIN_ORDER = 100                           # paise: an order must be worth at least ₹1
OPEN_AT, CLOSE_AT = time(9, 15), time(15, 30)
HOLIDAY_GRACE = time(9, 45)               # no Nifty price from today by then: NSE is probably closed
SYMBOL = re.compile(r"[A-Z0-9^][A-Z0-9.&=^-]{0,24}")   # RELIANCE.NS, AAPL, BTC-USD, EURINR=X, GC=F
NIFTY = "^NSEI"
LIVE_SECONDS = 3600                       # no trade for this long: the market counts as closed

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
INDEX_MESSAGE = ("You can't buy an index itself, only a fund that follows it. Try an index ETF instead, "
                 "for example NIFTYBEES.NS for the Nifty 50 or SPY for the S&P 500.")

# How each kind of asset is traded here. `decimals` is how finely the quantity can be split.
KINDS = {
    "india":     {"name": "Indian shares", "tag": "India", "decimals": 0, "example": "10"},
    "world":     {"name": "world shares", "tag": "World", "decimals": 4, "example": "2.5"},
    "fund":      {"name": "mutual funds", "tag": "Mutual fund", "decimals": 3, "example": "10.125"},
    "crypto":    {"name": "crypto", "tag": "Crypto", "decimals": 8, "example": "0.0015"},
    "forex":     {"name": "forex", "tag": "Forex", "decimals": 2, "example": "100.50"},
    "commodity": {"name": "commodities", "tag": "Commodity", "decimals": 3, "example": "0.5"},
}

# A few words on each market, shown with its price.
ABOUT = {
    "india": "Indian shares trade on NSE and BSE from 9:15 AM to 3:30 PM IST, Monday to Friday, "
             "in whole shares.",
    "world": "Indians can invest abroad under RBI's Liberalised Remittance Scheme, up to $250,000 a year, "
             "usually through an app that buys in dollars. Your rupees are converted, so the exchange rate "
             "adds to or cuts your return.",
    "fund": "A mutual fund pools many people's money into one portfolio. Its price, the NAV, is set once a "
            "day after the market closes.",
    "crypto": "Crypto trades all day, every day, and its price can swing sharply. In India, crypto gains "
              "are taxed at a flat 30%, and losses can't be set off against other income.",
    "forex": "A forex price is what one currency costs in another. Indian residents may trade currency "
             "pairs only on Indian exchanges such as NSE and BSE, and RBI keeps an alert list of "
             "unauthorised forex trading apps.",
    "commodity": "Prices come from futures contracts, such as gold on COMEX, in dollars and converted to "
                 "rupees. In India, commodities trade on MCX. Here you simply hold the price: no leverage, "
                 "lot sizes or expiry dates.",
}

# Yahoo prices some shares in the currency's smaller unit: pence, cents, agorot.
MINOR_UNITS = {"GBp": ("GBP", 100), "GBX": ("GBP", 100), "ZAc": ("ZAR", 100), "ILA": ("ILS", 100)}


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


def _aware(value):
    """A time from Yahoo (pandas Timestamp, epoch seconds or datetime) as an aware datetime."""
    if hasattr(value, "to_pydatetime"):
        value = value.to_pydatetime()
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return datetime.fromtimestamp(value, timezone.utc)
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    return None


def _midnight(day: date) -> datetime:
    return IST.localize(datetime.combine(day, time()))


def _when(moment: datetime) -> str:
    """Fri 18 Dec, 3:30 PM IST"""
    m = moment.astimezone(IST)
    return f"{m:%a} {m.day} {m:%b}, {m.hour % 12 or 12}:{m:%M} {'AM' if m.hour < 12 else 'PM'} IST"


def rupees(paise) -> float:
    return round(paise / 100, 2)


def _per_unit(paise: float) -> float:
    """A price for one share or unit, in rupees: kept to six decimals for very cheap coins."""
    return round(paise / 100, 6) + 0.0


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


def qty_out(units: int):
    """A stored quantity for the API: a whole number when it is one."""
    return units // UNIT if units % UNIT == 0 else units / UNIT


def _num(units: int) -> str:
    """A quantity as text: 1,000 or 0.0015."""
    q = qty_out(units)
    return f"{q:,}" if isinstance(q, int) else f"{q:,.8f}".rstrip("0").rstrip(".")


def amount(units: int, unit: str) -> str:
    """10 shares, 1 share, 0.0015 BTC, 100.5 EUR."""
    text = _num(units)
    if unit in ("share", "unit"):
        return f"{text} {unit}{'' if units == UNIT else 's'}"
    return f"{text} {unit}"


def value_of(units: int, unit_paise: float) -> int:
    """What `units` are worth, in whole paise, at `unit_paise` for one share or unit."""
    return _round(units * unit_paise / UNIT)


# ─── Checking what the user sent ──────────────────────────────────
def clean_symbol(raw) -> str:
    symbol = str(raw or "").strip().upper()
    if not symbol:
        raise PaperError(422, "Pick something to trade, for example RELIANCE.NS, AAPL or BTC-USD.")
    if symbol.startswith("^"):
        raise PaperError(422, INDEX_MESSAGE)
    if not SYMBOL.fullmatch(symbol):
        raise PaperError(422, "That doesn't look like a symbol. Search for a name, or use a symbol such as "
                              "RELIANCE.NS, AAPL, BTC-USD, EURINR=X or GC=F.")
    return symbol


def clean_side(raw) -> str:
    side = str(raw or "").strip().upper()
    if side not in ("BUY", "SELL"):
        raise PaperError(422, "Choose whether to buy or sell.")
    return side


def clean_qty(raw) -> Decimal:
    """A positive quantity with at most 8 decimal places. Whether this asset can be split that
    finely is checked once its kind is known (units_for)."""
    qty = None
    if isinstance(raw, bool):
        qty = None
    elif isinstance(raw, int):
        qty = Decimal(raw)
    elif isinstance(raw, float):
        qty = Decimal(repr(raw)) if raw == raw and abs(raw) != float("inf") else None
    elif isinstance(raw, str) and raw.strip().isascii() and re.fullmatch(r"-?(\d+(\.\d*)?|\.\d+)", raw.strip()):
        try:
            qty = Decimal(raw.strip())
        except InvalidOperation:
            qty = None
    if qty is None:
        raise PaperError(422, "Quantity should be a number, like 10 or 0.5.")
    if qty <= 0:
        raise PaperError(422, "Quantity should be more than 0.")
    if qty > MAX_QTY:
        raise PaperError(422, f"One order can be for at most {MAX_QTY:,}.")
    if qty != qty.quantize(Decimal(1).scaleb(-8)):
        raise PaperError(422, "Quantity can have at most 8 decimal places.")
    return qty


def units_for(qty: Decimal, kind: str) -> int:
    """The quantity in hundred-millionths, once it is known to suit this kind of asset."""
    k = KINDS[kind]
    if qty != qty.quantize(Decimal(1).scaleb(-k["decimals"])):
        if not k["decimals"]:
            raise PaperError(422, "Indian shares trade in whole shares. Enter a whole number, like 10.")
        raise PaperError(422, f"Use at most {k['decimals']} decimal places for {k['name']}, like {k['example']}.")
    return int(qty * UNIT)


# ─── Kinds of asset ───────────────────────────────────────────────
def _guess_type(symbol: str) -> str:
    """Yahoo's instrumentType from the symbol's shape, for when Yahoo leaves it out."""
    if symbol.startswith("^"):
        return "INDEX"
    if symbol.endswith("=X"):
        return "CURRENCY"
    if symbol.endswith("=F"):
        return "FUTURE"
    if re.fullmatch(r"[A-Z0-9]+-(USD|INR|EUR|USDT|BTC)", symbol):
        return "CRYPTOCURRENCY"
    return "EQUITY"


def kind_of(symbol: str, typ: str | None, currency: str | None):
    """india, world, fund, crypto, forex or commodity; None when it can't be traded here."""
    typ = typ or _guess_type(symbol)
    if typ in ("EQUITY", "ETF"):
        return "india" if symbol.endswith((".NS", ".BO")) else "world"
    if typ == "MUTUALFUND":
        return "fund" if (currency or "INR") == "INR" else "world"
    return {"CRYPTOCURRENCY": "crypto", "CURRENCY": "forex", "FUTURE": "commodity"}.get(typ)


def unit_of(symbol: str, kind: str) -> str:
    """What one of these is called: share, unit, BTC (from BTC-USD), EUR (from EURINR=X)."""
    if kind in ("india", "world"):
        return "share"
    if kind == "crypto":
        return symbol.split("-")[0]
    if kind == "forex":
        pair = symbol[:-2]
        return pair[:3] if len(pair) == 6 else "USD"      # INR=X and JPY=X are priced per US dollar
    return "unit"


def tag_of(symbol: str, kind: str, exchange: str | None = None) -> str:
    """A short label for lists: NSE, BSE, NasdaqGS, Crypto, Forex..."""
    if kind == "india":
        return "NSE" if symbol.endswith(".NS") else "BSE"
    if kind == "world" and exchange:
        return exchange
    return KINDS[kind]["tag"]


def currency_of(code: str | None):
    """(major currency, divisor): GBp, pence, is (GBP, 100)."""
    code = code or "INR"
    return MINOR_UNITS.get(code, (code.upper(), 1))


def fx_symbol(code: str | None):
    """Yahoo's symbol for the rupee price of this currency, or None for rupees."""
    major, _ = currency_of(code)
    return None if major == "INR" else f"{major}INR=X"


def convert(quote: dict, fx) -> tuple:
    """(price now, previous close) of one share or unit in paise, or (None, None) when the
    exchange rate is missing. `fx` is the currency's rupee quote (None for rupees)."""
    _, divisor = currency_of(quote.get("currency"))
    if fx_symbol(quote.get("currency")) and not fx:
        return None, None
    rate = fx["price"] if fx else 1.0
    rate_prev = (fx.get("prev_close") or rate) if fx else 1.0
    price = quote["price"] / divisor * rate * 100
    prev = quote["prev_close"] / divisor * rate_prev * 100 if quote.get("prev_close") else None
    return price, prev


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


def market_status(symbol: str, kind: str, quote: dict, now: datetime) -> dict:
    """Whether this asset's market is open now. When it isn't, orders still go through, at
    the last price, and the message says so."""
    at = quote.get("at")
    last = (f"Orders fill at the last price, from {_when(at)}. A real order would wait for the market "
            "to open and could fill at a different price.") if at else "Orders fill at the last price."
    if kind == "india":
        state = market_state(now)
        if not state["open"]:
            return {"open": False, "message": f"{state['message']} {last}"}
        if not at or at.astimezone(IST).date() < now.date():
            return {"open": False, "message": f"There's no price for {symbol} from today yet: NSE may be closed "
                                              f"for a holiday, or it hasn't traded today. {last}"}
        return {"open": True, "message": state["message"]}
    if kind == "fund":
        when = f", from {_when(at)}" if at else ""
        return {"open": True, "message": f"Mutual funds are priced once a day. Orders here fill at the latest "
                                         f"price{when}; a real order gets the next one, set after the market closes."}
    fresh = bool(at) and (now - at).total_seconds() <= LIVE_SECONDS
    period = quote.get("period")
    in_hours = not period or period[0] <= now <= period[1]
    if kind == "crypto":
        if fresh:
            return {"open": True, "message": "Crypto trades 24 hours a day, every day."}
        return {"open": False, "message": f"There's no fresh price for {symbol} right now. {last}"}
    if fresh and in_hours:
        return {"open": True, "message": "The market is open, so the price is live."}
    return {"open": False, "message": f"This market is closed now. {last}"}


# ─── Charges ──────────────────────────────────────────────────────
# Rough estimates of what an Indian investor pays. Real brokers and apps differ.
GST_RATE = 0.18
# Indian shares: delivery trades (bought to hold) at a typical discount broker.
BROKERAGE_RATE, BROKERAGE_CAP = 0.001, 2000   # 0.1% of the order, at most ₹20
STT_RATE = 0.001                              # Securities Transaction Tax, on buys and sells
EXCHANGE_RATE = 0.0000307                     # NSE transaction charge
SEBI_RATE = 0.000001                          # ₹10 a crore
STAMP_RATE = 0.00015                          # on buys only
DP_CHARGE = 2000                              # depository charge, ₹20 a sell
# World shares, bought from India through an overseas investing app.
WORLD_BROKERAGE_RATE = 0.0025
CONVERSION_RATE = 0.01                        # markup for changing rupees to the share's currency and back
# Indian mutual funds (direct plans).
FUND_STAMP_RATE = 0.00005                     # on purchases
# Crypto exchanges in India.
CRYPTO_FEE_RATE = 0.002
# Forex.
SPREAD_RATE = 0.0005
# Commodities (futures on MCX, simplified).
COMMODITY_BROKERAGE_RATE, COMMODITY_BROKERAGE_CAP = 0.0003, 2000
CTT_RATE = 0.0001                             # Commodity Transaction Tax, on sells


def _india_charges(side: str, value: int) -> list:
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
    return items


def charges(kind: str, side: str, value: int) -> dict:
    """Estimated charges, in paise, for an order worth `value` paise."""
    if kind == "india":
        items = _india_charges(side, value)
    elif kind == "world":
        brokerage = _round(value * WORLD_BROKERAGE_RATE)
        items = [("brokerage", "Brokerage", brokerage, "0.25% of the order, a typical overseas investing app"),
                 ("conversion", "Currency conversion", _round(value * CONVERSION_RATE),
                  "about 1%, the markup for changing rupees to the share's currency and back"),
                 ("gst", "GST", _round(brokerage * GST_RATE), "18% on brokerage")]
    elif kind == "fund":
        if side == "BUY":
            items = [("stamp", "Stamp duty", _round(value * FUND_STAMP_RATE), "0.005%, on purchases")]
        else:
            items = [("none", "No charges", 0, "Direct plans usually cost nothing to redeem, though some "
                                               "charge an exit load if you sell early")]
    elif kind == "crypto":
        fee = _round(value * CRYPTO_FEE_RATE)
        items = [("fee", "Exchange fee", fee, "about 0.2% at Indian crypto exchanges"),
                 ("gst", "GST", _round(fee * GST_RATE), "18% on the fee")]
    elif kind == "forex":
        items = [("spread", "Spread", _round(value * SPREAD_RATE),
                  "about 0.05%: the gap between the buying and selling price")]
    else:                                  # commodity
        brokerage = min(COMMODITY_BROKERAGE_CAP, _round(value * COMMODITY_BROKERAGE_RATE))
        items = [("brokerage", "Brokerage", brokerage, "0.03% of the order, at most ₹20")]
        if side == "SELL":
            items.append(("ctt", "Commodity Transaction Tax", _round(value * CTT_RATE), "0.01%, on sells"))
        items.append(("gst", "GST", _round(brokerage * GST_RATE), "18% on brokerage"))
    return {"total": sum(a for _, _, a, _ in items),
            "items": [{"key": k, "label": label, "amount": a, "rule": rule} for k, label, a, rule in items]}


def _charges_view(kind: str, side: str, value: int) -> dict:
    c = charges(kind, side, value)
    return {"total": rupees(c["total"]), "items": [{**i, "amount": rupees(i["amount"])} for i in c["items"]]}


def max_affordable(unit_paise: float, cash: int, kind: str) -> int:
    """The most units (in hundred-millionths) that `cash` paise pays for, charges included, in
    steps this kind of asset allows."""
    step = 10 ** (8 - KINDS[kind]["decimals"])
    low, high = 0, min(MAX_QTY * UNIT, int(cash * UNIT / unit_paise)) // step
    while low < high:                      # the cost only grows with the quantity: binary search
        mid = (low + high + 1) // 2
        value = value_of(mid * step, unit_paise)
        if value + charges(kind, "BUY", value)["total"] <= cash:
            low = mid
        else:
            high = mid - 1
    return low * step


# ─── Prices from Yahoo ────────────────────────────────────────────
def _number(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and number > 0 else None


def fetch_quote(symbol: str):
    """Yahoo's latest price for one symbol, or None when Yahoo has no price for it.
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
    at = _aware(meta.get("regularMarketTime"))
    if at is None and closes is not None and len(closes):
        at = closes.index[-1].to_pydatetime()
    session = at.date() if at else None   # in the exchange's own time zone, like the daily rows
    prev = None
    if closes is not None:
        for stamp, close in zip(reversed(list(closes.index)), reversed(list(closes.values))):
            if session is None or stamp.date() < session:
                prev = _number(close)
                break
    regular = (meta.get("currentTradingPeriod") or {}).get("regular") or {}
    start, end = _aware(regular.get("start")), _aware(regular.get("end"))
    return {"price": price, "prev_close": prev, "at": at, "period": (start, end) if start and end else None,
            "name": meta.get("longName") or meta.get("shortName") or symbol,
            "currency": meta.get("currency"), "type": meta.get("instrumentType"),
            "exchange": meta.get("fullExchangeName") or meta.get("exchangeName")}


def session_start(quote: dict):
    """When the session of the latest price began: the trading day's opening time if Yahoo
    gives it, otherwise midnight of that day in the exchange's time zone."""
    at = quote.get("at")
    if not at:
        return None
    period = quote.get("period")
    if period and period[0] <= at <= period[1] + timedelta(hours=1):
        return period[0]
    return at.replace(hour=0, minute=0, second=0, microsecond=0)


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
    """One symbol's quote (None when Yahoo doesn't know it). PaperError 503 when Yahoo fails."""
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


def priced(symbol: str, max_age: float, now: datetime) -> dict:
    """Everything an order needs about one symbol: its kind, its price in its own currency and in
    rupees, and whether its market is open. PaperError 422 when it can't be traded here."""
    quote = get_quote(symbol, max_age)
    if not quote:
        raise PaperError(422, f"We couldn't find a price for {symbol}. Check the symbol: Indian shares end in .NS "
                              "or .BO (RELIANCE.NS), crypto looks like BTC-USD, forex like EURINR=X, and gold is GC=F. "
                              "If the symbol is right, Yahoo Finance may be down, so try again in a minute.")
    typ = quote.get("type") or _guess_type(symbol)
    if typ == "INDEX":
        raise PaperError(422, INDEX_MESSAGE)
    kind = kind_of(symbol, typ, quote.get("currency"))
    if not kind:
        raise PaperError(422, f"{symbol} can't be traded here. You can practise with shares, ETFs, mutual funds, "
                              "crypto, forex and commodities.")
    major, divisor = currency_of(quote.get("currency"))
    fx = None
    if fx_symbol(quote.get("currency")):
        fx = get_quote(fx_symbol(quote.get("currency")))
        if not fx:
            raise PaperError(422, f"{symbol} is priced in {major}, and we can't convert {major} to rupees right now. "
                                  "Please try again later.")
    unit_paise, prev_paise = convert(quote, fx)
    prev = quote.get("prev_close")
    return {"symbol": symbol, "name": quote.get("name") or symbol, "kind": kind,
            "tag": tag_of(symbol, kind, quote.get("exchange")), "unit": unit_of(symbol, kind),
            "decimals": KINDS[kind]["decimals"], "currency": quote.get("currency") or "INR", "major": major,
            "price": quote["price"], "native_price": quote["price"] / divisor,
            "change_pct": round((quote["price"] - prev) / prev * 100, 2) if prev else None,
            "fx_rate": fx["price"] if fx else 1.0, "unit_paise": unit_paise, "at": quote.get("at"),
            "status": market_status(symbol, kind, quote, now)}


# ─── Tables ───────────────────────────────────────────────────────
ORDER_COLUMNS = ("id, user_id, symbol, name, kind, currency, side, qty_units, price, fx_rate, value_paise, "
                 "charges_paise, after_hours, created_at")


def _create_orders(c):
    when = "TIMESTAMPTZ" if USE_POSTGRES else "TEXT"
    key = "SERIAL PRIMARY KEY" if USE_POSTGRES else "INTEGER PRIMARY KEY AUTOINCREMENT"
    real = "DOUBLE PRECISION" if USE_POSTGRES else "REAL"
    c.execute(f"""
        CREATE TABLE IF NOT EXISTS paper_orders (
            id            {key},
            user_id       INTEGER  NOT NULL REFERENCES users(id),
            symbol        TEXT     NOT NULL,
            name          TEXT     NOT NULL,
            kind          TEXT     NOT NULL,
            currency      TEXT     NOT NULL,
            side          TEXT     NOT NULL CHECK (side IN ('BUY', 'SELL')),
            qty_units     BIGINT   NOT NULL CHECK (qty_units > 0),
            price         {real}   NOT NULL CHECK (price > 0),
            fx_rate       {real}   NOT NULL CHECK (fx_rate > 0),
            value_paise   BIGINT   NOT NULL CHECK (value_paise > 0),
            charges_paise BIGINT   NOT NULL CHECK (charges_paise >= 0),
            after_hours   SMALLINT NOT NULL DEFAULT 0,
            created_at    {when}   NOT NULL
        )
    """)
    c.execute("CREATE INDEX IF NOT EXISTS paper_orders_user ON paper_orders (user_id, id)")


def _upgrade_orders(c):
    """The first version of paper_orders (Indian shares only: whole-share qty, price_paise) was
    never released, but a development database may have one. Copy its orders across."""
    c.execute("SELECT * FROM paper_orders LIMIT 0")
    if "price_paise" not in [d[0] for d in c.description]:
        return
    logger.info("Paper trading: upgrading paper_orders to the multi-market version")
    c.execute("DROP INDEX IF EXISTS paper_orders_user")
    c.execute("ALTER TABLE paper_orders RENAME TO paper_orders_v1")
    _create_orders(c)
    c.execute(f"""
        INSERT INTO paper_orders ({ORDER_COLUMNS})
        SELECT id, user_id, symbol, name, 'india', 'INR', side, CAST(qty AS BIGINT) * {UNIT}, price_paise / 100.0, 1,
               qty * price_paise, charges_paise, 0, created_at
        FROM paper_orders_v1
    """)
    c.execute("DROP TABLE paper_orders_v1")
    if USE_POSTGRES:                       # copied ids: move the id sequence past them
        c.execute("SELECT setval(pg_get_serial_sequence('paper_orders', 'id'), "
                  "COALESCE((SELECT MAX(id) FROM paper_orders), 0) + 1, false)")


def init_tables():
    """New tables only: nothing existing is changed, so current users' data is untouched."""
    conn = get_db()
    try:
        c = conn.cursor()
        when = "TIMESTAMPTZ" if USE_POSTGRES else "TEXT"
        c.execute(f"""
            CREATE TABLE IF NOT EXISTS paper_accounts (
                user_id             INTEGER PRIMARY KEY REFERENCES users(id),
                cash_paise          BIGINT  NOT NULL CHECK (cash_paise >= 0),
                starting_cash_paise BIGINT  NOT NULL CHECK (starting_cash_paise > 0),
                created_at          {when}  NOT NULL,
                started_at          {when}  NOT NULL
            )
        """)
        _create_orders(c)
        _upgrade_orders(c)
        conn.commit()
    except Exception:
        conn.rollback()
        raise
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
    c.execute(_sql(f"SELECT {ORDER_COLUMNS} FROM paper_orders WHERE user_id = ? ORDER BY id"), (user_id,))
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
    Returns ({symbol: {"units", "basis", "native", "name", "kind", "currency"}}, cash change,
    realised P&L, charges). Money is in paise; `native` is the cost in the asset's own currency."""
    positions, flow, realised, paid = {}, 0, 0, 0
    for o in orders:
        if until is not None and _moment(o["created_at"]) >= until:
            continue
        p = positions.setdefault(o["symbol"], {"units": 0, "basis": 0, "native": 0.0})
        p.update(name=o["name"], kind=o["kind"], currency=o["currency"])
        units, value = o["qty_units"], o["value_paise"]
        paid += o["charges_paise"]
        if o["side"] == "BUY":
            p["units"] += units
            p["basis"] += value
            p["native"] += units / UNIT * o["price"]
            flow -= value + o["charges_paise"]
        else:
            if units >= p["units"]:
                removed, native = p["basis"], p["native"]
            else:
                removed = (p["basis"] * units + p["units"] // 2) // p["units"]
                native = p["native"] * units / p["units"]
            realised += value - removed
            p["units"] -= units
            p["basis"] -= removed
            p["native"] -= native
            flow += value - o["charges_paise"]
    return positions, flow, realised, paid


def _last_fill(orders: list, symbol: str) -> float:
    """The last price paid for one share or unit, in paise."""
    o = next(o for o in reversed(orders) if o["symbol"] == symbol)
    return o["value_paise"] * UNIT / o["qty_units"]


def snapshot(user_id: int) -> dict:
    """Everything the account page needs, valued at the latest prices."""
    account, orders = load(user_id)
    now = now_ist()
    start = account["starting_cash_paise"]
    cash = account["cash_paise"]
    positions, _, realised, paid = replay(orders)
    held = {s: p for s, p in positions.items() if p["units"] > 0}

    # Prices for everything held now or traded in the last week (enough to value the day's
    # change), and the exchange rates to turn them into rupees.
    week_ago = now - timedelta(days=7)
    recent = {o["symbol"] for o in orders if _moment(o["created_at"]) >= week_ago}
    currency = {o["symbol"]: o["currency"] for o in orders}
    rates = {fx_symbol(currency[s]) for s in (*held, *recent)} - {None}
    quotes = get_quotes([NIFTY, *held, *recent, *rates])
    nifty = quotes.get(NIFTY)
    last_session = nifty["at"].astimezone(IST).date() if nifty and nifty.get("at") else None

    rows, day_total = [], 0
    for symbol in sorted(set(held) | recent):
        mine = [o for o in orders if o["symbol"] == symbol]
        q = quotes.get(symbol)
        price, prev = convert(q, quotes.get(fx_symbol(currency[symbol]))) if q else (None, None)
        ok = price is not None
        if not ok:                         # no price from Yahoo: the last price paid, and no move today
            price = _last_fill(orders, symbol)
        # The day's change: value now against the value at the previous close, before the
        # latest session. Orders placed during that session count from the price paid.
        began = session_start(q) if q and ok else None
        today = [o for o in mine if began is not None and _moment(o["created_at"]) >= began]
        units_before = _held(mine, symbol) - _held(today, symbol)
        net_today = sum((o["value_paise"] if o["side"] == "BUY" else -o["value_paise"]) for o in today)
        day_total -= sum(o["charges_paise"] for o in today)
        p = held.get(symbol)
        units = p["units"] if p else 0
        value = value_of(units, price)
        before = value_of(units_before, prev if prev is not None else price)
        day = value - before - net_today
        day_total += day
        if not p:
            continue
        kind = p["kind"]
        base = before + max(0, net_today)
        status = market_status(symbol, kind, q, now) if q else {"open": False, "message": ""}
        rows.append({"symbol": symbol, "name": p["name"], "kind": kind,
                     "tag": tag_of(symbol, kind, q.get("exchange") if q else None), "unit": unit_of(symbol, kind),
                     "currency": currency_of(p["currency"])[0], "qty": qty_out(units), "price_ok": ok,
                     "price": _per_unit(price), "native_price": q["price"] / currency_of(p["currency"])[1] if ok else None,
                     "avg_price": _per_unit(p["basis"] * UNIT / units),
                     "avg_native": p["native"] / (units / UNIT) / currency_of(p["currency"])[1],
                     "invested": rupees(p["basis"]), "value": value, "pnl": rupees(value - p["basis"]),
                     "pnl_pct": round((value - p["basis"]) / p["basis"] * 100, 2) if p["basis"] else 0.0,
                     "day_change": rupees(day), "day_change_pct": round(day / base * 100, 2) + 0.0 if base else 0.0,
                     "session_date": q["at"].date().isoformat() if q and q.get("at") else None,
                     "open": status["open"]})

    holdings_value = sum(r["value"] for r in rows)
    invested = sum(held[r["symbol"]]["basis"] for r in rows)
    total = cash + holdings_value
    value_before = total - day_total       # the account at the last closes, before the latest moves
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
        "session_date": (last_session or now.date()).isoformat(), "prices_ok": all(r["price_ok"] for r in rows),
        "live": any(r["open"] for r in rows), "order_count": len(orders),
        "market": market_state(now, last_session), "note": VIRTUAL_NOTE,
    }


def _order_view(o: dict) -> dict:
    units, value, fee = o["qty_units"], o["value_paise"], o["charges_paise"]
    major, divisor = currency_of(o["currency"])
    return {"id": o["id"], "symbol": o["symbol"], "name": o["name"], "kind": o["kind"],
            "tag": tag_of(o["symbol"], o["kind"]), "unit": unit_of(o["symbol"], o["kind"]), "side": o["side"],
            "qty": qty_out(units), "currency": major, "price": o["price"] / divisor, "fx_rate": o["fx_rate"],
            "price_inr": _per_unit(value * UNIT / units), "value": rupees(value), "charges": rupees(fee),
            "total": rupees(value + fee if o["side"] == "BUY" else value - fee),
            "after_hours": bool(o["after_hours"]), "created_at": _stamp(_moment(o["created_at"]))}


def order_list(user_id: int) -> list:
    _, orders = load(user_id)
    return [_order_view(o) for o in reversed(orders[-ORDERS_SHOWN:])]


# ─── Quotes, orders and starting over ─────────────────────────────
def _problem(side: str, a: dict, units: int, value: int, fee: int, cash: int, held: int):
    """Why this order can't go through (too small, not enough cash, not enough held), or None."""
    symbol, unit = a["symbol"], a["unit"]
    if value < MIN_ORDER:
        return "This order is worth less than ₹1. Enter a larger quantity."
    if side == "BUY" and value + fee > cash:
        most = max_affordable(a["unit_paise"], cash, a["kind"])
        return (f"Not enough virtual cash. This order needs {inr(value + fee)}, including {inr(fee)} of charges, "
                f"and you have {inr(cash)}." + (f" You can afford up to {amount(most, unit)}." if most else ""))
    if side == "SELL" and units > held:
        if not held:
            what = f"{symbol} shares" if unit == "share" else symbol
            return f"You don't own any {what}, so there's nothing to sell."
        if unit == "share":
            own = f"{_num(held)} {symbol} share{'' if held == UNIT else 's'}"
        elif unit == "unit":
            own = f"{amount(held, unit)} of {symbol}"
        else:
            own = f"{_num(held)} {unit} ({symbol})"
        return f"You own {own}, so you can sell at most {_num(held)}."
    if side == "SELL" and cash + value - fee < 0:
        return f"This sale's charges of {inr(fee)} are more than your cash plus the sale. Sell more at once."
    return None


def _held(orders: list, symbol: str) -> int:
    return sum((o["qty_units"] if o["side"] == "BUY" else -o["qty_units"]) for o in orders if o["symbol"] == symbol)


def quote_view(user_id: int, symbol, side, qty) -> dict:
    """The order panel's estimate: price, charges, total, and anything stopping the order."""
    symbol, side, qty = clean_symbol(symbol), clean_side(side), clean_qty(qty)
    a = priced(symbol, QUOTE_SECONDS, now_ist())
    units = units_for(qty, a["kind"])
    account, orders = load(user_id)
    held = _held(orders, symbol)
    cash = account["cash_paise"]
    value = value_of(units, a["unit_paise"])
    fee = charges(a["kind"], side, value)["total"]
    return {"symbol": symbol, "name": a["name"], "kind": a["kind"], "tag": a["tag"], "unit": a["unit"],
            "decimals": a["decimals"], "currency": a["major"], "native_price": a["native_price"],
            "fx_rate": a["fx_rate"], "price": _per_unit(a["unit_paise"]), "change_pct": a["change_pct"],
            "at": _stamp(a["at"]) if a["at"] else None, "status": a["status"], "about": ABOUT[a["kind"]],
            "side": side, "qty": qty_out(units), "value": rupees(value), "charges": _charges_view(a["kind"], side, value),
            "total": rupees(value + fee if side == "BUY" else value - fee), "cash": rupees(cash),
            "held": qty_out(held), "max_qty": qty_out(max_affordable(a["unit_paise"], cash, a["kind"]) if side == "BUY" else held),
            "problem": _problem(side, a, units, value, fee, cash, held), "note": VIRTUAL_NOTE}


def place_order(user_id: int, symbol, side, qty) -> dict:
    """A market order at the server's latest price, at any time: when the market is closed it
    fills at the last price and is marked after hours. Every check runs again inside the
    transaction, so two orders at once can't spend the same cash or sell the same holding."""
    symbol, side, qty = clean_symbol(symbol), clean_side(side), clean_qty(qty)
    now = now_ist()
    a = priced(symbol, ORDER_QUOTE_SECONDS, now)
    units = units_for(qty, a["kind"])
    value = value_of(units, a["unit_paise"])
    fee = charges(a["kind"], side, value)["total"]

    conn = get_db()
    try:
        c = conn.cursor()
        _begin(c)
        _ensure_account(c, user_id)
        cash = _account_row(c, user_id, lock=True)["cash_paise"]
        c.execute(_sql("SELECT COALESCE(SUM(CASE WHEN side = 'BUY' THEN qty_units ELSE -qty_units END), 0) AS held "
                       "FROM paper_orders WHERE user_id = ? AND symbol = ?"), (user_id, symbol))
        held = int(dict(c.fetchone())["held"])
        problem = _problem(side, a, units, value, fee, cash, held)
        if problem:
            raise PaperError(422, problem)
        cash += -(value + fee) if side == "BUY" else value - fee
        order = {"user_id": user_id, "symbol": symbol, "name": a["name"][:120], "kind": a["kind"],
                 "currency": a["currency"], "side": side, "qty_units": units, "price": a["price"],
                 "fx_rate": a["fx_rate"], "value_paise": value, "charges_paise": fee,
                 "after_hours": 0 if a["status"]["open"] else 1, "created_at": _stamp(now)}
        columns = ORDER_COLUMNS.replace("id, ", "", 1)
        insert = f"INSERT INTO paper_orders ({columns}) VALUES ({', '.join('?' * len(order))})"
        row = tuple(order[k.strip()] for k in columns.split(","))
        if USE_POSTGRES:
            c.execute(_sql(insert + " RETURNING id"), row)
            order["id"] = dict(c.fetchone())["id"]
        else:
            c.execute(insert, row)
            order["id"] = c.lastrowid
        c.execute(_sql("UPDATE paper_accounts SET cash_paise = ? WHERE user_id = ?"), (cash, user_id))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
    return {**_order_view(order), "status": a["status"], "cash": rupees(cash)}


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


def _close_on(series: dict, day: date):
    """That day's close, or the latest one before it."""
    known = [d for d in series if d <= day]
    return series[max(known)] if known else None


def performance(user_id: int) -> dict:
    """Account value at each NSE day's close since the start (or the last restart), and the
    Nifty 50's return over the same days. Both start at 0% at the close before the first day."""
    account, orders = load(user_id)
    started = _moment(account["started_at"]).astimezone(IST)
    first = started.date()
    start = account["starting_cash_paise"]
    currency = {o["symbol"]: o["currency"] for o in orders}
    rates = sorted({fx_symbol(c) for c in currency.values()} - {None})
    lookback = first - timedelta(days=10)
    keys = [(s, lookback) for s in (NIFTY, *sorted(currency), *rates)]
    closes = {key[0]: value for key, value in _fetch_all(fetch_closes, keys, _closes, CLOSES_SECONDS).items()}
    base = {"started_at": _stamp(started), "starting_cash": rupees(start), "note": VIRTUAL_NOTE}
    nifty = closes.get(NIFTY) or {}
    before = [d for d in nifty if d < first]
    if not before:
        return {**base, "status": "unavailable", "points": [], "partial": False}
    base_day = max(before)
    points = [{"date": base_day.isoformat(), "value": rupees(start), "return_pct": 0.0, "nifty_pct": 0.0}]
    partial = any(s not in closes for s in (*currency, *rates))
    for day in sorted(d for d in nifty if d >= first):
        until = _midnight(day + timedelta(days=1))
        positions, flow, _, _ = replay(orders, until=until)
        value = start + flow
        for symbol, p in positions.items():
            if p["units"] <= 0:
                continue
            close = _close_on(closes.get(symbol) or {}, day)
            rate = _close_on(closes.get(fx_symbol(p["currency"])) or {}, day) if fx_symbol(p["currency"]) else 1.0
            if close is not None and rate is not None:
                unit_paise = close / currency_of(p["currency"])[1] * rate * 100
            else:                          # no close from Yahoo: the last price paid
                unit_paise = _last_fill([o for o in orders if _moment(o["created_at"]) < until], symbol)
            value += value_of(p["units"], unit_paise)
        points.append({"date": day.isoformat(), "value": rupees(value),
                       "return_pct": round((value - start) / start * 100, 2),
                       "nifty_pct": round((nifty[day] / nifty[base_day] - 1) * 100, 2)})
    return {**base, "status": "ok", "points": points, "partial": partial}


# ─── AI coach ─────────────────────────────────────────────────────
def _coach_facts(view: dict, orders: list) -> dict:
    traded = sum(o["value_paise"] for o in orders)
    sells = [o for o in orders if o["side"] == "SELL"]
    per_day = {}
    for o in orders:
        day = _moment(o["created_at"]).astimezone(IST).date()
        per_day[day] = per_day.get(day, 0) + 1
    mix = {}
    for h in view["holdings"]:
        name = KINDS[h["kind"]]["name"]
        mix[name] = round(mix.get(name, 0) + h["weight_pct"], 1)
    top = max((h["weight_pct"] for h in view["holdings"]), default=0.0)
    return {"orders": len(orders), "buys": len(orders) - len(sells), "sells": len(sells),
            "assets_traded": len({o["symbol"] for o in orders}), "most_orders_in_a_day": max(per_day.values()),
            "after_hours_orders": sum(1 for o in orders if o["after_hours"]),
            "charges_pct_of_traded": round(sum(o["charges_paise"] for o in orders) / traded * 100, 2) if traded else 0,
            "largest_holding_pct": top, "cash_pct": round(view["cash"] / view["total_value"] * 100, 1), "mix": mix,
            "holdings": [{k: h[k] for k in ("symbol", "name", "kind", "qty", "unit", "avg_price", "price", "pnl_pct", "weight_pct")}
                         for h in view["holdings"][:10]],
            "realised_pnl": view["realised_pnl"], "unrealised_pnl": view["unrealised_pnl"],
            "charges_paid": view["charges_paid"], "return_pct": view["return_pct"]}


def coach_lessons(facts: dict) -> list:
    """Learn lessons that fit what the trades show (at most three, only ones that exist)."""
    picks = []
    risky = facts["mix"].get("crypto", 0) >= 20
    if risky or facts["largest_holding_pct"] >= 40 or (facts["holdings"] and len(facts["holdings"]) <= 2 and facts["cash_pct"] < 50):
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
    mix = ", ".join(f"{name} {pct}%" for name, pct in f["mix"].items()) or "nothing held"
    lines = [
        f"- Orders: {f['orders']} ({f['buys']} buys, {f['sells']} sells) in {f['assets_traded']} different assets; "
        f"the most orders on one day: {f['most_orders_in_a_day']}.",
        f"- Orders placed while that asset's market was closed (after hours): {f['after_hours_orders']} of {f['orders']}.",
        f"- Charges paid: {rs(f['charges_paid'])}, which is {f['charges_pct_of_traded']}% of the total value traded.",
        f"- Cash is {f['cash_pct']}% of the account. The largest holding is {f['largest_holding_pct']}% of the account.",
        f"- Share of the account by kind of asset: {mix}.",
        f"- Profit or loss: realised {rs(f['realised_pnl'])}, unrealised {rs(f['unrealised_pnl'])}; "
        f"total return since the start {f['return_pct']}% (charges included).",
    ]
    for h in f["holdings"]:
        lines.append(f"- Holding {h['symbol']} ({h['name']}, {KINDS[h['kind']]['name']}): {h['qty']} {h['unit']}, "
                     f"average buy price {rs(h['avg_price'])}, now {rs(h['price'])}, profit or loss {h['pnl_pct']}%, "
                     f"{h['weight_pct']}% of the account.")
    return "\n".join(lines)


def _coach_prompt(facts: dict, lessons: list) -> str:
    titles = "; ".join(f'"{l["title"]}"' for l in lessons) or "none"
    return (
        "You are a friendly coach for a beginner in India who is practising trading with a paper-trading account "
        "(virtual money, starting with ₹10,00,000). They can trade Indian and world shares, funds, crypto, forex and "
        "commodities at any time; outside market hours orders fill at the last price, which real markets don't do. "
        "Review their practice trades from the facts below.\n"
        "Rules: be educational, warm and specific to the numbers. Explain common beginner mistakes gently where "
        "the facts show them, for example putting most of the money in one asset or in very volatile crypto, "
        "trading so often that charges add up, selling winners quickly or holding on to losers. Never tell them to "
        "buy, sell or hold any particular asset and never predict prices. Percentages are exactly as written: 0.2% "
        "is a fifth of one percent, not 20%. Use only the facts below: don't add numbers, profits or habits they "
        "don't show. Plain English, under 180 words, in three short parts that start with "
        "these labels on their own lines: What went well, What to watch, One habit to try. "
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
    except AILimitReached as e:
        raise PaperError(503, str(e))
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
