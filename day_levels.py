"""The last trading day's own figures, worked out from Yahoo's prices for the AI report, and
the checks on how much of the past year those prices cover.

The report used to ask the AI for today's high, low and VWAP without giving them, so it
made them up. A figure that can't be worked out is left out here, and ai_report.py then
doesn't ask for it.
"""
import math
from datetime import datetime, timedelta

from market_utils import get_market_status

AVERAGE_DAYS = 20          # days in the average volume and range
VWAP_MIN_SHARE = 0.8       # of the day's 5-minute candles must have a volume
LAST_HOUR_MIN = 6          # candles needed to describe the last hour
LATE_START_DAYS = 15       # a year of prices may start this late, e.g. after holidays
RANGE_TOLERANCE = 0.25     # Yahoo's 52-week figures may differ this much from its daily prices (dividends do that)


def _number(value, digits):
    value = float(value)
    return round(value, digits) if math.isfinite(value) else None


def price_history(daily, metadata):
    """(daily prices without blank rows, True if part of the past year is missing).

    For many BSE shares Yahoo has only the latest weeks: on 31 December 2026, 14 of 29 had none
    before 13 November, only a blank row on each dividend date. A share that was first traded
    during the year isn't missing anything.
    """
    days = daily.dropna(subset=["Close"])
    if days.empty:
        return days, False
    start = days.index[-1].date() - timedelta(days=365)
    listed = (metadata or {}).get("firstTradeDate")
    if hasattr(listed, "date"):
        start = max(start, listed.date())
    return days, (days.index[0].date() - start).days > LATE_START_DAYS


def year_range(days, metadata, current, missing, asset_type="stock", digits=2):
    """(52-week high, 52-week low), None if unknown. They are Yahoo's own, which it has even when
    the daily prices are missing, and which count the highest and lowest price within a day.
    For currencies they are the highest and lowest close."""
    def pick(official, own):
        official = _number(official or 0, digits)
        if official and (missing or abs(official / own - 1) <= RANGE_TOLERANCE):
            return official
        return None if missing else _number(own, digits)     # e.g. Yahoo's figure is from before a share split

    metadata = metadata or {}
    highs, lows = days["High"], days["Low"][days["Low"] > 0]     # futures have zeros before the day's first trade
    if asset_type == "forex":        # one wrong tick sets Yahoo's: 85.86 rupees to the dollar on 25 May 2026, a day at 95.7
        metadata, highs, lows = {}, days["Close"], days["Close"]
    high = pick(metadata.get("fiftyTwoWeekHigh"), highs.max())
    low = pick(metadata.get("fiftyTwoWeekLow"), lows.min())
    # Yahoo's can be a day behind. Its daily prices have dividends taken off, so an old one can look
    # too low but never too high: only the high can be checked against them.
    return (high and max(high, _number(days["Close"].max(), digits), current)), (low and min(low, current))


def _vwap(candles, digits):
    """Average price paid, weighted by volume. Checked in December 2026 against 1-minute
    candles for 6 Indian and US shares: within 0.07%."""
    volume = candles["Volume"].fillna(0)
    if (volume > 0).mean() < VWAP_MIN_SHARE:       # Yahoo leaves out the volume of the first candle in India
        return None
    typical = (candles["High"] + candles["Low"] + candles["Close"]) / 3
    return _number((typical * volume).sum() / volume.sum(), digits)


def _last_hour(candles, digits):
    recent = candles[candles.index > candles.index[-1] - timedelta(hours=1)]
    if len(recent) < LAST_HOUR_MIN:
        return None
    out = {"start": _number(recent["Open"].iloc[0], digits), "end": _number(recent["Close"].iloc[-1], digits),
           "high": _number(recent["High"].max(), digits), "low": _number(recent["Low"].min(), digits)}
    return out if None not in out.values() else None


def _session(daily, candles, asset_type, symbol, digits, now):
    row, day = daily.iloc[-1], daily.index[-1].date()
    high, low = _number(row["High"], digits), _number(row["Low"], digits)
    if high is None or low is None or high <= low:       # nothing traded, e.g. a currency on a Sunday
        return None
    is_today = day == (now or datetime.now(daily.index.tz)).date()
    out = {
        "date": day.isoformat(),
        "is_today": is_today,
        "is_live": is_today and bool(get_market_status(asset_type, symbol)["is_open"]),
        "open": _number(row["Open"], digits), "high": high, "low": low,
    }
    if len(daily) > 1:
        out["previous_close"] = _number(daily["Close"].iloc[-2], digits)
        if out["open"] and out["previous_close"]:
            out["gap_pct"] = round((out["open"] / out["previous_close"] - 1) * 100, 2)
        out["range_pct"] = round((high - low) / low * 100, 2)
        before = daily.iloc[-1 - AVERAGE_DAYS:-1]
        if len(before) == AVERAGE_DAYS:
            out["average_range_pct"] = _number(((before["High"] - before["Low"]) / before["Low"] * 100).mean(), 2)
    if candles is not None and len(candles):
        candles = candles[[t.date() == day for t in candles.index]]
        if len(candles):
            out["last_hour"] = _last_hour(candles, digits)
            if asset_type == "stock":                    # the volumes of other assets are missing or not their own
                out["vwap"] = _vwap(candles, digits)
    return {k: v for k, v in out.items() if v is not None}


def day_levels(daily, candles, asset_type, symbol, digits=2, now=None):
    """Extra fields for get_stock_data(), from its daily prices and 5-minute candles (or None):

    history_from    first day of the daily prices; less than a year ago for a new listing, or
                    when Yahoo has only the latest weeks (see price_history)
    average_volume  a normal day's volume: the average of the 20 days before the last one
    session         the last trading day: date, is_today, is_live, open, high, low, and when known
                    previous_close, gap_pct (open against it), range_pct (low to high) and its
                    20-day average, vwap, last_hour. None if nothing traded.
    """
    before = daily["Volume"].iloc[-1 - AVERAGE_DAYS:-1]
    enough = len(before) == AVERAGE_DAYS and (before > 0).all()
    return {
        "history_from": daily.index[0].date().isoformat(),
        "average_volume": int(before.mean()) if enough else None,
        "session": _session(daily, candles, asset_type, symbol, digits, now),
    }
