import yfinance as yf
import pandas as pd

import company_details
from day_levels import day_levels, price_history, year_range

MACD_DAYS = 60     # prices needed: with 33, "bullish / bearish" was wrong 1 time in 10, with 60 under 1 in 50

def calculate_rsi(prices, period=14):
    delta  = prices.diff()
    gain   = delta.where(delta > 0, 0).rolling(window=period).mean()
    loss   = -delta.where(delta < 0, 0).rolling(window=period).mean()
    rs     = gain / loss
    return round(100 - (100 / (1 + rs)).iloc[-1], 2)

def calculate_macd(prices, digits=2):
    ema12  = prices.ewm(span=12).mean()
    ema26  = prices.ewm(span=26).mean()
    macd   = ema12 - ema26
    signal = macd.ewm(span=9).mean()
    return round(macd.iloc[-1], digits), round(signal.iloc[-1], digits)

def calculate_bollinger(prices, period=20, digits=2):
    sma    = prices.rolling(window=period).mean()
    std    = prices.rolling(window=period).std()
    upper  = round((sma + 2 * std).iloc[-1], digits)
    lower  = round((sma - 2 * std).iloc[-1], digits)
    return upper, lower


def detect_asset_type(symbol):
    s = symbol.upper()
    if s.endswith("=X"):
        return "forex"
    if s.endswith("=F"):
        return "commodity"
    if s.endswith("-USD") or s.endswith("-INR"):
        return "crypto"
    if s.startswith("^"):
        return "index"
    return "stock"

def get_stock_data(symbol):
    print(f"\nFetching {symbol}...")
    asset_type = detect_asset_type(symbol)

    try:
        stock = yf.Ticker(symbol)
        fast  = stock.fast_info
        hist  = stock.history(period="1y")
        yahoo = stock.history_metadata
        days, missing = price_history(hist, yahoo)     # missing: Yahoo lacks part of the past year
        close = days["Close"]

        if close.empty:
            return None

        # Two decimals are too coarse for currencies and for coins under 1: Dogecoin's price,
        # MA50 and upper band all became 0.05.
        digits = 4 if asset_type == "forex" else 6 if close.iloc[-1] < 1 else 2

        ma50  = round(close.rolling(50).mean().iloc[-1], digits) if len(close) >= 50 else None
        ma200 = round(close.rolling(200).mean().iloc[-1], digits) if len(close) >= 200 else None
        rsi   = calculate_rsi(close)
        macd, signal = calculate_macd(close, digits) if len(close) >= MACD_DAYS or not missing else (None, None)
        bb_upper, bb_lower = calculate_bollinger(close, digits=digits)

        price_1d = round(((close.iloc[-1] - close.iloc[-2]) / close.iloc[-2]) * 100, 2) if len(close) > 1 else 0
        price_1m = round(((close.iloc[-1] - close.iloc[-22]) / close.iloc[-22]) * 100, 2) if len(close) > 22 else None
        price_1y = round(((close.iloc[-1] - close.iloc[0]) / close.iloc[0]) * 100, 2) if not missing else None

        month      = close.tail(30) if len(close) >= 30 or not missing else None
        support    = round(month.min(), digits) if month is not None else None
        resistance = round(month.max(), digits) if month is not None else None

        if rsi > 70:   rsi_signal = "Overbought ⚠️"
        elif rsi < 30: rsi_signal = "Oversold 🟢"
        else:          rsi_signal = "Neutral"

        macd_signal = None if macd is None else "Bullish 🟢" if macd > signal else "Bearish 🔴"

        current = round(fast.last_price, digits)
        high_52w, low_52w = year_range(days, yahoo, current, missing, asset_type, digits)
        trend = None
        if ma200:
            trend = "Uptrend 🟢" if current > ma200 else "Downtrend 🔴"

        data = {
            "symbol"         : symbol.upper(),
            "asset_type"     : asset_type,
            "current_price"  : current,
            "currency"       : fast.currency if hasattr(fast, "currency") else "USD",
            "price_change_1d": price_1d,
            "price_change_1m": price_1m,
            "price_change_1y": price_1y,
            "ma50"           : ma50,
            "ma200"          : ma200,
            "rsi"            : rsi,
            "rsi_signal"     : rsi_signal,
            "macd"           : macd,
            "macd_signal"    : macd_signal,
            "bb_upper"       : bb_upper,
            "bb_lower"       : bb_lower,
            "support"        : support,
            "resistance"     : resistance,
            "trend"          : trend,
            "52w_high"       : high_52w,
            "52w_low"        : low_52w,
            "volume"         : int(fast.last_volume) if hasattr(fast, "last_volume") else None,
        }

        if asset_type == "stock":
            data["market_cap"] = fast.market_cap if hasattr(fast, "market_cap") else None
            data.update(company_details.get_details(
                stock, symbol, current, data["currency"],
                dividends=float(hist["Dividends"].sum()) if "Dividends" in hist else None,
                name=(stock.history_metadata or {}).get("longName")))

        elif asset_type == "forex":
            pair = symbol.replace("=X", "")
            data.update({
                "name"      : f"{pair[:3]}/{pair[3:]} Exchange Rate",
                "sector"    : "Foreign Exchange",
                "industry"  : "Currency Pair",
                "market_cap": None,
            })

        elif asset_type == "commodity":
            names = {"GC=F": "Gold Futures", "SI=F": "Silver Futures", "CL=F": "Crude Oil Futures", "NG=F": "Natural Gas Futures"}
            data.update({
                "name"      : names.get(symbol.upper(), symbol),
                "sector"    : "Commodities",
                "industry"  : "Futures Contract",
                "market_cap": None,
            })

        elif asset_type == "crypto":
            data.update({
                "name"      : symbol.replace("-USD", "").replace("-INR", ""),
                "sector"    : "Cryptocurrency",
                "industry"  : "Digital Asset",
                "market_cap": fast.market_cap if hasattr(fast, "market_cap") else None,
            })

        elif asset_type == "index":
            data.update({
                "name"      : symbol.replace("^", ""),
                "sector"    : "Market Index",
                "industry"  : "Benchmark Index",
                "market_cap": None,
            })

        # Candlestick chart data — last 1 hour, 5-min OHLC candles
        candles = None
        try:
            candles  = stock.history(period="1d", interval="5m")
            intraday = candles.tail(12)
            data["chart_1h"] = {
                "labels": [t.strftime("%H:%M") for t in intraday.index],
                "open"  : [round(p, 2) for p in intraday["Open"].tolist()],
                "high"  : [round(p, 2) for p in intraday["High"].tolist()],
                "low"   : [round(p, 2) for p in intraday["Low"].tolist()],
                "close" : [round(p, 2) for p in intraday["Close"].tolist()],
            }
        except:
            data["chart_1h"] = {"labels": [], "open": [], "high": [], "low": [], "close": []}

        # The day's open, high, low, VWAP and so on, for the AI report
        try:
            data.update(day_levels(days, candles, asset_type, symbol, digits))
        except Exception as e:
            print(f"No day levels for {symbol}: {e}")

        print(f"✓ {data.get('name', symbol)} data fetched successfully!")
        return data

    except Exception as e:
        print(f"Error: {e}")
        return None


if __name__ == "__main__":
    data = get_stock_data("RELIANCE.NS")
    if data:
        print("\n" + "="*45)
        for k, v in data.items():
            print(f"  {k:20} : {v}")
        print("="*45)