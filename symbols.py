"""Known symbols and name -> ticker resolution (no network, no third-party imports).

resolve_known() only answers when it is sure. Anything ambiguous or unknown
returns None so the caller can ask Yahoo's search instead of guessing.
The old substring matching sent "hdfc life" to HDFC Bank, "sbi life" to SBI
and "oil india" to crude oil futures.
"""

STOCK_DB = {
    "reliance": ("RELIANCE.NS", "Reliance Industries"),
    "tcs": ("TCS.NS", "Tata Consultancy Services"),
    "tata consultancy": ("TCS.NS", "Tata Consultancy Services"),
    "infosys": ("INFY.NS", "Infosys Limited"),
    "infy": ("INFY.NS", "Infosys Limited"),
    "hdfc bank": ("HDFCBANK.NS", "HDFC Bank"),
    "hdfc": ("HDFCBANK.NS", "HDFC Bank"),
    "icici": ("ICICIBANK.NS", "ICICI Bank"),
    "icici bank": ("ICICIBANK.NS", "ICICI Bank"),
    "wipro": ("WIPRO.NS", "Wipro Limited"),
    "tata motors": ("TMPV.NS", "Tata Motors Passenger Vehicles"),
    "tatamotors": ("TMPV.NS", "Tata Motors Passenger Vehicles"),
    "sbi": ("SBIN.NS", "State Bank of India"),
    "state bank": ("SBIN.NS", "State Bank of India"),
    "bajaj finance": ("BAJFINANCE.NS", "Bajaj Finance"),
    "bajaj": ("BAJFINANCE.NS", "Bajaj Finance"),
    "airtel": ("BHARTIARTL.NS", "Bharti Airtel"),
    "bharti airtel": ("BHARTIARTL.NS", "Bharti Airtel"),
    "asian paints": ("ASIANPAINT.NS", "Asian Paints"),
    "maruti": ("MARUTI.NS", "Maruti Suzuki"),
    "maruti suzuki": ("MARUTI.NS", "Maruti Suzuki"),
    "hul": ("HINDUNILVR.NS", "Hindustan Unilever"),
    "hindustan unilever": ("HINDUNILVR.NS", "Hindustan Unilever"),
    "itc": ("ITC.NS", "ITC Limited"),
    "sun pharma": ("SUNPHARMA.NS", "Sun Pharmaceutical"),
    "kotak": ("KOTAKBANK.NS", "Kotak Mahindra Bank"),
    "adani": ("ADANIENT.NS", "Adani Enterprises"),
    "ongc": ("ONGC.NS", "ONGC"),
    "ntpc": ("NTPC.NS", "NTPC Limited"),
    "zomato": ("ETERNAL.NS", "Eternal Limited (Zomato)"),
    "eternal": ("ETERNAL.NS", "Eternal Limited (Zomato)"),
    "paytm": ("PAYTM.NS", "Paytm"),
    "nykaa": ("NYKAA.NS", "Nykaa"),
    "dmart": ("DMART.NS", "DMart"),
    "apple": ("AAPL", "Apple Inc."),
    "aapl": ("AAPL", "Apple Inc."),
    "microsoft": ("MSFT", "Microsoft Corporation"),
    "msft": ("MSFT", "Microsoft Corporation"),
    "google": ("GOOGL", "Alphabet Inc."),
    "alphabet": ("GOOGL", "Alphabet Inc."),
    "amazon": ("AMZN", "Amazon.com Inc."),
    "tesla": ("TSLA", "Tesla Inc."),
    "tsla": ("TSLA", "Tesla Inc."),
    "meta": ("META", "Meta Platforms"),
    "facebook": ("META", "Meta Platforms"),
    "nvidia": ("NVDA", "NVIDIA Corporation"),
    "nvda": ("NVDA", "NVIDIA Corporation"),
    "netflix": ("NFLX", "Netflix Inc."),
    "uber": ("UBER", "Uber Technologies"),
    "bitcoin": ("BTC-USD", "Bitcoin"),
    "btc": ("BTC-USD", "Bitcoin"),
    "ethereum": ("ETH-USD", "Ethereum"),
    "eth": ("ETH-USD", "Ethereum"),
    "dogecoin": ("DOGE-USD", "Dogecoin"),
    "usd inr": ("INR=X", "USD/INR"),
    "dollar rupee": ("INR=X", "USD/INR"),
    "usd jpy": ("JPY=X", "USD/JPY"),
    "eur usd": ("EURUSD=X", "EUR/USD"),
    "gbp usd": ("GBPUSD=X", "GBP/USD"),
    "gold": ("GC=F", "Gold Futures"),
    "silver": ("SI=F", "Silver Futures"),
    "crude oil": ("CL=F", "Crude Oil Futures"),
    "oil": ("CL=F", "Crude Oil Futures"),
    "natural gas": ("NG=F", "Natural Gas Futures"),
    "nifty": ("^NSEI", "Nifty 50"),
    "nifty 50": ("^NSEI", "Nifty 50"),
    "sensex": ("^BSESN", "BSE Sensex"),
    "sp500": ("^GSPC", "S&P 500"),
    "s&p 500": ("^GSPC", "S&P 500"),
    "dow jones": ("^DJI", "Dow Jones"),
    "nasdaq": ("^IXIC", "Nasdaq Composite"),
}

_TICKER_CHARS = set(".^=-")
_MIN_PREFIX_LEN = 3


def normalize(query: str) -> str:
    return " ".join(query.lower().replace("/", " ").split())


def looks_like_ticker(query: str) -> bool:
    """RELIANCE.NS, BTC-USD, ^NSEI, GC=F, INR=X: use as-is."""
    q = query.strip()
    return bool(q) and " " not in q and any(c in _TICKER_CHARS for c in q)


def resolve_known(query: str):
    """Return (symbol, name, how) when the answer is certain, else None.

    how is "alias" (exact known name), "ticker" (typed a full ticker) or
    "prefix" (unambiguous start of a known name, e.g. "relian").
    """
    q = normalize(query)
    if not q:
        return None
    if q in STOCK_DB:
        symbol, name = STOCK_DB[q]
        return symbol, name, "alias"
    if looks_like_ticker(query):
        sym = query.strip().upper()
        return sym, sym, "ticker"
    if len(q) >= _MIN_PREFIX_LEN:
        matches = {}
        for key, (symbol, name) in STOCK_DB.items():
            if key.startswith(q) or name.lower().startswith(q):
                matches[symbol] = name
        if len(matches) == 1:
            symbol, name = next(iter(matches.items()))
            return symbol, name, "prefix"
    return None


def pick_search_result(quotes):
    """Choose from Yahoo search quotes: prefer NSE listings (India-first app)."""
    usable = [q for q in quotes if q.get("symbol")]
    if not usable:
        return None
    chosen = next((q for q in usable if q["symbol"].upper().endswith(".NS")), usable[0])
    name = chosen.get("shortname") or chosen.get("longname") or chosen["symbol"]
    return chosen["symbol"], name


def search_local(query: str, limit: int = 8):
    """Autocomplete from the known list (substring is fine here: the user picks)."""
    q = normalize(query)
    results, seen = [], set()
    for key, (symbol, name) in STOCK_DB.items():
        if (q in key or q in name.lower()) and symbol not in seen:
            results.append({"symbol": symbol, "name": name, "exchange": exchange_of(symbol), "type": type_of(symbol)})
            seen.add(symbol)
    return results[:limit]


def type_of(symbol: str) -> str:
    """Yahoo's quoteType for a known symbol: INDEX, CURRENCY, FUTURE, CRYPTOCURRENCY or EQUITY."""
    if symbol.startswith("^"):
        return "INDEX"
    if symbol.endswith("=X"):
        return "CURRENCY"
    if symbol.endswith("=F"):
        return "FUTURE"
    if "-USD" in symbol:
        return "CRYPTOCURRENCY"
    return "EQUITY"


def exchange_of(symbol: str) -> str:
    if symbol.endswith(".NS"):
        return "NSE"
    if symbol.endswith(".BO"):
        return "BSE"
    if "-USD" in symbol:
        return "CRYPTO"
    return "US"
