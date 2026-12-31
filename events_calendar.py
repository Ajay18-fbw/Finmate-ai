"""Events calendar: results dates, dividends and splits for Nifty 50 stocks and the
user's watchlist (from Yahoo Finance), plus IPO dates from ipos.json.

Stock events (Yahoo Finance, through yfinance):
- `Ticker.calendar` gives the next results date (one date, or a two-date window while
  it is still an estimate), analysts' EPS estimates, and the latest or next ex-dividend
  date.
- Yahoo refuses `Ticker.calendar` to many cloud servers, Render's included. Then the next
  results date is read from the stock's page in Yahoo's public earnings calendar, and a
  dividend shows once it is in the price history. If that page fails too, the answer
  counts the stock in "results_missing", and the website says so.
- One year of daily history with corporate actions gives past dividends and splits.
- Yahoo records a bonus issue as a split (a 1:1 bonus is a 2-for-1 split), so both
  show as "split or bonus". Yahoo has splits only once they happen, and past results
  dates only through a slow extra call, so neither appears ahead of time.
- Each stock is fetched once a day (India time) and kept in memory. A request waits a
  few seconds at most: stocks still loading are reported as pending, and the page asks
  again. A failed fetch is tried again after 15 minutes. Indices, currencies, futures
  and crypto have no such events and are skipped.

IPOs: Yahoo has none, so they come from ipos.json in the repo, kept up to date by hand
(no scraping). Its format:

    {"updated": "2026-12-20",
     "ipos": [{"name": "Example Ltd",               required
               "open": "2026-12-22",                required, first day to apply
               "close": "2026-12-24",               required, last day to apply
               "allotment": "2026-12-26",           optional
               "listing": "2026-12-29",             optional, first trading day
               "price_band": [134, 142],            optional, rupees a share
               "lot_size": 105,                     optional, shares in one lot
               "issue_size_cr": 400,                optional, rupees crore
               "board": "Mainboard",                optional, "Mainboard" or "SME"
               "exchanges": ["NSE", "BSE"],         optional
               "symbol": "EXAMPLE.NS",              optional, once it has listed
               "source": "https://..."}]}           optional, where the details came from

The file is read again whenever it changes (no restart). An entry with a mistake is
skipped and logged; the rest still show. A missing or unreadable file means no IPOs,
which the page shows as an empty state.
"""
import json
import logging
import math
import numbers
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, wait
from datetime import date, datetime, timedelta, timezone
from fractions import Fraction
from pathlib import Path

import pytz

from company_details import Refusals, is_refusal
from market_summary import NIFTY_50

logger = logging.getLogger("finmate")

IPOS_FILE = Path(__file__).resolve().parent / "ipos.json"
IST = pytz.timezone("Asia/Kolkata")
TYPES = ("ipo", "results", "dividend", "split")    # also the order on a day
FETCH_TIMEOUT = 6           # seconds, per Yahoo request
PAGE_TIMEOUT = 20           # seconds, for a results page (large: about 190 KB to download)
WAIT_SECONDS = 5            # longest a request waits for Yahoo; the rest keeps loading
RETRY_SECONDS = 15 * 60     # a failed fetch is tried again after this
WORKERS = 8                 # Yahoo requests at once
MAX_SPAN_DAYS = 100         # longest range one request may ask for
WINDOW_DAYS = 366           # how far from today a range may reach


class NoData(Exception):
    """Yahoo returned nothing at all for a stock (often a brief Yahoo problem)."""


def today_ist() -> date:
    return datetime.now(IST).date()


# ─── Stocks ───────────────────────────────────────────────────────
SHARE = re.compile(r"^[A-Z0-9&.\-]{1,30}$")
CRYPTO = re.compile(r"-(USD|USDT|INR|EUR|GBP|JPY|BTC|ETH)$")


def has_events(symbol: str) -> bool:
    """Shares only: indices (^NSEI), currencies (INR=X), futures (GC=F) and crypto
    (BTC-USD) have no results or dividends."""
    return bool(SHARE.match(symbol)) and not CRYPTO.search(symbol)


def currency_of(symbol: str):
    if symbol.endswith((".NS", ".BO")):
        return "INR"
    return "USD" if "." not in symbol else None


def money(amount, currency) -> str:
    text = f"{amount:,.2f}".rstrip("0").rstrip(".")
    return {"INR": "₹", "USD": "$"}.get(currency, "") + text


def ratio_text(value):
    """Yahoo's split factor as words: 2.0 -> "2-for-1", 1.5 -> "3-for-2", 0.5 -> "1-for-2"."""
    f = Fraction(value).limit_denominator(20)
    return f"{f.numerator}-for-{f.denominator}" if f > 0 else None


def _day(value):
    if isinstance(value, datetime):           # also a pandas Timestamp
        return value.date()
    return value if isinstance(value, date) else None


def _number(value):
    ok = isinstance(value, numbers.Real) and not isinstance(value, bool) and math.isfinite(value)
    return float(value) if ok else None


def plain_calendar(cal: dict) -> dict:
    """The parts of Yahoo's `Ticker.calendar` we use, as plain JSON-ready values."""
    def iso(v):
        d = _day(v)
        return d.isoformat() if d else None
    earnings = cal.get("Earnings Date") or []
    if not isinstance(earnings, (list, tuple)):
        earnings = [earnings]
    return {
        "earnings": sorted(x for x in map(iso, earnings) if x),
        "ex_dividend": iso(cal.get("Ex-Dividend Date")),
        "dividend_paid": iso(cal.get("Dividend Date")),
        "eps_avg": _number(cal.get("Earnings Average")),
        "eps_low": _number(cal.get("Earnings Low")),
        "eps_high": _number(cal.get("Earnings High")),
    }


RESULTS_PAGE = "https://finance.yahoo.com/calendar/earnings"
RESULTS_DATE = re.compile(r"\b([A-Z][a-z]{2,8} \d{1,2}, \d{4}) at (\d{1,2}(?::\d{2})?) ([AP]M) (E[SD]T)\b")
calendar_refusals, page_refusals = Refusals(), Refusals()


def read_results_page(html: str, symbol: str, today: date) -> list:
    """The next results date in Yahoo's earnings calendar page for one stock, as
    ["YYYY-MM-DD"], or [] when none is announced. Raises NoData if the page has no table."""
    start = html.find("<table")
    if start < 0:
        raise NoData(symbol)
    days = []
    for day, clock, half, zone in RESULTS_DATE.findall(html[start:html.find("</table>", start)]):
        try:
            at = datetime.strptime(f"{day} {clock if ':' in clock else clock + ':00'} {half}", "%B %d, %Y %I:%M %p")
        except ValueError:
            continue
        if symbol.endswith((".NS", ".BO")):              # the page shows New York time
            at += timedelta(hours=9 if zone == "EDT" else 10, minutes=30)
        days.append(at.date())
    ahead = [d for d in days if d >= today]
    return [min(ahead).isoformat()] if ahead else []


def fetch_results_page(symbol: str) -> str:
    from yfinance.data import YfData
    r = YfData().get(RESULTS_PAGE, params={"symbol": symbol, "size": 25}, timeout=PAGE_TIMEOUT)
    r.raise_for_status()
    return r.text


def _ask(refusals, load, symbol):
    """load(), or None when Yahoo fails or refuses. Not asked at all while Yahoo keeps refusing."""
    if refusals.paused():
        return None
    try:
        value = load()
    except Exception as e:
        logger.info("No dates from Yahoo for %s: %s: %s", symbol, type(e).__name__, e)
        if not (is_refusal(e) or isinstance(e, NoData)):
            return None                                  # slow or offline: ask for the next stock as usual
        value = None
    refusals.record(value is not None)
    return value


def fetch_symbol(symbol: str, timeout: float = FETCH_TIMEOUT) -> dict:
    """Yahoo's data for one stock: {"calendar": plain_calendar(...), "dividends":
    [("YYYY-MM-DD", amount)], "splits": [("YYYY-MM-DD", factor)], "results_known": bool},
    from two requests (three when `Ticker.calendar` is refused). results_known is False when
    Yahoo wouldn't say whether results are due. Raises when Yahoo fails or returns nothing."""
    import yfinance as yf
    ticker = yf.Ticker(symbol)
    cal = _ask(calendar_refusals, lambda: ticker.calendar or None, symbol)
    hist = ticker.history(period="1y", interval="1d", actions=True, auto_adjust=False, timeout=timeout)
    no_prices = hist is None or hist.empty
    if no_prices and not cal:
        raise NoData(symbol)                     # offline, or no such stock: don't wait for the slow page too
    known = cal is not None
    if not known:
        found = _ask(page_refusals, lambda: read_results_page(fetch_results_page(symbol), symbol, today_ist()), symbol)
        known = found is not None
        cal = {"Earnings Date": [date.fromisoformat(d) for d in found]} if found else {}
    dividends, splits = [], []
    if not no_prices:
        for column, out in (("Dividends", dividends), ("Stock Splits", splits)):
            if column in hist.columns:
                out.extend((ts.date().isoformat(), float(v)) for ts, v in hist[column].items() if v and v > 0)
    return {"calendar": plain_calendar(cal), "dividends": dividends, "splits": splits, "results_known": known}


def _event(kind, day, symbol, name, title, details, key=None):
    return {"id": key or f"{symbol}:{kind}:{day}", "type": kind, "date": day,
            "symbol": symbol, "name": name, "title": title, "details": details}


def stock_events(symbol: str, name: str, raw: dict) -> list:
    """Calendar events for one stock from fetch_symbol()'s data."""
    cur = currency_of(symbol)
    cal = raw.get("calendar") or {}
    out = []
    earnings = cal.get("earnings") or []
    if earnings:
        details = {"estimated": len(earnings) > 1}
        if len(earnings) > 1:
            details["between"] = [earnings[0], earnings[-1]]
        if cal.get("eps_avg") is not None:
            details["eps_estimate"] = {"avg": cal["eps_avg"], "low": cal.get("eps_low"),
                                       "high": cal.get("eps_high"), "currency": cur}
        title = "Quarterly results (expected)" if details["estimated"] else "Quarterly results"
        out.append(_event("results", earnings[0], symbol, name, title, details))
    ex_dates = set()
    for day, amount in raw.get("dividends") or []:
        out.append(_event("dividend", day, symbol, name, f"Dividend {money(amount, cur)} a share",
                          {"amount": amount, "currency": cur}))
        ex_dates.add(day)
    ex = cal.get("ex_dividend")      # Yahoo's latest or next ex-date; new only if later than the history
    if ex and all(ex > d for d in ex_dates):
        paid = cal.get("dividend_paid")
        out.append(_event("dividend", ex, symbol, name, "Ex-dividend date",
                          {"amount": None, "currency": cur, "pay_date": paid if paid and paid >= ex else None}))
    for day, factor in raw.get("splits") or []:
        text = ratio_text(factor)
        if text:
            out.append(_event("split", day, symbol, name, f"Split or bonus, {text}", {"ratio": text}))
    return out


_cache = {}                 # symbol -> {"day": "YYYY-MM-DD" fetched, "raw": dict or None, "failed_at": time or None}
_inflight = {}              # symbol -> Future of a fetch that is running
_lock = threading.Lock()
_pool = ThreadPoolExecutor(max_workers=WORKERS, thread_name_prefix="calendar")


def _load(symbol: str, day: str):
    try:
        raw = fetch_symbol(symbol)
    except Exception:
        logger.warning("Calendar data for %s unavailable", symbol, exc_info=True)
        raw = None
    with _lock:
        if raw is not None:                       # without results dates: show it, but try again later
            known = raw.get("results_known", True)
            _cache[symbol] = {"day": day if known else None, "raw": raw, "failed_at": None if known else time.time()}
        else:                                     # keep any earlier copy; try again later
            _cache[symbol] = dict(_cache.get(symbol) or {"day": None, "raw": None}, failed_at=time.time())
        _inflight.pop(symbol, None)


def _fresh(entry, today: str) -> bool:
    if entry["failed_at"] and time.time() - entry["failed_at"] < RETRY_SECONDS:
        return True          # failed a moment ago: don't hammer Yahoo
    return entry["raw"] is not None and entry["day"] == today


def fetch_many(symbols, wait_seconds: float = None):
    """({symbol: raw}, pending, failed): today's data for each symbol, fetching what is
    missing or old in parallel. Waits up to wait_seconds; slower stocks keep loading in
    the background and are listed as pending. Yesterday's copy is used while today's loads."""
    today = today_ist().isoformat()
    waits = []
    with _lock:
        for s in symbols:
            entry = _cache.get(s)
            if entry and _fresh(entry, today):
                continue
            future = _inflight.get(s)
            if future is None:
                future = _inflight[s] = _pool.submit(_load, s, today)
            waits.append(future)
    if waits:
        wait(waits, timeout=WAIT_SECONDS if wait_seconds is None else wait_seconds)
    raws, pending, failed = {}, [], []
    with _lock:
        for s in symbols:
            entry = _cache.get(s)
            if entry and entry["raw"] is not None:
                raws[s] = entry["raw"]
            elif s in _inflight:
                pending.append(s)
            else:
                failed.append(s)
    return raws, pending, failed


# ─── IPOs ─────────────────────────────────────────────────────────
IPO_KEYS = {"name", "open", "close", "allotment", "listing", "price_band", "lot_size",
            "issue_size_cr", "board", "exchanges", "symbol", "source"}
IPO_SYMBOL = re.compile(r"^[A-Z0-9&\-]{1,20}\.(NS|BO)$")


def _iso(value, field, required=False):
    if value is None and not required:
        return None
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError(f'"{field}" should be a date like 2026-12-20')
    try:
        date.fromisoformat(value)
    except ValueError:
        raise ValueError(f'"{field}" is not a real date') from None
    return value


def _positive(value, field, whole=False):
    if value is None:
        return None
    if _number(value) is None or value <= 0 or (whole and value != int(value)):
        raise ValueError(f'"{field}" should be a positive {"whole " if whole else ""}number')
    return int(value) if whole else value


def parse_ipo(raw) -> dict:
    """One checked ipos.json entry. Raises ValueError saying what is wrong."""
    if not isinstance(raw, dict):
        raise ValueError("each IPO should be an object")
    unknown = sorted(set(raw) - IPO_KEYS)
    if unknown:
        raise ValueError(f'unknown field "{unknown[0]}"')
    name = raw.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 120:
        raise ValueError('"name" is missing')
    ipo = {"name": name.strip(), "open": _iso(raw.get("open"), "open", True),
           "close": _iso(raw.get("close"), "close", True),
           "allotment": _iso(raw.get("allotment"), "allotment"), "listing": _iso(raw.get("listing"), "listing")}
    if ipo["close"] < ipo["open"]:
        raise ValueError('"close" is before "open"')
    if ipo["listing"] and ipo["listing"] < ipo["close"]:
        raise ValueError('"listing" is before "close"')
    if ipo["allotment"] and (ipo["allotment"] < ipo["close"] or (ipo["listing"] and ipo["allotment"] > ipo["listing"])):
        raise ValueError('"allotment" should fall between "close" and "listing"')
    band = raw.get("price_band")
    if band is not None:
        if not (isinstance(band, list) and len(band) == 2):
            raise ValueError('"price_band" should be [low, high]')
        lo, hi = (_positive(v, "price_band") for v in band)
        if lo > hi:
            raise ValueError('"price_band" low is above high')
    ipo["price_band"] = band
    ipo["lot_size"] = _positive(raw.get("lot_size"), "lot_size", whole=True)
    ipo["issue_size_cr"] = _positive(raw.get("issue_size_cr"), "issue_size_cr")
    board = raw.get("board", "Mainboard")
    if board not in ("Mainboard", "SME"):
        raise ValueError('"board" should be "Mainboard" or "SME"')
    exchanges = raw.get("exchanges", [])
    if not isinstance(exchanges, list) or any(x not in ("NSE", "BSE") for x in exchanges):
        raise ValueError('"exchanges" should list "NSE" and/or "BSE"')
    symbol = raw.get("symbol")
    if symbol is not None and not (isinstance(symbol, str) and IPO_SYMBOL.match(symbol)):
        raise ValueError('"symbol" should look like EXAMPLE.NS or EXAMPLE.BO')
    source = raw.get("source")
    if source is not None and not (isinstance(source, str) and source.startswith("https://") and len(source) <= 300):
        raise ValueError('"source" should be an https:// link')
    ipo.update(board=board, exchanges=exchanges, symbol=symbol, source=source,
               id=re.sub(r"[^a-z0-9]+", "-", ipo["name"].lower()).strip("-"))
    return ipo


def read_ipos(path: Path) -> dict:
    """{"status": "ok" | "missing" | "error", "updated", "ipos": [...]} from one file."""
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"status": "missing", "updated": None, "ipos": []}
    except (OSError, ValueError):
        logger.warning("Can't read %s; showing no IPOs", path.name, exc_info=True)
        return {"status": "error", "updated": None, "ipos": []}
    if not isinstance(data, dict) or not isinstance(data.get("ipos"), list):
        logger.warning('%s needs an "ipos" list; showing no IPOs', path.name)
        return {"status": "error", "updated": None, "ipos": []}
    ipos, seen = [], set()
    for n, raw in enumerate(data["ipos"], start=1):
        try:
            ipo = parse_ipo(raw)
            if ipo["id"] in seen:
                raise ValueError("the same name is listed twice")
        except ValueError as e:
            logger.warning("%s: skipping IPO %d: %s", path.name, n, e)
            continue
        seen.add(ipo["id"])
        ipos.append(ipo)
    updated = data.get("updated")
    return {"status": "ok", "updated": updated if isinstance(updated, str) else None, "ipos": ipos}


_ipo_cache = {"sig": None, "data": None}


def load_ipos() -> dict:
    """read_ipos(IPOS_FILE), read again only when the file changes."""
    try:
        st = IPOS_FILE.stat()
        sig = (str(IPOS_FILE), st.st_mtime_ns, st.st_size)
    except OSError:
        sig = (str(IPOS_FILE), None, None)
    with _lock:
        if _ipo_cache["sig"] != sig:
            _ipo_cache.update(sig=sig, data=read_ipos(IPOS_FILE))
        return _ipo_cache["data"]


def ipo_events(ipo: dict) -> list:
    band, lot = ipo["price_band"], ipo["lot_size"]
    details = {k: ipo[k] for k in ("board", "exchanges", "open", "close", "allotment", "listing",
                                   "price_band", "lot_size", "issue_size_cr", "source")}
    details["min_investment"] = round(band[1] * lot, 2) if band and lot else None
    where = " and ".join(ipo["exchanges"]) or "the exchange"
    stages = [("open", ipo["open"], "IPO opens"), ("close", ipo["close"], "IPO closes (last day to apply)")]
    if ipo["listing"]:
        stages.append(("listing", ipo["listing"], f"Lists on {where}"))
    return [_event("ipo", day, ipo["symbol"], ipo["name"], title, {**details, "stage": stage}, key=f"ipo:{ipo['id']}:{stage}")
            for stage, day, title in stages]


# ─── The calendar ─────────────────────────────────────────────────
def get_calendar(start: date, end: date, watchlist: list) -> dict:
    """Events from start to end (inclusive) for the watchlist [{symbol, name}], the
    Nifty 50 and IPOs, sorted by date. The body of GET /calendar."""
    names, watch = dict(NIFTY_50), []
    for item in watchlist:
        s = str(item.get("symbol") or "").strip().upper()
        if s and has_events(s) and s not in watch:
            watch.append(s)
            names.setdefault(s, str(item.get("name") or "").strip() or s)
    raws, pending, failed = fetch_many(list(dict.fromkeys([*watch, *NIFTY_50])))   # watchlist first
    ipos = load_ipos()
    events = [e for s, raw in raws.items() for e in stock_events(s, names[s], raw)]
    events += [e for ipo in ipos["ipos"] for e in ipo_events(ipo)]
    lo, hi, mine = start.isoformat(), end.isoformat(), set(watch)
    events = [dict(e, watchlist=e["symbol"] in mine) for e in events if lo <= e["date"] <= hi]
    events.sort(key=lambda e: (e["date"], TYPES.index(e["type"]), not e["watchlist"], e["name"].lower()))
    status = "loading" if pending else "ok" if raws else "unavailable"
    return {
        "from": lo, "to": hi, "events": events, "watchlist": watch,
        "sources": {
            "stocks": {"status": status, "loaded": len(raws), "pending": len(pending), "failed": len(failed),
                       "results_missing": sum(not raw.get("results_known", True) for raw in raws.values())},
            "ipos": {"status": ipos["status"], "updated": ipos["updated"], "count": len(ipos["ipos"])},
        },
        "updated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }


def check_range(start: date, end: date, today: date):
    """A plain-English reason the range can't be shown, or None."""
    if end < start:
        return "The end date is before the start date."
    if (end - start).days + 1 > MAX_SPAN_DAYS:
        return f"Pick a range of {MAX_SPAN_DAYS} days or less."
    if start < today - timedelta(days=WINDOW_DAYS) or end > today + timedelta(days=WINDOW_DAYS):
        return "Pick dates within a year of today."
    return None
