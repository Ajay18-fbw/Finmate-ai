"""Market summary for the Home page: the three main indices, the session's top Nifty 50
gainers and losers, sector moves and a short AI note about the day.

All prices come from one batched Yahoo Finance download (about 60 symbols, a few
seconds). The result is cached for 5 minutes. After that the old copy is still
served at once while a fresh one loads in the background, so Home rarely waits.
The first copy loads at startup, and shows its numbers before the AI note is written.

The price strip at the top of every page (get_ticker) works out its changes the same way,
from daily closes, so both always agree. It has its own small download, kept for a minute.
"""
import logging
import math
import threading
import time
from datetime import datetime, timezone

from ai_client import complete, AIUnavailable, AI_ERROR_MESSAGE
from market_utils import get_market_status

logger = logging.getLogger("finmate")

INDICES = {"^NSEI": "Nifty 50", "^BSESN": "Sensex", "^NSEBANK": "Bank Nifty"}

# NSE sector indices as Yahoo Finance names them.
SECTORS = {
    "^CNXIT": "IT", "^NSEBANK": "Bank", "^CNXAUTO": "Auto", "^CNXPHARMA": "Pharma",
    "^CNXFMCG": "FMCG", "^CNXMETAL": "Metal", "^CNXENERGY": "Energy",
}

# Nifty 50 members as NSE lists them (archives.nseindia.com/content/indices/ind_nifty50list.csv,
# checked December 2026, after BSE replaced Wipro on 30 September 2026). NSE reviews the
# index every March and September: update this list after each review.
NIFTY_50 = {
    "ADANIENT.NS": "Adani Enterprises", "ADANIPORTS.NS": "Adani Ports", "APOLLOHOSP.NS": "Apollo Hospitals",
    "ASIANPAINT.NS": "Asian Paints", "AXISBANK.NS": "Axis Bank", "BSE.NS": "BSE",
    "BAJAJ-AUTO.NS": "Bajaj Auto", "BAJFINANCE.NS": "Bajaj Finance", "BAJAJFINSV.NS": "Bajaj Finserv",
    "BEL.NS": "Bharat Electronics", "BHARTIARTL.NS": "Bharti Airtel", "CIPLA.NS": "Cipla",
    "COALINDIA.NS": "Coal India", "DRREDDY.NS": "Dr. Reddy's", "EICHERMOT.NS": "Eicher Motors",
    "ETERNAL.NS": "Eternal (Zomato)", "GRASIM.NS": "Grasim", "HCLTECH.NS": "HCL Tech",
    "HDFCBANK.NS": "HDFC Bank", "HDFCLIFE.NS": "HDFC Life", "HINDALCO.NS": "Hindalco",
    "HINDUNILVR.NS": "Hindustan Unilever", "ICICIBANK.NS": "ICICI Bank", "ITC.NS": "ITC",
    "INFY.NS": "Infosys", "INDIGO.NS": "IndiGo", "JSWSTEEL.NS": "JSW Steel",
    "JIOFIN.NS": "Jio Financial", "KOTAKBANK.NS": "Kotak Mahindra Bank", "LT.NS": "Larsen & Toubro",
    "M&M.NS": "Mahindra & Mahindra", "MARUTI.NS": "Maruti Suzuki", "MAXHEALTH.NS": "Max Healthcare",
    "NTPC.NS": "NTPC", "NESTLEIND.NS": "Nestle India", "ONGC.NS": "ONGC",
    "POWERGRID.NS": "Power Grid", "RELIANCE.NS": "Reliance Industries", "SBILIFE.NS": "SBI Life",
    "SHRIRAMFIN.NS": "Shriram Finance", "SBIN.NS": "State Bank of India", "SUNPHARMA.NS": "Sun Pharma",
    "TCS.NS": "TCS", "TATACONSUM.NS": "Tata Consumer", "TMPV.NS": "Tata Motors PV",
    "TATASTEEL.NS": "Tata Steel", "TECHM.NS": "Tech Mahindra", "TITAN.NS": "Titan",
    "TRENT.NS": "Trent", "ULTRACEMCO.NS": "UltraTech Cement",
}

TICKER = {
    "NIFTY 50": "^NSEI", "SENSEX": "^BSESN", "RELIANCE": "RELIANCE.NS", "TCS": "TCS.NS",
    "INFOSYS": "INFY.NS", "HDFC BANK": "HDFCBANK.NS", "WIPRO": "WIPRO.NS",
}

ALL_SYMBOLS = list(dict.fromkeys([*INDICES, *SECTORS, *NIFTY_50]))
TOP_N = 5
CACHE_SECONDS = 5 * 60        # a copy is fresh for 5 minutes
STALE_SECONDS = 6 * 60 * 60   # an older copy is shown while a new one loads, up to 6 hours
TICKER_SECONDS = 55           # the page asks every minute
TICKER_RETRY_SECONDS = 20     # after a failed download
FETCH_TIMEOUT = 8             # seconds, per Yahoo request
FETCH_WORKERS = 20            # requests at once. yfinance uses one per CPU core, which is slow on a small server
AI_TIMEOUT = 10               # seconds, per Groq request


class MarketDataUnavailable(Exception):
    """Yahoo returned nothing usable and there is no earlier copy to show."""


def fetch_closes(symbols, timeout=FETCH_TIMEOUT):
    """Daily closes for the last few sessions: {symbol: [(date "YYYY-MM-DD", close), ...]},
    oldest first. During market hours the last close is the live price. Symbols Yahoo
    didn't return, after a second try, are left out."""
    out = _download(symbols, timeout)
    missing = [s for s in symbols if s not in out]
    if out and missing:               # some time out when Yahoo is slow; none at all means it is down
        out.update(_download(missing, timeout))
    return out


def _download(symbols, timeout):
    import yfinance as yf
    data = yf.download(list(symbols), period="5d", interval="1d", group_by="ticker", threads=min(FETCH_WORKERS, len(symbols)),
                       progress=False, auto_adjust=False, timeout=timeout)
    out = {}
    if data is None or data.empty:
        return out
    have = set(data.columns.get_level_values(0))
    for symbol in symbols:
        if symbol in have:
            closes = data[symbol]["Close"].dropna()
            if len(closes):
                out[symbol] = [(ts.date().isoformat(), float(v)) for ts, v in closes.items()]
    return out


def _move(series):
    """(price, change, change %) from the last two closes, or None if there aren't two good ones."""
    if len(series) < 2:
        return None
    prev, last = series[-2][1], series[-1][1]
    if not (math.isfinite(prev) and math.isfinite(last)) or prev <= 0:
        return None
    return round(last, 2), round(last - prev, 2), round((last - prev) / prev * 100, 2)


def build_summary(closes):
    """The numbers for Home from fetch_closes() output. Raises MarketDataUnavailable if empty."""
    def row(symbol, name):
        m = _move(closes.get(symbol, []))
        if m is None:
            return None
        price, change, pct = m
        return {"symbol": symbol, "name": name, "price": price, "change": change, "change_pct": pct}

    indices = []
    for symbol, name in INDICES.items():
        r = row(symbol, name)
        if r:
            r["spark"] = [round(c, 2) for _, c in closes[symbol] if math.isfinite(c)]
            indices.append(r)

    stocks = sorted((r for r in (row(s, n) for s, n in NIFTY_50.items()) if r),
                    key=lambda r: r["change_pct"], reverse=True)
    if not indices and not stocks:
        raise MarketDataUnavailable("no index or Nifty 50 prices")

    sectors = sorted(({"symbol": s, "name": n, "change_pct": m[2]}
                      for s, n in SECTORS.items() if (m := _move(closes.get(s, [])))),
                     key=lambda r: r["change_pct"], reverse=True)
    dates = [closes[r["symbol"]][-1][0] for r in indices + stocks]
    return {
        "indices": indices,
        "gainers": [r for r in stocks if r["change_pct"] > 0][:TOP_N],
        "losers": [r for r in reversed(stocks) if r["change_pct"] < 0][:TOP_N],
        "sectors": sectors,
        "breadth": {"up": sum(r["change_pct"] > 0 for r in stocks),
                    "down": sum(r["change_pct"] < 0 for r in stocks), "total": len(stocks)},
        "as_of": max(dates),
    }


def _pct(v):
    return f"{v:+.2f}%"


def _ai_prompt(s, is_open):
    lines = [f"Session: {s['as_of']} ({'market open, prices are live' if is_open else 'market closed, these are closing prices'})."]
    if s["indices"]:
        lines.append("Indices: " + "; ".join(f"{r['name']} {r['price']:,} ({_pct(r['change_pct'])})" for r in s["indices"]))
    b = s["breadth"]
    if b["total"]:
        lines.append(f"Nifty 50 stocks: {b['up']} up, {b['down']} down, out of {b['total']}.")
    if len(s["sectors"]) > 1:     # sorted, best first. Left to itself, the AI sometimes picks the wrong one
        best, worst = s["sectors"][0], s["sectors"][-1]
        lines.append(f"Strongest sector: {best['name']} ({_pct(best['change_pct'])}). "
                     f"Weakest sector: {worst['name']} ({_pct(worst['change_pct'])}).")
    for label, key in (("Top gainers", "gainers"), ("Top losers", "losers")):
        if s[key]:
            lines.append(f"{label}: " + "; ".join(f"{r['name']} {_pct(r['change_pct'])}" for r in s[key]))
    return ("Write a 2-3 sentence summary of the Indian stock market for a beginner investor, in plain English. "
            "Use only the numbers below. Say how the Nifty 50 moved, name the strongest and weakest sectors "
            "exactly as given, and mention one or two notable stocks. State facts only: no predictions, no advice to buy or sell, "
            "no emoji, no bullet points.\n\n" + "\n".join(lines))


def _ai_summary(s, is_open):
    """({"text", "at"}, None) or (None, a plain-English reason)."""
    try:
        text = complete([{"role": "user", "content": _ai_prompt(s, is_open)}],
                        max_tokens=400, temperature=0.3, timeout=AI_TIMEOUT)
    except AIUnavailable as e:
        return None, str(e)
    except Exception:
        logger.warning("AI market summary failed", exc_info=True)
        return None, AI_ERROR_MESSAGE
    text = " ".join(text.replace("•", " ").split())   # one paragraph
    if not text:
        return None, AI_ERROR_MESSAGE
    return {"text": text, "at": _now_iso()}, None


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _fingerprint(s):
    """Same numbers, same AI note: after the close the data stops changing, so reuse the note."""
    return (s["as_of"], tuple(r["price"] for r in s["indices"]), tuple(r["change_pct"] for r in s["sectors"]))


_cache = {"at": 0.0, "data": None, "key": None}
_lock = threading.Lock()      # one Yahoo fetch at a time
_bg = None                    # the last background refresh thread (tests join it)
_note = None                  # the last thread writing an AI note on its own (tests join it)


def _refresh():
    s = build_summary(fetch_closes(ALL_SYMBOLS))
    key, prev = _fingerprint(s), _cache["data"]
    showing_old_copy = prev is not None and time.time() - _cache["at"] < STALE_SECONDS
    s["summary"], s["summary_error"], s["summary_pending"] = None, None, False
    if prev and prev["summary"] and _cache["key"] == key:
        s["summary"] = prev["summary"]
    elif showing_old_copy:    # nobody is waiting: write the note first, then swap both in together
        s["summary"], s["summary_error"] = _write_note(s)
    else:                     # someone may be waiting: show the numbers now, the note when it is ready
        s["summary_pending"] = True
    s["updated_at"] = _now_iso()
    _cache.update(at=time.time(), data=s, key=key)
    if s["summary_pending"]:
        _add_note_in_background(s)
    return s


def _write_note(s):
    return _ai_summary(s, get_market_status("stock", "^NSEI")["is_open"])


def _add_note_in_background(s):
    global _note

    def run():
        text, error = _write_note(s)
        if _cache["data"] is s:       # unless newer numbers have replaced these
            _cache["data"] = {**s, "summary": text, "summary_error": error, "summary_pending": False}

    _note = threading.Thread(target=run, name="market-note", daemon=True)
    _note.start()


def _refresh_in_background():
    global _bg
    if not _lock.acquire(blocking=False):
        return                # a refresh is already running

    def run():
        try:
            _refresh()
        except Exception:
            logger.warning("Market summary refresh failed; keeping the last copy", exc_info=True)
        finally:
            _lock.release()

    _bg = threading.Thread(target=run, name="market-summary", daemon=True)
    _bg.start()


def warm_up():
    """At startup: load the first copy in the background, so the first visitor doesn't wait for it."""
    if _cache["data"] is None:
        _refresh_in_background()


_ticker = {"at": 0.0, "rows": [], "failed_at": 0.0}
_ticker_lock = threading.Lock()


def get_ticker():
    """[{"name", "val" (change % since the previous close), "price"}] for the price strip.
    A symbol Yahoo leaves out keeps its last price, or has price 0 if it never had one.
    Raises MarketDataUnavailable when there is nothing to show."""
    with _ticker_lock:            # visitors who ask together share one download
        age = time.time() - _ticker["at"]
        if _ticker["rows"] and age < TICKER_SECONDS:
            return _ticker["rows"]
        last = {r["name"]: r for r in _ticker["rows"]} if age < STALE_SECONDS else {}
        closes = {}
        if time.time() - _ticker["failed_at"] > TICKER_RETRY_SECONDS:   # else: don't make a queue of visitors wait
            try:
                closes = fetch_closes(list(TICKER.values()))
            except Exception:
                logger.warning("Price strip download failed", exc_info=True)
            if not closes:
                _ticker["failed_at"] = time.time()
        moves = {name: _move(closes.get(symbol, [])) for name, symbol in TICKER.items()}
        if not any(moves.values()):
            if last:
                return _ticker["rows"]
            raise MarketDataUnavailable("no prices for the strip")
        rows = [{"name": n, "val": m[2], "price": m[0]} if m else last.get(n, {"name": n, "val": 0.0, "price": 0})
                for n, m in moves.items()]
        _ticker.update(at=time.time(), rows=rows)
        return rows


def get_summary():
    """(summary, stale). Raises MarketDataUnavailable when there is nothing to show."""
    data, age = _cache["data"], time.time() - _cache["at"]
    if data is not None and age < CACHE_SECONDS:
        return data, False
    if data is not None and age < STALE_SECONDS:
        _refresh_in_background()
        return data, True
    with _lock:               # first load, or a very old copy: wait for one fetch
        data, age = _cache["data"], time.time() - _cache["at"]
        if data is not None and age < CACHE_SECONDS:
            return data, False   # another request just loaded it
        try:
            return _refresh(), False
        except Exception as e:
            if not isinstance(e, MarketDataUnavailable):
                logger.exception("Market summary fetch failed")
            if data is not None:
                return data, True
            raise MarketDataUnavailable(str(e)) from e
