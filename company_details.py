"""A company's key figures (P/E, EPS, revenue and so on) for Stock analysis and the Screener.

Yahoo's ready-made figures (`Ticker.info`) need a token that Yahoo refuses to many cloud
servers, Render's included ("401 Invalid Crumb"). When they aren't available, the same
figures are worked out here from the company's reported accounts, which Yahoo serves
without that token, from the address yfinance already uses for share counts.

How the worked-out figures are made (last 12 months = the four latest reported quarters):
- EPS = profit for shareholders, without one-off profit from businesses sold, / shares.
  P/E = price / EPS, and blank when the company made a loss.
- Profit margin = that profit / revenue. ROE = profit / average shareholders' equity.
- Debt / equity is a ratio: 0.44 means 44 paise of debt for each rupee of equity.
- Dividend yield = dividends paid in the last year / price.
Compared in December 2026 with Yahoo's own EPS for the Nifty 50 and 13 US companies: 56 of 63
were within 3%, 60 within 10%, and the furthest 15% off.

Left blank on purpose, because the result would mislead:
- revenue, margin, ROE and debt / equity of banks, lenders and insurers, whose accounts
  don't have these in the usual sense;
- P/E and EPS of foreign companies listed in the US (TSMC, Alibaba): one US share can
  stand for several real ones, and the accounts don't say how many.
"""
import logging
import math
import threading
import time
from datetime import date, timedelta

logger = logging.getLogger("finmate")

FIELDS = ("name", "sector", "industry", "pe_ratio", "eps", "revenue", "profit_margin",
          "debt_to_equity", "roe", "dividend_yield")
ACCOUNTS_URL = "https://query2.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/"
ACCOUNT_TYPES = (
    "trailingNetIncomeCommonStockholders", "trailingNetIncomeDiscontinuousOperations",
    "trailingTotalRevenue", "trailingOperatingRevenue",
    "quarterlyStockholdersEquity", "annualStockholdersEquity",
    "quarterlyTotalEquityGrossMinorityInterest", "annualTotalEquityGrossMinorityInterest",
    "quarterlyTotalDebt", "annualTotalDebt",
    "annualNetLoan", "annualTotalDeposits",          # only banks, lenders and insurers have these
)
TIMEOUT = 8                       # seconds, per Yahoo request
ACCOUNTS_SECONDS = 12 * 60 * 60   # accounts change once a quarter
RATE_SECONDS = 60 * 60            # exchange rates
RETRY_SECONDS = 15 * 60           # a failed fetch is tried again after this
MAX_AGE_DAYS = 400                # older accounts are not shown as the last 12 months
CACHE_SIZE = 500


class Refusals:
    """Stops asking for something Yahoo keeps refusing: after `limit` refusals in a row,
    paused() is True for `pause` seconds. One success starts the count again. A slow or
    broken connection is not a refusal (see is_refusal)."""

    def __init__(self, limit=3, pause=60 * 60):
        self.limit, self.pause = limit, pause
        self._lock = threading.Lock()
        self.reset()

    def reset(self):
        self._count, self._until = 0, 0.0

    def paused(self):
        return time.time() < self._until

    def record(self, answered):
        with self._lock:
            self._count = 0 if answered else self._count + 1
            if self._count >= self.limit:
                self._count, self._until = 0, time.time() + self.pause


def is_refusal(error):
    """True if Yahoo answered "no" (401, 403, 429), False for a timeout or a network problem."""
    status = getattr(getattr(error, "response", None), "status_code", None)
    return status in (401, 403, 429) or type(error).__name__ == "YFRateLimitError"


info_refusals = Refusals()
_cache = {}                       # key -> (good until, value)
_lock = threading.Lock()


def _cached(key, seconds, load):
    """load()'s value, kept for `seconds`. A failure gives None and is tried again after RETRY_SECONDS."""
    hit = _cache.get(key)
    if hit and time.time() < hit[0]:
        return hit[1]
    try:
        value = load()
    except Exception as e:
        logger.warning("Yahoo data for %s unavailable: %s: %s", key, type(e).__name__, e)
        value = None
    with _lock:
        if len(_cache) >= CACHE_SIZE:
            _cache.clear()
        _cache[key] = (time.time() + (seconds if value is not None else RETRY_SECONDS), value)
    return value


def _number(value):
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _round(value, digits):
    return round(value, digits) if value is not None else None


# ─── Yahoo ────────────────────────────────────────────────────────
def read_accounts(body):
    """Yahoo's answer as {type: [(date "YYYY-MM-DD", value, currency)]}, oldest first."""
    out = {}
    for item in (body.get("timeseries") or {}).get("result") or []:
        kind = item["meta"]["type"][0]
        rows = [(r["asOfDate"], _number((r.get("reportedValue") or {}).get("raw")), r.get("currencyCode"))
                for r in item.get(kind) or [] if r]
        rows = sorted(r for r in rows if r[1] is not None)
        if rows:
            out[kind] = rows
    return out


def fetch_accounts(symbol):
    from yfinance.data import YfData
    now = int(time.time())
    r = YfData().get(ACCOUNTS_URL + symbol, timeout=TIMEOUT, params={
        "symbol": symbol, "type": ",".join(ACCOUNT_TYPES), "period1": now - 2 * 366 * 86400, "period2": now})
    r.raise_for_status()
    return read_accounts(r.json())


def fetch_profile(symbol):
    """Sector and industry, from Yahoo's search."""
    import yfinance as yf
    for q in yf.Search(symbol, max_results=5, news_count=0, timeout=TIMEOUT).quotes:
        if str(q.get("symbol", "")).upper() == symbol:
            return {"sector": q.get("sector"), "industry": q.get("industry")}
    return {}


def fetch_rate(currency, into):
    import yfinance as yf
    rate = _number(yf.Ticker(f"{currency}{into}=X").fast_info.last_price)
    if not rate or rate <= 0:
        raise ValueError(f"no exchange rate for {currency} to {into}")
    return rate


def _rate(currency, into):
    if not currency or not into or currency == into:
        return 1.0
    return _cached(f"{currency}{into}=X", RATE_SECONDS, lambda: fetch_rate(currency, into))


def _yahoo_info(ticker):
    """Yahoo's ready-made details, or {} when it refuses them."""
    if info_refusals.paused():
        return {}
    try:
        info = ticker.info or {}
    except Exception as e:
        logger.info("Yahoo's company details failed: %s: %s", type(e).__name__, e)
        if not is_refusal(e):
            return {}
        info = {}
    answered = bool(info.get("quoteType"))      # refused: yfinance logs the 401 and gives next to nothing
    info_refusals.record(answered)
    return info if answered else {}


# ─── Figures ──────────────────────────────────────────────────────
def from_info(info, currency):
    """Our figures from Yahoo's ready-made details."""
    debt = _number(info.get("debtToEquity"))            # Yahoo gives a percentage: 44.3 means 0.443
    revenue = _number(info.get("totalRevenue"))         # in the currency of the accounts (Infosys: dollars)
    rate = _rate(info.get("financialCurrency"), currency) if revenue is not None else None
    return {
        "name": info.get("longName"), "sector": info.get("sector"), "industry": info.get("industry"),
        "pe_ratio": _number(info.get("trailingPE")), "eps": _number(info.get("trailingEps")),
        "revenue": revenue * rate if revenue is not None and rate else None,
        "profit_margin": _number(info.get("profitMargins")),
        "debt_to_equity": _round(debt / 100 if debt is not None else None, 4),
        "roe": _number(info.get("returnOnEquity")), "dividend_yield": _number(info.get("dividendYield")),
    }


def from_accounts(symbol, accounts, shares, price, currency, today=None):
    """P/E, EPS, revenue, margin, ROE and debt / equity from reported accounts. None where
    a figure can't be worked out, or would mislead (see the top of this file)."""
    out = dict.fromkeys(("pe_ratio", "eps", "revenue", "profit_margin", "debt_to_equity", "roe"))
    profits = accounts.get("trailingNetIncomeCommonStockholders")
    oldest = ((today or date.today()) - timedelta(days=MAX_AGE_DAYS)).isoformat()
    if not profits or profits[-1][0] < oldest:
        return out
    day, profit, reported_in = profits[-1]

    def on(kind, when):
        return next((v for d, v, _ in accounts.get(kind, []) if d == when), None)

    one_off = on("trailingNetIncomeDiscontinuousOperations", day) or 0.0
    lasting = profit - one_off
    rate = _rate(reported_in, currency)

    home_listed = symbol.endswith((".NS", ".BO")) or reported_in == currency
    if shares and rate and home_listed:
        eps = lasting * rate / shares
        out["eps"] = round(eps, 2)
        if eps > 0 and price:
            out["pe_ratio"] = round(price / eps, 2)

    if "annualNetLoan" in accounts or "annualTotalDeposits" in accounts:
        return out                                      # a bank, lender or insurer

    revenue = on("trailingTotalRevenue", day) or on("trailingOperatingRevenue", day)
    if revenue and revenue > 0:
        out["profit_margin"] = round(lasting / revenue, 4)
        out["revenue"] = revenue * rate if rate else None

    def balance(kind):                                  # {date: value}, quarterly first
        return {d: v for prefix in ("annual", "quarterly") for d, v, _ in accounts.get(prefix + kind, [])}

    equity, debt, total = balance("StockholdersEquity"), balance("TotalDebt"), balance("TotalEquityGrossMinorityInterest")
    if equity.get(day, 0) > 0:
        year_before = [v for d, v in equity.items() if 330 <= (date.fromisoformat(day) - date.fromisoformat(d)).days <= 400 and v > 0]
        out["roe"] = round(lasting / ((equity[day] + year_before[-1]) / 2 if year_before else equity[day]), 4)
    both = [d for d in debt if total.get(d, 0) > 0 and d >= oldest]
    if both:
        out["debt_to_equity"] = round(debt[max(both)] / total[max(both)], 4)
    return out


def _shares(ticker):
    try:
        return _number(ticker.fast_info.shares)
    except Exception:
        return None


def get_details(ticker, symbol, price, currency, dividends=None, name=None):
    """All of FIELDS for one share; "N/A" where Yahoo has nothing we can use.
    `dividends` is what one share paid over the last year, if known; `name` is a fallback."""
    symbol = symbol.upper()
    info = _yahoo_info(ticker)
    if info:
        out = from_info(info, currency)
    else:
        accounts = _cached(f"accounts {symbol}", ACCOUNTS_SECONDS, lambda: fetch_accounts(symbol)) or {}
        out = from_accounts(symbol, accounts, _shares(ticker) if accounts else None, price, currency)
        out.update(_cached(f"profile {symbol}", ACCOUNTS_SECONDS, lambda: fetch_profile(symbol)) or {})
        if accounts and dividends is not None and price:
            out["dividend_yield"] = round(dividends / price * 100, 2)
    out["name"] = out.get("name") or name or symbol
    return {k: "N/A" if out.get(k) is None else out[k] for k in FIELDS}


def get_pe(ticker, symbol, price, currency):
    """The P/E ratio alone, for the Screener. None when there isn't one."""
    symbol = symbol.upper()
    info = _yahoo_info(ticker)
    if info:
        pe = _number(info.get("trailingPE"))
    else:
        accounts = _cached(f"accounts {symbol}", ACCOUNTS_SECONDS, lambda: fetch_accounts(symbol)) or {}
        pe = from_accounts(symbol, accounts, _shares(ticker) if accounts else None, price, currency)["pe_ratio"]
    return round(pe, 2) if pe else None
