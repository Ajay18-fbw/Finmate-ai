"""What the AI stock report is told, and the day's figures it is given. Offline: no Yahoo, no AI.

The report once asked for VWAP, 15-minute candles, weekly pivots and promoter holding without
giving them, and the AI made them up. These tests keep the prompt to figures it really has.
"""
import importlib
import re
import sys
import types
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

try:
    import pandas as pd
except ImportError:  # pragma: no cover
    pd = None

IST = timezone(timedelta(hours=5, minutes=30))
STYLES = ("intraday", "swing", "positional", "longterm")
HEADINGS = {
    "stock": ["1. EXECUTIVE SUMMARY", "2. TECHNICAL SETUP", "3. PRICE ACTION", "4. RISK ASSESSMENT", "5. TRADE TODAY VERDICT"],
    "crypto": ["1. EXECUTIVE SUMMARY", "2. TECHNICAL SETUP", "3. MARKET SENTIMENT", "4. RISK ASSESSMENT", "5. TRADE TODAY VERDICT"],
    "forex": ["1. EXECUTIVE SUMMARY", "2. TECHNICAL SETUP", "3. MACRO FACTORS", "4. RISK ASSESSMENT", "5. TRADE TODAY VERDICT"],
    "commodity": ["1. EXECUTIVE SUMMARY", "2. TECHNICAL SETUP", "3. SUPPLY & DEMAND", "4. RISK ASSESSMENT", "5. TRADE TODAY VERDICT"],
    "index": ["1. EXECUTIVE SUMMARY", "2. TECHNICAL SETUP", "3. MARKET BREADTH & MACRO", "4. RISK ASSESSMENT", "5. MARKET OUTLOOK"],
}

SESSION = {
    "date": "2026-12-24", "is_today": False, "is_live": False, "open": 300.0, "high": 304.3, "low": 295.45,
    "previous_close": 303.9, "gap_pct": -1.28, "vwap": 298.41, "range_pct": 3.0, "average_range_pct": 1.85,
    "last_hour": {"start": 296.6, "end": 295.9, "high": 296.85, "low": 295.55},
}
SHARE = {
    "symbol": "ITC.NS", "name": "ITC Limited", "asset_type": "stock", "currency": "INR",
    "sector": "Consumer Defensive", "industry": "Tobacco",
    "current_price": 296.5, "price_change_1d": -2.44, "price_change_1m": -4.12, "price_change_1y": -23.52,
    "52w_high": 387.69, "52w_low": 255.0, "volume": 13117553, "average_volume": 13585837, "market_cap": 3.72e12,
    "ma50": 287.4, "ma200": 310.0, "rsi": 42.71, "rsi_signal": "Neutral", "macd": -2.89, "macd_signal": "Bearish 🔴",
    "bb_upper": 309.36, "bb_lower": 295.9, "support": 284.05, "resistance": 310.55, "trend": "Downtrend 🔴",
    "pe_ratio": 18.4, "eps": 16.11, "revenue": 7.5e11, "profit_margin": 0.2571, "debt_to_equity": 0.0044,
    "roe": 0.284, "dividend_yield": 4.86, "history_from": "2000-01-01", "session": SESSION,
}
ai_report = None


def setUpModule():
    """Import ai_report with a stand-in for ai_client, so .env isn't read and no AI can be called."""
    global ai_report
    fake = types.ModuleType("ai_client")
    fake.complete = lambda *a, **k: "no AI in tests"
    with mock.patch.dict(sys.modules, {"ai_client": fake}):
        sys.modules.pop("ai_report", None)
        ai_report = importlib.import_module("ai_report")


def share(**changes):
    return {**SHARE, **changes}


def session(**changes):
    return {k: v for k, v in {**SESSION, **changes}.items() if v is not None}


def prompt(data, style="intraday"):
    return ai_report.build_prompt(data, style)


class FactsTest(unittest.TestCase):
    """Figures and comparisons are stated in the prompt, so the AI doesn't work them out."""

    def test_the_day_is_given_in_figures(self):
        p = prompt(SHARE)
        for line in ("Previous close: ₹303.9", "Open: ₹300, a gap DOWN of 1.28% from the previous close",
                     "Day's high: ₹304.3, the price is ₹7.8 BELOW the day's high",
                     "Day's low: ₹295.45, the price is ₹1.05 ABOVE the day's low",
                     "Day's range, low to high: 3.00%, WIDER than its 20-day average of 1.85%",
                     "VWAP: ₹298.41, the price is ₹1.91 BELOW the VWAP",
                     "Last hour: from ₹296.6 to ₹295.9 (-0.24%), between ₹295.55 and ₹296.85"):
            self.assertIn(line, p)

    def test_price_against_the_averages(self):
        p = prompt(SHARE)
        self.assertIn("MA50 (50-day average): ₹287.4, the price is ₹9.1 ABOVE MA50", p)
        self.assertIn("MA200 (200-day average): ₹310, the price is ₹13.5 BELOW MA200", p)
        self.assertIn("MA50 is BELOW MA200", p)
        self.assertIn("MA50 is ABOVE MA200", prompt(share(ma200=280.0)))
        self.assertIn("₹296.4, the price is ₹0.1 ABOVE MA50", prompt(share(ma50=296.4)))
        self.assertIn("₹296.5, the price is level with MA50", prompt(share(ma50=296.5)))

    def test_price_against_other_levels(self):
        p = prompt(SHARE)
        for line in ("\nSupport: ₹284.05, the price is ₹12.45 ABOVE support\n(Support is the lowest close of the last 30 trading days)\n",
                     "\nResistance: ₹310.55, the price is ₹14.05 BELOW resistance\n(Resistance is the highest close",
                     "Bollinger upper band: ₹309.36, the price is ₹12.86 BELOW the upper band",
                     "Bollinger lower band: ₹295.9, the price is ₹0.6 ABOVE the lower band",
                     "52-week high: ₹387.69, the price is 23.52% BELOW the 52-week high",
                     "52-week low: ₹255, the price is 16.27% ABOVE the 52-week low"):
            self.assertIn(line, p)
        self.assertIn("the price is 9.1 points ABOVE MA50", prompt(share(asset_type="index")))
        self.assertIn("The price is INSIDE the Bollinger Bands", p)
        self.assertIn("OUTSIDE the Bollinger Bands, below the lower one", prompt(share(bb_lower=297.0)))
        self.assertIn("OUTSIDE the Bollinger Bands, above the upper one", prompt(share(bb_upper=296.0)))

    def test_at_a_30_day_low_or_high(self):
        """The lowest close is then today's own price: not a support, so it isn't called one."""
        for style in STYLES:
            low = prompt(share(support=296.5), style)
            self.assertIn("The price is at its lowest of the last 30 trading days, so there is no support below it to name", low)
            self.assertNotIn("Support: ", low)
            self.assertNotIn("near support", low)
            self.assertIn("Resistance: ₹310.55", low)
        high = prompt(share(resistance=296.5), "swing")
        self.assertIn("at its highest of the last 30 trading days, so there is no resistance above it to name", high)
        self.assertNotIn("Target: near resistance", high)

    def test_sign_of_macd(self):
        self.assertIn("MACD: -2.89, NEGATIVE (below zero), BELOW its signal line (bearish)", prompt(SHARE))
        self.assertIn("MACD: 2.89, POSITIVE (above zero), ABOVE its signal line (bullish)",
                      prompt(share(macd=2.89, macd_signal="Bullish 🟢")))
        self.assertIn("MACD: 0, BELOW its signal line", prompt(share(macd=-0.0)))

    def test_rsi_zone(self):
        self.assertIn("RSI (14 days): 42.71 (neutral", prompt(SHARE))
        self.assertIn("(overbought", prompt(share(rsi=75.0)))
        self.assertIn("(oversold", prompt(share(rsi=25.0)))

    def test_volume_against_its_average(self):
        self.assertIn("Volume: 13,117,553, 0.97 times its 20-day average of 13,585,837", prompt(SHARE))
        live = prompt(share(session=session(is_today=True, is_live=True)))
        # part of a day against full days would mislead
        self.assertIn("Volume so far today: 13,117,553 (the day isn't over, so don't call it low or high)\n", live)
        self.assertNotIn("13,585,837", live)
        self.assertNotIn("volume above its average", live)
        self.assertIn("Day's range so far, low to high: 3.00%, already WIDER than a full day's average of 1.85%", live)
        busy = prompt(share(volume=2e7, session=session(is_today=True, is_live=True, range_pct=1.2)))
        self.assertIn("Volume so far today: 20,000,000, already ABOVE a full day's average of 13,585,837", busy)
        self.assertIn("Day's range so far, low to high: 1.20%\n", busy)

    def test_which_day_it_was(self):
        closed = prompt(SHARE)
        self.assertIn("LAST TRADING DAY (Thu 24 Dec 2026, not today", closed)
        self.assertIn("Change on the last trading day: -2.44%", closed)
        self.assertIn("write a plan for the next trading day", closed)
        live = prompt(share(session=session(is_today=True, is_live=True)))
        self.assertIn("TODAY SO FAR (Thu 24 Dec 2026, market open)", live)
        self.assertIn("Change today: -2.44%", live)
        self.assertNotIn("next trading day", live)
        self.assertIn("TODAY (Thu 24 Dec 2026, market closed)", prompt(share(session=session(is_today=True))))

    def test_accounts_are_in_readable_units(self):
        p = prompt(SHARE, "longterm")
        for line in ("Market cap: ₹3.72 lakh crore", "Revenue (last 12 months): ₹75,000.00 crore", "Profit margin: 25.71%",
                     "ROE: 28.40%", "Dividend yield: 4.86%", "P/E ratio: 18.40"):
            self.assertIn(line, p)
        self.assertIn("Market cap: $3.50 trillion", prompt(share(currency="USD", market_cap=3.5e12)))
        self.assertNotIn("FUNDAMENTAL DATA", prompt(SHARE, "swing"))

    def test_the_shares_own_currency(self):
        p = prompt(share(symbol="AAPL", currency="USD"))
        self.assertIn("Entry Price: $X", p)
        self.assertNotIn("₹", p)
        self.assertIn("Entry Price: ₹X", prompt(SHARE))

    def test_small_prices_keep_their_digits(self):
        p = prompt(share(asset_type="crypto", currency="USD", current_price=0.04869, ma50=0.054002))
        self.assertIn("Latest price: $0.04869", p)
        self.assertIn("$0.054002, the price is $0.005312 BELOW MA50", p)
        p = prompt(share(asset_type="crypto", currency="USD", current_price=0.0000032145, ma50=0.0000035))
        self.assertIn("Latest price: $0.0000032145", p)
        self.assertIn("$0.0000035, the price is $0.0000002855 BELOW MA50", p)

    def test_new_listing(self):
        """Three weeks of prices: the 1-month change is unknown and "1 year" is since the listing."""
        started = (datetime.now() - timedelta(days=21)).date()
        p = prompt(share(price_change_1m=0, price_change_1y=12.5, ma50=None, ma200=None, history_from=started.isoformat()))
        self.assertNotIn("1 month", p)
        self.assertNotIn("over 1 year", p)
        self.assertRegex(p, r"Change since its first price here on \w{3} \d+ \w{3} \d{4}: \+12\.50%")


class MissingFiguresTest(unittest.TestCase):
    """A figure we don't have is neither shown nor asked for."""

    def test_vwap_is_only_mentioned_when_known(self):
        self.assertIn("VWAP", prompt(SHARE))
        self.assertNotIn("VWAP", prompt(share(session=session(vwap=None))))
        self.assertNotIn("VWAP", prompt(share(session=None)))
        for style in STYLES[1:]:                                  # and it only matters within a day
            self.assertNotIn("VWAP", prompt(SHARE, style))

    def test_no_session(self):
        for data in (share(session=None), {k: v for k, v in SHARE.items() if k != "session"}):
            p = prompt(data)
            for words in ("TODAY SO FAR", "LAST TRADING DAY", "Day's high", "the day's high", "the open", "Previous close",
                          "the previous close", "last hour", "next trading day"):
                self.assertNotIn(words, p)
            self.assertIn("Look first at support and resistance", p)

    def test_no_ma200(self):
        for style in STYLES:
            self.assertNotIn("MA200", prompt(share(ma200=None), style))
        self.assertIn("MA50 above MA200 supports a buy", prompt(SHARE, "positional"))

    def test_missing_accounts(self):
        bank = share(revenue="N/A", profit_margin="N/A", debt_to_equity="N/A", roe="N/A")
        p = prompt(bank, "longterm")
        self.assertIn("What P/E ratio, EPS and Dividend yield say about", p)
        for words in ("Revenue", "ROE", "Debt / equity", "Profit margin"):
            self.assertNotIn(words, p)
        none = prompt(share(**dict.fromkeys(ai_report.ACCOUNTS, "N/A")), "longterm")
        self.assertIn("accounts were not available", none)
        self.assertNotIn("FUNDAMENTAL DATA", none)
        self.assertIn("3. FUNDAMENTALS", none)

    def test_nothing_known_but_the_price(self):
        """No None, nan or N/A reaches the AI, whatever is missing."""
        for asset_type in [*HEADINGS, "something new"]:
            for style in STYLES:
                for data in ({"symbol": "X", "name": "X", "asset_type": asset_type, "currency": "INR", "current_price": 10.0},
                             {**dict.fromkeys(SHARE), "symbol": "X", "name": "X", "asset_type": asset_type},
                             {**dict.fromkeys(SHARE, float("nan")), "symbol": "X", "name": "X", "asset_type": asset_type,
                              "currency": None, "sector": "N/A", "industry": "N/A", "session": None, "history_from": None,
                              "macd_signal": None}):
                    p = prompt(data, style)
                    self.assertNotRegex(p, r"\bNone\b|\bnan\b|N/A", f"{asset_type} {style}")
                    self.assertNotRegex(p, r"MA50|RSI|VWAP|Bollinger|MACD:", f"{asset_type} {style}")

    def test_no_volume_for_currencies_and_indices(self):
        self.assertNotIn("Volume", prompt(share(asset_type="forex", volume=0)))
        self.assertNotIn("Volume", prompt(share(asset_type="index", volume=201800)))      # Yahoo's units are unclear


class AsksTest(unittest.TestCase):
    """What the AI is asked to write, for every style and kind of asset."""

    def test_never_asks_for_what_it_is_not_given(self):
        unknown = ("15min", "15-min", "1hr", "4hr", "hourly", "pre-market", "weekly", "pivot", "pip", "promoter",
                   "governance", "golden cross", "revenue growth", "margin expansion", "intrinsic value",
                   "sector strength", "sector in favor", "dividend history")
        for asset_type in HEADINGS:
            for style in STYLES:
                p = prompt(share(asset_type=asset_type), style).lower()
                asked = p.split("trading style selected")[1]
                for words in unknown:
                    self.assertNotIn(words, p, f"{asset_type} {style}")
                for words in ("divergence", "crossover", "candle"):    # named once, in the rules, as not allowed
                    self.assertNotIn(words, asked, f"{asset_type} {style}")

    def test_only_given_figures_may_be_used(self):
        for asset_type in [*HEADINGS, "something new"]:
            for style in STYLES:
                p = prompt(share(asset_type=asset_type), style)
                self.assertIn("The figures above are the only market data you have", p)
                self.assertIn("State no other price, level, average", p)
                if asset_type in ("crypto", "forex", "commodity", "index"):
                    self.assertIn("You have not been told how any of them stand now", p)
                    self.assertIn(f'like "{ai_report.EXAMPLES[asset_type]}"', p)
                self.assertIn("Entry, stop loss, targets, position size, confidence and risk score are your own suggestions", p)
                self.assertLess(p.index("Latest price"), p.index("RULES ABOUT FIGURES"))

    def test_sections_and_verdict_line_are_unchanged(self):
        for asset_type, headings in HEADINGS.items():
            p = prompt(share(asset_type=asset_type))
            self.assertEqual(re.findall(r"^\d\. [A-Z &]+$", p, re.M), headings)
            options = "BULLISH, NEUTRAL, BEARISH" if asset_type == "index" else "BUY, HOLD, SELL, AVOID"
            self.assertTrue(p.endswith(f"where <WORD> is one of {options}. Nothing after it."))
        for style, verdict in (("swing", "SWING TRADE"), ("positional", "POSITIONAL TRADE"), ("longterm", "INVESTMENT")):
            p = prompt(SHARE, style)
            self.assertIn(f"5. {verdict} VERDICT", p)
            self.assertIn("3. PRICE ACTION" if style == "swing" else "3. FUNDAMENTALS", p)

    def test_levels_are_asked_for_with_every_verdict(self):
        for asset_type in ("stock", "crypto", "forex", "commodity"):
            p = prompt(share(asset_type=asset_type))
            self.assertIn("Every X is a number", p)
            self.assertIn("for SELL the stop loss is above the entry and the targets below it", p)
        self.assertIn("Only these two lines, with a number for every X", prompt(share(asset_type="index")))

    def test_company_guidance_is_for_shares_only(self):
        for asset_type in ("crypto", "forex", "commodity", "index"):
            for style in ("positional", "longterm"):
                p = prompt(share(asset_type=asset_type), style)
                for words in ("Business moat", "The company's figures", "FUNDAMENTAL DATA", "Valuation"):
                    self.assertNotIn(words, p)

    def test_unknown_style_is_swing(self):
        self.assertEqual(prompt(SHARE, "yolo"), prompt(SHARE, "swing"))

    def test_generate_report_sends_the_prompt(self):
        with mock.patch.object(ai_report, "complete", return_value="the report") as complete, mock.patch("builtins.print"):
            self.assertEqual(ai_report.generate_report(SHARE, "intraday"), "the report")
        (messages,), options = complete.call_args
        self.assertEqual(messages, [{"role": "user", "content": prompt(SHARE)}])
        self.assertLessEqual(options["temperature"], 0.3)


class CompareTest(unittest.TestCase):
    """The Compare page: who leads on each measure is worked out here, not by the AI."""
    TCS = share(symbol="TCS.NS", name="Tata Consultancy Services Limited", current_price=2453.8, price_change_1y=-21.28,
                price_change_1m=-4.61, ma50=2511.74, ma200=2326.08, rsi=26.8, macd=-4.23, pe_ratio=17.200336, **{"52w_high": 3159.25})
    ITC = share(price_change_1m=-2.31, ma200=284.52, rsi=44.05, macd_signal="Bullish 🟢", pe_ratio=19.75, price_change_1y=-22.46)

    def compare(self, a=None, b=None, **changes):
        return ai_report.build_compare_prompt(a or self.TCS, {**(b or self.ITC), **changes})

    def test_who_leads_is_stated(self):
        p, tcs, itc = self.compare(), "Tata Consultancy Services Limited", "ITC Limited"
        for line in (f"- Latest price (a lower price doesn't mean cheaper): {tcs} ₹2,453.8, {itc} ₹296.5\n",
                     f"- Change over 1 year: {tcs} -21.28%, {itc} -22.46%. {tcs} did better\n",
                     f"- Change over 1 month: {tcs} -4.61%, {itc} -2.31%. {itc} did better\n",
                     f"- Below its 52-week high by: {tcs} 22.33%, {itc} 23.52%. {tcs} is closer to its high\n",
                     f"- Price against its MA200: {tcs} is ABOVE it (uptrend), {itc} is ABOVE it (uptrend)\n",
                     f"- Price against its MA50: {tcs} is BELOW it, {itc} is ABOVE it\n",
                     f"- RSI: {tcs} 26.8 (oversold), {itc} 44.05 (neutral). {itc} has had the stronger recent price moves\n",
                     f"- MACD: {tcs} is BELOW its signal line (bearish), {itc} is ABOVE its signal line (bullish)\n",
                     f"- P/E ratio: {tcs} 17.20, {itc} 19.75. {tcs} has the lower P/E"):
            self.assertIn(line, p)

    def test_swapping_the_two_changes_no_leader(self):
        leaders = lambda p: {line.split(":")[0]: line.split(". ")[-1] for line in p.split("\n") if line.startswith("- ") and "%. " in line}
        self.assertEqual(leaders(self.compare(self.TCS, self.ITC)), leaders(self.compare(self.ITC, self.TCS)))
        self.assertEqual(len(leaders(self.compare())), 3)

    def test_a_measure_only_one_has_is_left_out(self):
        self.assertNotIn("P/E ratio", self.compare(pe_ratio="N/A"))
        self.assertNotIn("P/E ratio", self.compare(asset_type="commodity"))
        self.assertNotIn("MA200", self.compare(ma200=None))
        self.assertNotIn("- RSI", self.compare(rsi=float("nan")))
        self.assertIn("P/E ratio", self.compare())

    def test_a_new_listing_has_no_year_to_compare(self):
        started = (datetime.now() - timedelta(days=90)).date().isoformat()
        p = self.compare(history_from=started)
        self.assertNotIn("1 year", p)
        self.assertNotIn("52-week", p)
        self.assertIn("1 month", p)

    def test_level_and_different_currencies(self):
        self.assertIn("26.8 (oversold). They are level", self.compare(rsi=26.8))
        p = self.compare(currency="USD", current_price=345.67)
        self.assertIn("₹2,453.8, ITC Limited $345.67", p)
        self.assertIn("1.0675 USD", self.compare(asset_type="forex", currency="USD", current_price=1.0675))

    def test_rules_and_winner_line(self):
        p = self.compare()
        for words in ("The figures above are the only market data you have", "State no other price, level, average",
                      "only where a line above says so", "Give no entry price, target or stop loss"):
            self.assertIn(words, p)
        self.assertNotIn("your own suggestions", p)
        self.assertIn("don't go through them one by one", p)      # the page shows them in a table
        self.assertTrue(p.endswith("WINNER: Tata Consultancy Services Limited\nWINNER: ITC Limited"))

    def test_the_same_company_on_two_exchanges(self):
        p = self.compare(self.ITC, symbol="ITC.BO")
        self.assertTrue(p.endswith("WINNER: ITC Limited (ITC.NS)\nWINNER: ITC Limited (ITC.BO)"))

    def test_nothing_known(self):
        empty = {**dict.fromkeys(SHARE), "symbol": "X", "name": None}
        self.assertNotRegex(self.compare(empty, empty), r"\bNone\b|\bnan\b|N/A")


@unittest.skipIf(pd is None, "pandas not installed")
class DayLevelsTest(unittest.TestCase):
    """The day's open, high, low, previous close and VWAP, from Yahoo's prices."""
    DAY = datetime(2026, 12, 24, tzinfo=IST)                      # a Thursday

    def daily(self, days=30, **last):
        rows = [{"Open": 100.0, "High": 102.0, "Low": 99.0, "Close": 101.0, "Volume": 1000} for _ in range(days)]
        rows[-1] = {"Open": 104.03, "High": 110.0, "Low": 100.0, "Close": 108.0, "Volume": 5000, **last}
        return pd.DataFrame(rows, index=pd.DatetimeIndex([self.DAY - timedelta(days=days - 1 - i) for i in range(days)]))

    def candles(self, count=20, volumes=None, day=None):
        start = (day or self.DAY).replace(hour=9, minute=15)
        rows = [{"Open": 100.0 + i, "High": 101.0 + i, "Low": 99.0 + i, "Close": 100.0 + i,
                 "Volume": volumes[i] if volumes else 10} for i in range(count)]
        return pd.DataFrame(rows, index=pd.DatetimeIndex([start + timedelta(minutes=5 * i) for i in range(count)]))

    def levels(self, daily=None, candles=None, asset_type="stock", symbol="ITC.NS", now=None, **kw):
        from day_levels import day_levels
        return day_levels(self.daily() if daily is None else daily, candles, asset_type, symbol,
                          now=now or self.DAY.replace(hour=18), **kw)

    def test_open_high_low_and_previous_close(self):
        s = self.levels()["session"]
        self.assertEqual((s["open"], s["high"], s["low"], s["previous_close"], s["gap_pct"]), (104.03, 110.0, 100.0, 101.0, 3.0))
        self.assertEqual(s["date"], "2026-12-24")
        self.assertEqual((s["range_pct"], s["average_range_pct"]), (10.0, 3.03))

    def test_vwap_is_weighted_by_volume(self):
        volumes = [30] + [10] * 8 + [0]                           # typical prices 100, 101 ... 109
        s = self.levels(candles=self.candles(10, volumes))["session"]
        self.assertEqual(s["vwap"], round((100 * 30 + 10 * sum(range(101, 109))) / 110, 2))

    def test_no_vwap_without_enough_volume(self):
        for candles in (None, self.candles(0), self.candles(10, [0] * 10), self.candles(10, [10] * 7 + [0] * 3)):
            self.assertNotIn("vwap", self.levels(candles=candles)["session"])

    def test_vwap_for_shares_only(self):
        for asset_type, symbol in (("index", "^NSEI"), ("crypto", "BTC-USD"), ("forex", "INR=X"), ("commodity", "GC=F")):
            s = self.levels(candles=self.candles(), asset_type=asset_type, symbol=symbol)["session"]
            self.assertNotIn("vwap", s)
            self.assertIn("last_hour", s)

    def test_candles_from_another_day_are_not_used(self):
        s = self.levels(candles=self.candles(day=self.DAY + timedelta(days=1)))["session"]
        self.assertNotIn("vwap", s)
        self.assertNotIn("last_hour", s)

    def test_last_hour(self):
        s = self.levels(candles=self.candles(20))["session"]      # the last 12 candles open at 108 ... 119
        self.assertEqual(s["last_hour"], {"start": 108.0, "end": 119.0, "high": 120.0, "low": 107.0})
        self.assertNotIn("last_hour", self.levels(candles=self.candles(5))["session"])

    def test_today_or_an_earlier_day(self):
        from market_utils import get_market_status  # noqa: F401  (day_levels asks it whether the market is open)
        with mock.patch("day_levels.get_market_status", return_value={"is_open": True}):
            s = self.levels(now=self.DAY.replace(hour=11))["session"]
            self.assertEqual((s["is_today"], s["is_live"]), (True, True))
            s = self.levels(now=self.DAY + timedelta(days=3))["session"]
            self.assertEqual((s["is_today"], s["is_live"]), (False, False))
        with mock.patch("day_levels.get_market_status", return_value={"is_open": False}):
            s = self.levels()["session"]
            self.assertEqual((s["is_today"], s["is_live"]), (True, False))

    def test_a_day_without_trading(self):
        self.assertIsNone(self.levels(self.daily(Open=92.93, High=92.93, Low=92.93, Close=92.93, Volume=0))["session"])
        self.assertIsNone(self.levels(self.daily(High=float("nan")))["session"])

    def test_average_volume_leaves_out_the_last_day(self):
        self.assertEqual(self.levels()["average_volume"], 1000)
        self.assertIsNone(self.levels(self.daily(days=15))["average_volume"])      # a new listing
        no_volume = self.daily()
        no_volume["Volume"] = 0
        self.assertIsNone(self.levels(no_volume)["average_volume"])

    def test_first_day_of_a_share(self):
        out = self.levels(self.daily(days=1))
        self.assertEqual(out["history_from"], "2026-12-24")
        self.assertNotIn("previous_close", out["session"])


@unittest.skipIf(pd is None, "pandas not installed")
class StockDataTest(unittest.TestCase):
    """get_stock_data() passes the day's figures on, and a failure there doesn't lose the rest."""

    def fetch(self, candles, symbol="ITC.NS", scale=1.0, days=366, metadata=None, dividend_on=None):
        try:
            stock_data = importlib.import_module("stock_data")
        except ImportError:  # pragma: no cover
            self.skipTest("yfinance not installed")
        index = pd.DatetimeIndex([datetime(2026, 12, 24, tzinfo=IST) - timedelta(days=days - 1 - i) for i in range(days)])
        close = pd.Series([(100 + i % 7 + i / 10) * scale for i in range(days)], index=index)
        daily = pd.DataFrame({"Open": close, "High": close * 1.01, "Low": close * 0.99, "Close": close, "Volume": 1000, "Dividends": 0.0})
        if dividend_on:              # Yahoo adds a row without prices on a dividend date it has no prices for
            daily.loc[pd.Timestamp(dividend_on, tz=IST)] = {"Volume": 0, "Dividends": 8.0}
            daily = daily.sort_index()

        class Ticker:
            history_metadata = metadata or {}
            fast_info = types.SimpleNamespace(last_price=float(close.iloc[-1]), currency="INR", last_volume=1000, market_cap=1e9)

            def __init__(self, symbol):
                pass

            def history(self, period, interval="1d"):
                if interval == "1d":
                    return daily
                if isinstance(candles, Exception):
                    raise candles
                return candles
        with mock.patch.object(stock_data.yf, "Ticker", Ticker), mock.patch("builtins.print"), \
                mock.patch.object(stock_data.company_details, "get_details", return_value={"name": "ITC"}) as details:
            data = stock_data.get_stock_data(symbol)
        self.dividends = details.call_args.kwargs["dividends"] if details.called else None
        return data

    def test_vwap_reaches_the_prompt(self):
        data = self.fetch(DayLevelsTest().candles())
        self.assertEqual(data["session"]["vwap"], 109.5)
        self.assertEqual(len(data["chart_1h"]["close"]), 12)
        self.assertIn("VWAP: ₹109.5,", prompt(data))

    def test_no_candles(self):
        data = self.fetch(RuntimeError("Yahoo is down"))
        self.assertEqual(data["chart_1h"]["close"], [])
        self.assertNotIn("vwap", data["session"])
        self.assertIn("Day's high", prompt(data))
        self.assertNotIn("VWAP", prompt(data))

    def test_day_levels_failing_keeps_the_rest(self):
        with mock.patch("stock_data.day_levels", side_effect=ValueError("odd data")):
            data = self.fetch(DayLevelsTest().candles())
        self.assertIsNotNone(data["rsi"])
        self.assertNotIn("VWAP", prompt(data))

    def test_low_prices_are_not_rounded_away(self):
        data = self.fetch(None, "DOGE-USD", scale=0.0004)
        self.assertGreater(len({data[k] for k in ("current_price", "ma50", "ma200", "support", "resistance")}), 4)
        self.assertEqual(self.fetch(None)["ma50"], round(self.fetch(None)["ma50"], 2))

    def test_very_low_prices_keep_their_digits_in_the_chart_too(self):
        """Shiba Inu: price, averages and levels were all 0.000003, and every candle 0."""
        candles, scale = DayLevelsTest().candles(), 3e-8
        candles[["Open", "High", "Low", "Close"]] *= scale
        data = self.fetch(candles, "SHIB-USD", scale=scale)
        self.assertGreater(len({data[k] for k in ("current_price", "ma50", "ma200", "support", "resistance")}), 4)
        self.assertEqual(len(set(data["chart_1h"]["close"])), 12)
        self.assertEqual(self.fetch(DayLevelsTest().candles())["chart_1h"]["close"][-1], 119.0)

    def test_price_digits(self):
        from market_utils import price_digits
        for price, asset_type, digits in ((295.0, "stock", 2), (1.0, "crypto", 2), (0.0479, "crypto", 6), (0.0000032, "crypto", 10),
                                          (1.0601, "forex", 4), (0.5758, "forex", 6), (0, "stock", 2), (float("nan"), "stock", 2)):
            self.assertEqual(price_digits(price, asset_type), digits, (price, asset_type))

    YAHOO = {"fiftyTwoWeekHigh": 150.0, "fiftyTwoWeekLow": 90.0, "firstTradeDate": datetime(1991, 1, 2, tzinfo=IST)}

    def test_missing_history(self):
        """ITC.BO on 31 December 2026: a blank dividend row in May, then prices from 13 November only.
        The site showed the highest of those as the 52-week high, and "Sideways" for a trend nobody knew."""
        data = self.fetch(None, "ITC.BO", days=33, metadata=self.YAHOO, dividend_on="2026-05-27")
        self.assertEqual((data["52w_high"], data["52w_low"]), (150.0, 90.0))
        for unknown in ("price_change_1y", "ma50", "ma200", "macd", "macd_signal", "trend"):
            self.assertIsNone(data[unknown], unknown)
        for known in ("price_change_1d", "price_change_1m", "rsi", "bb_upper", "support", "resistance"):
            self.assertEqual(data[known], data[known], known)          # NaN is not equal to itself
            self.assertIsNotNone(data[known], known)
        self.assertEqual(data["history_from"], "2026-11-22")
        self.assertEqual(self.dividends, 8.0)                          # the blank row still counts towards the yield
        for style in ("intraday", "swing", "positional", "longterm"):
            p = prompt(data, style).replace("a MACD histogram", "")    # one of the rules
            self.assertIn("52-week high: ₹150,", p)
            for unknown in ("MACD", "MA50", "MA200", "over 1 year", "since its first price"):
                self.assertNotIn(unknown, p, style)

    def test_macd_and_support_return_with_enough_prices(self):
        self.assertIsNone(self.fetch(None, days=59, metadata=self.YAHOO)["macd_signal"])
        self.assertIsNotNone(self.fetch(None, days=60, metadata=self.YAHOO)["macd_signal"])
        self.assertIsNone(self.fetch(None, days=29, metadata=self.YAHOO)["support"])
        self.assertIsNone(self.fetch(None, days=22, metadata=self.YAHOO)["price_change_1m"])

    def test_full_year(self):
        data = self.fetch(None, metadata=self.YAHOO)
        self.assertEqual((data["52w_high"], data["52w_low"]), (150.0, 90.0))
        for key in ("price_change_1y", "ma50", "ma200", "macd", "macd_signal", "trend"):
            self.assertIsNotNone(data[key], key)

    def test_new_listing_keeps_its_figures(self):
        listed = {**self.YAHOO, "firstTradeDate": datetime(2026, 11, 22, tzinfo=IST)}
        data = self.fetch(None, days=33, metadata=listed)
        self.assertIsNotNone(data["macd_signal"])
        self.assertIn("Change since its first price here on Sun 22 Nov 2026", prompt(data, "longterm"))


@unittest.skipIf(pd is None, "pandas not installed")
class PastYearTest(unittest.TestCase):
    """How much of the past year Yahoo's daily prices cover, and the 52-week high and low."""

    def setUp(self):
        self.past = importlib.import_module("day_levels")

    def days(self, count, closes=None):
        index = pd.DatetimeIndex([datetime(2026, 12, 24, tzinfo=IST) - timedelta(days=count - 1 - i) for i in range(count)])
        close = pd.Series(closes or [100.0] * count, index=index)
        return pd.DataFrame({"High": close + 1, "Low": close - 1, "Close": close})

    def missing(self, count, listed=None):
        return self.past.price_history(self.days(count), {"firstTradeDate": listed} if listed else {})[1]

    def test_missing(self):
        old = datetime(1991, 1, 2, tzinfo=IST)
        self.assertFalse(self.missing(366, old))
        self.assertFalse(self.missing(355, old))                       # the year began with holidays
        self.assertTrue(self.missing(340, old))
        self.assertTrue(self.missing(33, old))
        self.assertTrue(self.missing(33))                              # no first date: don't claim a full year
        self.assertFalse(self.missing(33, datetime(2026, 11, 22, tzinfo=IST)))
        self.assertTrue(self.missing(33, datetime(2026, 8, 1, tzinfo=IST)))

    def test_no_prices(self):
        days, missing = self.past.price_history(self.days(3, [float("nan")] * 3), None)
        self.assertTrue(days.empty)
        self.assertFalse(missing)

    def range(self, high=None, low=None, current=100.0, missing=False, closes=None, asset_type="stock", last_low=None):
        days = self.days(3, closes)
        if last_low is not None:
            days.iloc[-1, days.columns.get_loc("Low")] = last_low
        return self.past.year_range(days, {"fiftyTwoWeekHigh": high, "fiftyTwoWeekLow": low}, current, missing, asset_type)

    def test_yahoos_own_figures_come_first(self):
        self.assertEqual(self.range(120.0, 80.0), (120.0, 80.0))
        self.assertEqual(self.range(400.0, 50.0, missing=True), (400.0, 50.0))

    def test_without_yahoos_figures(self):
        self.assertEqual(self.range(), (101.0, 99.0))
        self.assertEqual(self.range(missing=True), (None, None))       # 33 days don't make a 52-week high

    def test_figures_from_before_a_split(self):
        self.assertEqual(self.range(1000.0, 900.0), (101.0, 99.0))

    def test_zeros_before_the_first_trade(self):
        """Gold on 31 December 2026: today's row had a low of 0, and so did the 52-week low."""
        self.assertEqual(self.range(120.0, 80.0, asset_type="commodity", last_low=0.0), (120.0, 80.0))
        self.assertEqual(self.range(asset_type="commodity", last_low=0.0), (101.0, 99.0))

    def test_a_wrong_tick_in_a_currency(self):
        """USD/INR: Yahoo's 52-week low was 85.86, from one tick on a day at 95.7."""
        self.assertEqual(self.range(101.0, 90.0, asset_type="forex", last_low=90.0), (100.0, 100.0))

    def test_a_price_beyond_yahoos_figure(self):
        self.assertEqual(self.range(110.0, 95.0, current=112.0), (112.0, 95.0))
        self.assertEqual(self.range(110.0, 95.0, current=94.0), (110.0, 94.0))
        self.assertEqual(self.range(110.0, 95.0, closes=[100.0, 111.5, 100.0]), (111.5, 95.0))


if __name__ == "__main__":
    unittest.main()
