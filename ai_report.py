"""The AI stock report.

The AI only knows what the prompt tells it. Asked for something it isn't given (VWAP, 15-minute
candles, weekly pivots, promoter holding) it makes a figure up, and it gets comparisons and minus
signs wrong. So the prompt:
- gives every figure we have, leaves out the ones we don't, and only asks about what it gives;
- states each comparison (price against MA50, sign of MACD) worked out here in code;
- tells the AI to use no other figure. Entry, stop loss and targets are its own suggestions.
"""
import math
from datetime import date

from ai_client import complete
from market_utils import price_digits
from verdict import VERDICT_LINE_INSTRUCTION


# ─── Trading Style Prompts ────────────────────────────────────────
# "watch": the figures this style looks at first. "focus": (guidance, the fields it needs);
# a line is left out when one of its fields is unknown. "stock" and "accounts" stand for
# any share, and for a share with company accounts.
STYLE_CONTEXT = {
    "intraday": {
        "label"      : "Intraday ⚡",
        "hold_period": "Same day — exit before market close",
        "watch"      : ("open", "high", "previous_close", "vwap", "last_hour", "support", "resistance"),
        "focus"      : [
            ("Entry: an exact price level for the trade", ()),
            ("Exit: same-day target (don't hold overnight)", ()),
            ("Stop Loss: very tight — max 0.5% to 1% below entry", ()),
            ("Target: further from entry than the stop loss is (risk:reward min 1:1)", ()),
            ("Above the VWAP buyers have the upper hand that day, below it sellers do", ("vwap",)),
            ("Volume: a good setup has volume above its average", ("volume", "average_volume")),
            ("Avoid: assets that trade little, and days without direction", ()),
            ("Position size: max 5-10% of capital per trade (leverage risk)", ()),
        ],
        "verdict_label": "TRADE TODAY",
    },
    "swing": {
        "label"      : "Swing 🔄",
        "hold_period": "2 to 10 days",
        "watch"      : ("support", "resistance", "bb_upper", "rsi", "macd"),
        "focus"      : [
            ("Entry: near support, or once the price closes above resistance", ("support", "resistance")),
            ("Hold: 2-10 days, can hold overnight", ()),
            ("Stop Loss: 2-4% below entry", ()),
            ("Target: near resistance or above it (risk:reward min 1:2)", ("resistance",)),
            ("RSI between 40 and 60 leaves room to rise", ("rsi",)),
            ("MACD above its signal line supports a swing entry", ("macd",)),
            ("Bollinger Bands: entry near the lower band, exit near the upper", ("bb_upper", "bb_lower")),
            ("Position size: 10-20% of capital per swing trade", ()),
        ],
        "verdict_label": "SWING TRADE",
    },
    "positional": {
        "label"      : "Positional 📅",
        "hold_period": "Weeks to months (1-6 months)",
        "watch"      : ("ma50", "ma200", "price_change_1m", "price_change_1y"),
        "focus"      : [
            ("Entry: on a pullback towards MA50 in an uptrend", ("ma50",)),
            ("Hold: weeks to months — ride the larger trend", ()),
            ("Stop Loss: 5-8% below entry", ()),
            ("Target: based on the trend continuing (risk:reward 1:3+)", ()),
            ("MA50 above MA200 supports a buy, MA50 below it warns against one", ("ma50", "ma200")),
            ("The company's figures matter too: profit margin, ROE, debt", ("accounts",)),
            ("Position size: 15-25% of portfolio per position", ()),
        ],
        "verdict_label": "POSITIONAL TRADE",
    },
    "longterm": {
        "label"      : "Long-term 🌱",
        "hold_period": "1 year or more",
        "watch"      : ("price_change_1y", "ma200", "52w_high", "52w_low"),
        "focus"      : [
            ("The company's figures come first", ("accounts",)),
            ("Business moat: what the company does and its competitive position, in words only", ("stock",)),
            ("Valuation: what the price asks you to pay for each rupee or dollar of profit", ("accounts", "pe_ratio")),
            ("Dividend: the income it adds", ("accounts", "dividend_yield")),
            ("Technicals are secondary: use dips to accumulate", ()),
            ("SIP approach: buy on every 10-15% correction", ()),
            ("Position size: up to 30-40% of portfolio for high conviction", ()),
            ("Ignore short-term volatility — focus on 3-5 year horizon", ()),
        ],
        "verdict_label": "INVESTMENT",
    },
}

NAMES = {
    "open": "the open", "high": "the day's high and low", "previous_close": "the previous close",
    "vwap": "the VWAP", "last_hour": "the last hour", "support": "support", "resistance": "resistance",
    "bb_upper": "the Bollinger Bands", "rsi": "RSI", "macd": "MACD", "ma50": "MA50", "ma200": "MA200",
    "price_change_1m": "the 1-month change", "price_change_1y": "the 1-year change",
    "52w_high": "the 52-week high", "52w_low": "the 52-week low",
}
TECHNICALS = ("rsi", "macd", "ma50", "ma200", "bb_upper", "support", "resistance")
ACCOUNTS = ("pe_ratio", "eps", "revenue", "profit_margin", "debt_to_equity", "roe", "dividend_yield")
SYMBOLS = {"INR": "₹", "USD": "$", "EUR": "€", "GBP": "£", "JPY": "¥"}

FIGURE_RULES = """
RULES ABOUT FIGURES (these come before everything else):
- The figures above are the only market data you have. Copy them exactly, minus signs included.
- Copy the comparisons too: say above or below as written, not "near" or "around". Call volume low or high, or a range narrow or wide, only if a line above compares it. Don't work out other differences or percentages.
- State no other price, level, average, indicator, volume or percentage as a fact. That includes a MACD histogram. If a figure is not above, don't mention it, not even to say it is missing.
- You have not been shown a chart, candles or news. Don't claim a chart or candle pattern, a divergence, a crossover, a trend on another timeframe, how the price moved within a day (fell, recovered, stayed below), or any recent event.
- What you know about the company or market in general may be used in words, without figures, dates or claims about how things are now.
"""
RULES = FIGURE_RULES + """\
- Entry, stop loss, targets, position size, confidence and risk score are your own suggestions. Give them only where the report asks for them, and never as levels the market has shown.
"""

# The website shows the entry, stop loss and target from the verdict.
FILL_IN = ("Every X is a number. For BUY, HOLD and AVOID the stop loss is below the entry and the targets above it; "
           "for SELL the stop loss is above the entry and the targets below it. For HOLD and AVOID, the entry is the "
           "level at which buying would become worth it")

# For the sections on the wider world, which the AI has no data about.
TENDENCIES = ('Say only how each usually moves it, like "{}". '
              "You have not been told how any of them stand now, so don't say or hint at it")
EXAMPLES = {
    "crypto": "a falling Bitcoin usually pulls other coins down",
    "forex": "higher US interest rates usually lift the dollar against other currencies",
    "commodity": "a stronger dollar usually weighs on commodity prices",
    "index": "higher interest rates usually weigh on share prices",
}


# ─── The figures, as text ─────────────────────────────────────────
def _num(value):
    """A usable number, or None for None, "N/A", NaN and the like."""
    try:
        value = float(value)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _plain(value):
    """13117553.0 -> "13,117,553"; 0.048700 -> "0.0487"; 0.0000032145 stays as it is."""
    text = f"{value:,.{max(6, price_digits(abs(value)))}f}".rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def _big(value, currency):
    """Large amounts in the words people use, so the AI doesn't have to convert them."""
    units = ([(1e12, "lakh crore"), (1e7, "crore"), (1e5, "lakh")] if currency == "INR"
             else [(1e12, "trillion"), (1e9, "billion"), (1e6, "million")])
    for size, name in units:
        if abs(value) >= size:
            return f"{value / size:,.2f} {name}"
    return f"{value:,.0f}"


def _join(names):
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def _against(data, cur, level, name):
    """", the price is ₹9.1 ABOVE MA50". In rupees or points, not per cent: the AI likes to turn it
    round ("MA50 is ₹9.1 below the price"), which would make a percentage wrong."""
    price = _num(data.get("current_price"))
    if price is None or level is None:
        return ""
    gap = round(price - level, max(6, price_digits(price)))
    if not gap:
        return f", the price is level with {name}"
    points = " points" if data.get("asset_type") == "index" else ""
    return f", the price is {cur}{_plain(abs(gap))}{points} {'ABOVE' if gap > 0 else 'BELOW'} {name}"


def _day(text):
    d = date.fromisoformat(text)
    return f"{d:%a} {d.day} {d:%b %Y}"


def _known(data):
    """Names of the fields that have a figure, plus those of the last trading day."""
    session = data.get("session") or {}
    known = {k for k in data if _num(data[k]) is not None}
    known |= {k for k in ("open", "high", "low", "previous_close", "vwap") if _num(session.get(k)) is not None}
    if session.get("last_hour"):
        known.add("last_hour")
    if not _num(data.get("volume")) or data.get("asset_type") == "index":
        known.discard("volume")                      # 0 for currencies, and in odd units for indices
    if session.get("is_live") and (_num(data.get("volume")) or 0) <= (_num(data.get("average_volume")) or 0):
        known.discard("average_volume")              # part of a day always looks low against full days
    price = _num(data.get("current_price"))
    if price is not None:                            # at a 30-day low, "support" is only the price itself
        if "support" in known and _num(data["support"]) >= price:
            known.discard("support")
        if "resistance" in known and _num(data["resistance"]) <= price:
            known.discard("resistance")
    if data.get("asset_type", "stock") == "stock":
        known.add("stock")
        if known & set(ACCOUNTS):
            known.add("accounts")
    return known


def _symbol(data):
    """₹ or $ in front of prices. Indices are points, and a currency pair is a rate."""
    if data.get("asset_type") in ("index", "forex"):
        return ""
    return SYMBOLS.get(data.get("currency"), "")


def _price_text(data):
    cur = _symbol(data)
    unit = f" {data['currency']}" if data.get("currency") and not cur and data.get("asset_type") != "index" else ""
    return f"{cur}{_plain(_num(data['current_price']))}{unit}"


def _days_of_prices(data):
    since = data.get("history_from")
    return (date.today() - date.fromisoformat(since)).days if since else 365


def _rsi_zone(rsi):
    return "overbought, above 70" if rsi > 70 else "oversold, below 30" if rsi < 30 else "neutral, between 30 and 70"


def _price_lines(data, cur, known):
    get = lambda key: _num(data.get(key))
    price = get("current_price")
    lines = []

    if price is not None:
        lines.append(f"Latest price: {_price_text(data)}")
    age = _days_of_prices(data)
    if get("price_change_1d") is not None:
        when = "today" if (data.get("session") or {}).get("is_today") else "on the last trading day"
        lines.append(f"Change {when}: {get('price_change_1d'):+.2f}%")
    if get("price_change_1m") is not None and age > 31:
        lines.append(f"Change over 1 month: {get('price_change_1m'):+.2f}%")
    if get("price_change_1y") is not None:
        period = "over 1 year" if age > 350 else f"since its first price here on {_day(data['history_from'])}"
        lines.append(f"Change {period}: {get('price_change_1y'):+.2f}%")
    for key, name in (("52w_high", "52-week high"), ("52w_low", "52-week low")):
        if get(key):
            gap = round((price / get(key) - 1) * 100, 2) if price else 0
            lines.append(f"{name}: {cur}{_plain(get(key))}"
                         + (f", the price is {abs(gap):.2f}% {'ABOVE' if gap > 0 else 'BELOW'} the {name}" if gap else ""))

    volume, average = get("volume"), get("average_volume")
    if "volume" in known:
        live = (data.get("session") or {}).get("is_live")
        against = (" (the day isn't over, so don't call it low or high)" if live else "") if "average_volume" not in known else \
            f", already ABOVE a full day's average of {_plain(average)}" if live else \
            f", {volume / average:.2f} times its 20-day average of {_plain(average)}"
        lines.append(f"Volume{' so far today' if live else ''}: {_plain(volume)}{against}")
    if get("market_cap"):
        lines.append(f"Market cap: {cur}{_big(get('market_cap'), data.get('currency'))}")
    return lines


def _technical_lines(data, cur, known):
    get = lambda key: _num(data.get(key))
    lines = []

    def level(label, key, name):
        if get(key) is not None:
            lines.append(f"{label}: {cur}{_plain(get(key))}{_against(data, cur, get(key), name)}")

    level("MA50 (50-day average)", "ma50", "MA50")
    level("MA200 (200-day average)", "ma200", "MA200")
    ma50, ma200 = get("ma50"), get("ma200")
    if ma50 and ma200 and ma50 != ma200:
        lines.append(f"MA50 is {'ABOVE' if ma50 > ma200 else 'BELOW'} MA200")
    rsi = get("rsi")
    if rsi is not None:
        lines.append(f"RSI (14 days): {_plain(rsi)} ({_rsi_zone(rsi)})")
    macd = get("macd")
    if macd is not None:
        text = f"MACD: {_plain(macd)}"
        if macd:
            text += f", {'POSITIVE (above' if macd > 0 else 'NEGATIVE (below'} zero)"
        if data.get("macd_signal"):
            above = "Bull" in data["macd_signal"]
            text += f", {'ABOVE its signal line (bullish)' if above else 'BELOW its signal line (bearish)'}"
        lines.append(text)
    level("Bollinger upper band", "bb_upper", "the upper band")
    level("Bollinger lower band", "bb_lower", "the lower band")
    price, upper, lower = get("current_price"), get("bb_upper"), get("bb_lower")
    if None not in (price, upper, lower):
        lines.append("The price is OUTSIDE the Bollinger Bands, above the upper one" if price > upper else
                     "The price is OUTSIDE the Bollinger Bands, below the lower one" if price < lower else
                     "The price is INSIDE the Bollinger Bands")
    for key, extreme, side in (("support", "lowest", "below"), ("resistance", "highest", "above")):
        if key in known:
            level(key.capitalize(), key, key)
            lines.append(f"({key.capitalize()} is the {extreme} close of the last 30 trading days)")
        elif get(key) is not None:
            lines.append(f"The price is at its {extreme} of the last 30 trading days, so there is no {key} {side} it to name")
    return lines


def _session_lines(data, cur, known, intraday):
    """The last trading day. VWAP and the last hour matter only to an intraday trade."""
    session = data.get("session") or {}
    if "high" not in known:
        return []
    day = _day(session["date"])
    lines = [f"TODAY SO FAR ({day}, market open):" if session.get("is_live") else
             f"TODAY ({day}, market closed):" if session.get("is_today") else
             f"LAST TRADING DAY ({day}, not today: call these figures the last trading day's):"]
    if "previous_close" in known:
        lines.append(f"Previous close: {cur}{_plain(session['previous_close'])}")
    if "open" in known:
        gap = _num(session.get("gap_pct"))
        text = "" if gap is None else ", level with the previous close" if not gap else \
            f", a gap {'UP' if gap > 0 else 'DOWN'} of {abs(gap):.2f}% from the previous close"
        lines.append(f"Open: {cur}{_plain(session['open'])}{text}")
    for key, name in (("high", "the day's high"), ("low", "the day's low")):
        lines.append(f"Day's {key}: {cur}{_plain(session[key])}{_against(data, cur, session[key], name)}")
    usual = _num(session.get("average_range_pct"))
    width = _num(session.get("range_pct"))
    if width:
        live = session.get("is_live")
        against = "" if not usual or (live and width <= usual) else \
            f", already WIDER than a full day's average of {usual:.2f}%" if live else \
            f", {'WIDER' if width > usual else 'NARROWER'} than its 20-day average of {usual:.2f}%"
        lines.append(f"Day's range{' so far' if live else ''}, low to high: {width:.2f}%{against}")
    if intraday and "vwap" in known:
        lines.append(f"VWAP: {cur}{_plain(session['vwap'])}{_against(data, cur, session['vwap'], 'the VWAP')}")
    if intraday and "last_hour" in known:
        h = session["last_hour"]
        move = (h["end"] / h["start"] - 1) * 100 if h["start"] else 0
        lines.append(f"Last hour: from {cur}{_plain(h['start'])} to {cur}{_plain(h['end'])} ({move:+.2f}%), "
                     f"between {cur}{_plain(h['low'])} and {cur}{_plain(h['high'])}")
    return lines


def _account_lines(data, cur):
    get = lambda key: _num(data.get(key))
    currency, lines = data.get("currency"), []
    if get("pe_ratio") is not None:
        lines.append(f"P/E ratio: {get('pe_ratio'):.2f}")
    if get("eps") is not None:
        lines.append(f"EPS (last 12 months): {cur}{get('eps'):.2f}")
    if get("revenue") is not None:
        lines.append(f"Revenue (last 12 months): {cur}{_big(get('revenue'), currency)}")
    if get("profit_margin") is not None:
        lines.append(f"Profit margin: {get('profit_margin') * 100:.2f}%")
    if get("debt_to_equity") is not None:
        lines.append(f"Debt / equity: {get('debt_to_equity'):.2f} (debt for each 1 of equity)")
    if get("roe") is not None:
        lines.append(f"ROE: {get('roe') * 100:.2f}%")
    if get("dividend_yield") is not None:
        lines.append(f"Dividend yield: {get('dividend_yield'):.2f}%")
    return lines


# ─── The prompt ───────────────────────────────────────────────────
def build_prompt(stock_data: dict, trading_style: str = "swing") -> str:
    asset_type = stock_data.get("asset_type", "stock")
    if trading_style not in STYLE_CONTEXT:
        trading_style = "swing"
    style    = STYLE_CONTEXT[trading_style]
    label    = style["label"]
    intraday = trading_style == "intraday"
    a        = "an" if intraday else "a"
    known    = _known(stock_data)
    cur      = _symbol(stock_data)
    name     = f"{stock_data.get('name')} ({stock_data.get('symbol')})"
    wider    = TENDENCIES.format(EXAMPLES.get(asset_type, ""))

    # ── Data ───────────────────────────────────────────────────────
    blocks = [["PRICE DATA:"] + _price_lines(stock_data, cur, known),
              _session_lines(stock_data, cur, known, intraday),
              ["TECHNICAL INDICATORS (from daily closing prices):"] + _technical_lines(stock_data, cur, known)]
    use_accounts = asset_type == "stock" and trading_style in ("positional", "longterm")
    if use_accounts:
        blocks.append(["FUNDAMENTAL DATA:"] + _account_lines(stock_data, cur))
    data_block = "\n\n".join("\n".join(b) for b in blocks if len(b) > 1)

    focus = [line for line, needs in style["focus"] if known.issuperset(needs)]
    if intraday and "high" in known and not stock_data["session"].get("is_live"):
        focus.insert(0, "Trading for that day is over, so write a plan for the next trading day")
    style_block = "\n".join([f"TRADING STYLE SELECTED: {label}", f"Hold Period: {style['hold_period']}",
                             "GUIDANCE:"] + [f"- {line}" for line in focus])

    # ── What section 2 is about: only figures that are above ───────
    technicals = [NAMES[k] for k in TECHNICALS if k in known]
    watch      = [NAMES[k] for k in style["watch"] if k in known]
    setup = f"What {_join(technicals)} say for {a} {label} trade" if technicals else "What the price changes above say"
    if watch:
        setup += f"\n   Look first at {_join(watch)}"

    # ── Asset-specific prompts ─────────────────────────────────────
    if asset_type == "stock":
        about = " | ".join(f"{k.capitalize()}: {stock_data[k]}" for k in ("sector", "industry")
                           if stock_data.get(k) not in (None, "", "N/A"))
        if use_accounts:
            accounts = [line.split(":")[0].split(" (")[0] for line in _account_lines(stock_data, cur)]
            section3 = "FUNDAMENTALS\n   " + (
                f"What {_join(accounts)} say about the quality of the business and its price" if accounts else
                "Say in one line that the company's accounts were not available, then describe the business in words")
        else:
            section3 = "PRICE ACTION\n   What the price changes" + (" and volume" if "volume" in known else "") + \
                       " above say about momentum"
        prompt = f"""You are a senior professional analyst. Generate {a} {label} optimized stock analysis report.

ASSET: {name}
{about}

{data_block}
{RULES}
{style_block}

Generate report with EXACTLY these sections:

1. EXECUTIVE SUMMARY
   2-3 lines — is this a good {label} opportunity right now?

2. TECHNICAL SETUP
   {setup}

3. {section3}

4. RISK ASSESSMENT
   Key risks for {label} trader (minimum 3 points)
   Risk Score: X/10

5. {style['verdict_label']} VERDICT
   ▶ BUY / HOLD / SELL / AVOID
   ▶ Confidence: X%
   ▶ Entry Price: {cur}X (specific level)
   ▶ Stop Loss: {cur}X ({style['hold_period']})
   ▶ Target 1: {cur}X | Target 2: {cur}X
   ▶ Position Size: X% of capital
   ▶ Hold Period: {style['hold_period']}
   {FILL_IN}

Be specific, using only the figures given above. Max 450 words. Professional tone.
"""

    elif asset_type == "crypto":
        prompt = f"""You are a senior crypto analyst. Generate {a} {label} optimized crypto report.

ASSET: {name}

{data_block}
{RULES}
{style_block}

Generate report with EXACTLY these sections:

1. EXECUTIVE SUMMARY
   Is this a good {label} crypto opportunity?

2. TECHNICAL SETUP
   {setup}

3. MARKET SENTIMENT
   The mood that the price changes and indicators above show. Then Bitcoin and regulation.
   {wider}

4. RISK ASSESSMENT
   Crypto-specific risks — volatility, regulation, liquidity (min 3 points)
   Risk Score: X/10

5. {style['verdict_label']} VERDICT
   ▶ BUY / HOLD / SELL / AVOID
   ▶ Confidence: X%
   ▶ Entry: {cur}X | Stop Loss: {cur}X | Target 1: {cur}X | Target 2: {cur}X
   ▶ Position Size: X% of crypto allocation
   ▶ Hold: {style['hold_period']}
   {FILL_IN}

Max 400 words. No company fundamentals (P/E etc.).
"""

    elif asset_type == "forex":
        prompt = f"""You are a senior forex analyst. Generate {a} {label} currency pair report.

PAIR: {name}

{data_block}
{RULES}
{style_block}

Generate report with EXACTLY these sections:

1. EXECUTIVE SUMMARY

2. TECHNICAL SETUP
   {setup}

3. MACRO FACTORS
   Interest rates, inflation and central bank policy, naming the country each time.
   {wider}

4. RISK ASSESSMENT
   3 points
   Risk Score: X/10

5. {style['verdict_label']} VERDICT
   ▶ BUY/SELL | Entry: X | SL: X | TP1: X | TP2: X | Hold: {style['hold_period']}
   {FILL_IN}

Max 350 words.
"""

    elif asset_type == "commodity":
        prompt = f"""You are a senior commodities analyst. Generate {a} {label} commodity report.

COMMODITY: {name}

{data_block}
{RULES}
{style_block}

Generate report with EXACTLY these sections:

1. EXECUTIVE SUMMARY

2. TECHNICAL SETUP
   {setup}

3. SUPPLY & DEMAND
   Geopolitics, inventories and the seasons.
   {wider}

4. RISK ASSESSMENT
   3 points
   Risk Score: X/10

5. {style['verdict_label']} VERDICT
   ▶ BUY/SELL/HOLD | Entry: {cur}X | SL: {cur}X | Target: {cur}X | Hold: {style['hold_period']}
   {FILL_IN}

Max 350 words.
"""

    elif asset_type == "index":
        outlook = "Range you expect for the day: X-X" if intraday else f"Target (for {style['hold_period']}): X"
        prompt = f"""You are a senior market strategist. Generate {a} {label} index analysis.

INDEX: {name}

{data_block}
{RULES}
{style_block}

Generate report with EXACTLY these sections:

1. EXECUTIVE SUMMARY

2. TECHNICAL SETUP
   {setup}

3. MARKET BREADTH & MACRO
   The economy, interest rates and world markets.
   {wider}

4. RISK ASSESSMENT
   3 points
   Risk Score: X/10

5. MARKET OUTLOOK
   ▶ BULLISH/NEUTRAL/BEARISH | Confidence: X%
   ▶ {outlook} | SL: X
   Only these two lines, with a number for every X. SL is the level that would prove this view wrong: above the price when BEARISH, below it when BULLISH

Max 350 words.
"""

    else:
        prompt = f"""Analyze this {label} trading opportunity and give BUY/HOLD/SELL with entry, stop loss and target.

ASSET: {name}

{data_block}
{RULES}
{style_block}
"""

    # Machine-readable last line; main.py reads it with verdict.extract_verdict().
    options = "BULLISH, NEUTRAL, BEARISH" if asset_type == "index" else "BUY, HOLD, SELL, AVOID"
    return prompt + "\n" + VERDICT_LINE_INSTRUCTION.format(options=options)


# ─── The Compare page ─────────────────────────────────────────────
def build_compare_prompt(d1: dict, d2: dict) -> str:
    """One line per measure that both assets have, saying which one leads. main.py reads the WINNER line."""
    pair  = (d1, d2)
    names = [str(d.get("name") or d.get("symbol")) for d in pair]
    if names[0] == names[1]:                         # one company on two exchanges
        names = [f"{name} ({d.get('symbol')})" for name, d in zip(names, pair)]
    lines = []

    def row(label, texts, scores=None, leads=""):
        """`leads` is said of the asset with the higher score."""
        line = f"- {label}: {names[0]} {texts[0]}, {names[1]} {texts[1]}"
        if scores:
            line += ". They are level" if scores[0] == scores[1] else f". {names[scores[1] > scores[0]]} {leads}"
        lines.append(line)

    def both(key):
        values = [_num(d.get(key)) for d in pair]
        return None if None in values else values

    days, price = min(map(_days_of_prices, pair)), both("current_price")
    if price:
        row("Latest price (a lower price doesn't mean cheaper)", [_price_text(d) for d in pair])
    for key, period, needed in (("price_change_1y", "1 year", 350), ("price_change_1m", "1 month", 31)):
        change = both(key)
        if change and days > needed:                 # a new listing has no full year to compare
            row(f"Change over {period}", [f"{v:+.2f}%" for v in change], change, "did better")
    high = both("52w_high")
    if price and high and all(high) and days > 350:
        below = [round((1 - p / h) * 100, 2) for p, h in zip(price, high)]
        row("Below its 52-week high by", [f"{v:.2f}%" for v in below], [-v for v in below], "is closer to its high")
    for key, trend in (("ma200", (" (uptrend)", " (downtrend)")), ("ma50", ("", ""))):
        average = both(key)
        if price and average:
            row(f"Price against its {key.upper()}", [f"is ABOVE it{trend[0]}" if p > a else f"is BELOW it{trend[1]}" if p < a
                                                     else "is level with it" for p, a in zip(price, average)])
    rsi = both("rsi")
    if rsi:
        row("RSI", [f"{_plain(v)} ({_rsi_zone(v).split(',')[0]})" for v in rsi], rsi, "has had the stronger recent price moves")
    if both("macd") and all(d.get("macd_signal") for d in pair):
        row("MACD", ["is ABOVE its signal line (bullish)" if "Bull" in d["macd_signal"] else
                     "is BELOW its signal line (bearish)" for d in pair])
    pe = both("pe_ratio")
    if pe and all(d.get("asset_type", "stock") == "stock" for d in pair):
        row("P/E ratio", [f"{v:.2f}" for v in pe], [-v for v in pe], "has the lower P/E, so its profits cost less to buy")
    side_by_side = "\n".join(lines)

    return f"""You are a senior market analyst. Compare these two assets in ENGLISH ONLY.

Asset 1: {names[0]}
Asset 2: {names[1]}

SIDE BY SIDE:
{side_by_side}
{FIGURE_RULES}- Say that one is stronger, better or cheaper on something only where a line above says so.
- Give no entry price, target or stop loss.

Write comparison in ENGLISH ONLY (max 100 words), in plain sentences for a beginner. The reader already sees these figures in a table, so don't go through them one by one:
- one or two sentences on what speaks for each asset, with the two or three figures that matter most;
- one sentence on the main weakness of the one you choose;
- one sentence on why it looks stronger all the same.
Last line must be exactly one of these two:
WINNER: {names[0]}
WINNER: {names[1]}"""


def generate_report(stock_data: dict, trading_style: str = "swing") -> str:
    print(f"\nGenerating AI Report — Style: {trading_style}...")
    prompt = build_prompt(stock_data, trading_style)
    # Low temperature: it should copy the figures, not vary them. AINotConfigured without a key
    return complete([{"role": "user", "content": prompt}], max_tokens=1600, temperature=0.3)


if __name__ == "__main__":
    from stock_data import get_stock_data
    symbol = input("Symbol: ").strip()
    style  = input("Trading style (intraday/swing/positional/longterm): ").strip() or "swing"
    data   = get_stock_data(symbol)
    if data:
        report = generate_report(data, trading_style=style)
        print("\n" + "═"*55)
        print(f"  📊 {style.upper()} REPORT — {data.get('name')}")
        print("═"*55)
        print(report)
        print("═"*55)
    else:
        print("Could not fetch data.")
