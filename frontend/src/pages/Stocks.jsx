import { useState } from "react"
import { CandlestickChart } from "../components/charts/CandlestickChart"
import { Badge, Btn, Card, DataRow, SLabel, Skeleton } from "../components/ui/primitives"
import { clrVal, fmt, getVerdict, pct } from "../lib/format"

// ─── STOCKS PAGE ──────────────────────────────────────────────────
// One click analyses a well-known symbol in each market.
const QUICK_PICKS = {
  India:       [["RELIANCE.NS", "Reliance"], ["TCS.NS", "TCS"], ["HDFCBANK.NS", "HDFC Bank"], ["INFY.NS", "Infosys"], ["SBIN.NS", "SBI"], ["ITC.NS", "ITC"]],
  Indices:     [["^NSEI", "Nifty 50"], ["^BSESN", "Sensex"], ["^GSPC", "S&P 500"], ["^IXIC", "Nasdaq"]],
  US:          [["AAPL", "Apple"], ["MSFT", "Microsoft"], ["NVDA", "NVIDIA"], ["GOOGL", "Alphabet"], ["AMZN", "Amazon"], ["TSLA", "Tesla"]],
  Crypto:      [["BTC-USD", "Bitcoin"], ["ETH-USD", "Ethereum"], ["DOGE-USD", "Dogecoin"]],
  Forex:       [["INR=X", "USD/INR"], ["EURUSD=X", "EUR/USD"], ["GBPUSD=X", "GBP/USD"], ["JPY=X", "USD/JPY"]],
  Commodities: [["GC=F", "Gold"], ["SI=F", "Silver"], ["CL=F", "Crude oil"], ["NG=F", "Natural gas"]],
}
export function StocksPage({ symbol, setSymbol, suggestions, stockData, stockReport, stockLoading, stockError, analyzeStock, T, addToWatchlist, isWatched, tradingStyle, setTradingStyle }) {
  const verdict = getVerdict(stockData?.verdict)
  // When the typed text was matched by prefix or Yahoo search, say what we picked.
  const resolvedNote = stockData?.resolved && ["prefix", "search"].includes(stockData.resolved.how)
    && String(stockData.searched || "").trim().toUpperCase() !== stockData.resolved.symbol.toUpperCase()
    ?`Showing ${stockData.resolved.name} (${stockData.resolved.symbol}) for “${stockData.searched}”`
    : null
  const [activeCategory, setActiveCategory] = useState("India")
  const ms = stockData?.market_status

  const styleOptions = [
    { key: "intraday",   icon: "⚡", label: "Intraday",   desc: "Same day" },
    { key: "swing",      icon: "🔄", label: "Swing",      desc: "2-10 days" },
    { key: "positional", icon: "📅", label: "Positional", desc: "Weeks-months" },
    { key: "longterm",   icon: "🌱", label: "Long-term",  desc: "1yr+" },
  ]
  const vColors = verdict ? { color: T[verdict.k], bg: T[`${verdict.k}Bg`], border: T[`${verdict.k}Bd`] } : null

  return (
    <div className="fade-in" style={{ maxWidth: 960, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>Stock Analysis</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Search any stock, crypto, forex, or commodity — AI-powered analysis.</p>
      </div>

      {/* Search */}
      <div style={{ position: "relative", marginBottom: 14 }}>
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", fontSize: 15, color: T.textTer, pointerEvents: "none" }}>🔍</span>
          <input value={symbol} onChange={e => setSymbol(e.target.value)} onKeyDown={e => e.key === "Enter" && analyzeStock()}
            placeholder="Search — Apple, Reliance, TCS, Bitcoin, Gold, USD/INR..."
            style={{ width: "100%", padding: "13px 130px 13px 42px", fontSize: 14, border: `1px solid ${T.borderEm}`, borderRadius: 10, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
            onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${T.accent} 13%, transparent)` }}
            onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
          />
          <Btn onClick={() => analyzeStock()} loading={stockLoading} T={T} style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", padding: "7px 16px", fontSize: 12, borderRadius: 7 }}>
            {stockLoading ? "..." : "Analyze →"}
          </Btn>
        </div>

        {suggestions.length > 0 && (
          <div className="scale-in" style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: T.bg, border: `1px solid ${T.borderEm}`, borderRadius: 10, boxShadow: T.shadow, zIndex: 200, overflow: "hidden" }}>
            {suggestions.map((s, i) => (
              <div key={i} onClick={() => analyzeStock(s.symbol)}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", cursor: "pointer", borderBottom: i < suggestions.length - 1 ? `1px solid ${T.border}` : "none", transition: "background 0.1s" }}
                onMouseEnter={e => e.currentTarget.style.background = T.bgSub}
                onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                <span style={{ fontSize: 13, fontWeight: 500, color: T.text }}>{s.name}</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <Badge T={T}>{s.symbol}</Badge>
                  <Badge color={T.accent} bg={T.accentBg} border={T.accent} T={T}>{s.exchange}</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Popular picks by market */}
      <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
        {Object.keys(QUICK_PICKS).map(c => (
          <button key={c} onClick={() => setActiveCategory(c)}
            style={{ padding: "5px 14px", borderRadius: 16, fontSize: 12, fontWeight: 500, border: `1px solid ${activeCategory === c ? T.accent : T.border}`, background: activeCategory === c ? T.accentBg : T.bg, color: activeCategory === c ? T.accent : T.textSub, transition: "all 0.15s" }}>
            {c}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 11, color: T.textTer }}>Popular:</span>
        {QUICK_PICKS[activeCategory].map(([sym, label]) => (
          <button key={sym} onClick={() => analyzeStock(sym)} disabled={stockLoading} title={sym}
            style={{ padding: "4px 11px", borderRadius: 14, fontSize: 12, border: `1px dashed ${T.borderEm}`, background: T.bg, color: T.text, cursor: "pointer" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.borderEm; e.currentTarget.style.color = T.text }}>
            {label}
          </button>
        ))}
      </div>

      {/* Trading Style Selector */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "12px 16px", marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <span style={{ fontSize: 12, fontWeight: 500, color: T.text }}>📋 AI Report Style</span>
            <span style={{ fontSize: 11, color: T.textTer, marginLeft: 8 }}>Report will be optimized for your trading style</span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {styleOptions.map(s => (
              <button key={s.key} onClick={() => setTradingStyle(s.key)}
                style={{ display: "flex", alignItems: "center", gap: 5, padding: "5px 12px", borderRadius: 16, fontSize: 12, fontWeight: 500, border: `2px solid ${tradingStyle === s.key ? T.accent : T.border}`, background: tradingStyle === s.key ? T.accentBg : T.bg, color: tradingStyle === s.key ? T.accent : T.textSub, cursor: "pointer", transition: "all 0.15s" }}>
                <span>{s.icon}</span>
                <span>{s.label}</span>
                <span style={{ fontSize: 10, color: tradingStyle === s.key ? T.accent : T.textTer }}>· {s.desc}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {stockError && (
        <div className="fade-in" style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "12px 16px", color: T.red, marginBottom: 16, fontSize: 13 }}>
          ❌ {stockError}
        </div>
      )}

      {stockLoading && (
        <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Skeleton h={110} T={T} />
          <Skeleton h={180} T={T} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Skeleton h={220} T={T} />
            <Skeleton h={220} T={T} />
          </div>
          <Skeleton h={160} T={T} />
          <div style={{ textAlign: "center", fontSize: 12, color: T.textSub, marginTop: 4 }}>Fetching live data + generating AI report (20–30s)...</div>
        </div>
      )}

      {stockData && !stockLoading && (
        <div className="fade-up">
          {/* Price card */}
          <Card T={T} style={{ marginBottom: 12, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "10px 16px", background: T.bgSub, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              <span style={{ fontSize: 11, color: T.textSub, fontWeight: 500, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {stockData.symbol} · {stockData.sector && stockData.sector !== "N/A" ? stockData.sector : "Global Market"}
                {ms && (
                  <span title={ms.note} style={{ fontSize: 10, fontWeight: 600, padding: "2px 8px", borderRadius: 12, color: ms.is_open ? T.green : T.amber, background: ms.is_open ? T.greenBg : T.amberBg, border: `1px solid ${ms.is_open ? T.greenBd : T.amberBd}` }}>
                    {ms.is_open ? "● Open" : "○ Closed"} · {ms.market} · {ms.data_note}
                  </span>
                )}
                {stockData.fetched_at && (
                  <span style={{ fontSize: 10, color: T.textTer }}>
                    fetched {stockData.fetched_at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </span>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button
                  onClick={() => addToWatchlist(stockData.symbol, stockData.name)}
                  title={isWatched(stockData.symbol) ? "Already in watchlist" : "Add to watchlist"}
                  aria-label={isWatched(stockData.symbol) ? "Already in watchlist" : "Add to watchlist"}
                  style={{ fontSize: 16, lineHeight: 1, padding: "2px 6px", borderRadius: 6, border: `1px solid ${T.border}`, background: isWatched(stockData.symbol) ? T.amberBg : T.bgSub, cursor: "pointer", transition: "all 0.15s" }}>
                  {isWatched(stockData.symbol) ? "⭐" : "☆"}
                </button>
                {vColors && (
                  <span style={{ fontSize: 12, fontWeight: 600, padding: "3px 14px", borderRadius: 20, color: vColors.color, background: vColors.bg, border: `1px solid ${vColors.border}` }}>
                    {verdict.text}
                  </span>
                )}
              </div>
            </div>
            <div style={{ padding: "16px 18px" }}>
              <div style={{ fontSize: 12, color: T.textSub, marginBottom: 6 }}>{stockData.name}</div>
              {resolvedNote && (
                <div style={{ fontSize: 11, color: T.amber, background: T.amberBg, border: `1px solid ${T.amberBd}`, borderRadius: 6, padding: "4px 8px", marginBottom: 8, display: "inline-block" }}>
                  {resolvedNote} — not what you meant? Search the exact ticker, e.g. HDFCLIFE.NS
                </div>
              )}
              <div style={{ display: "flex", alignItems: "baseline", gap: 14, flexWrap: "wrap" }}>
                <span style={{ fontSize: 30, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{stockData.currency} {fmt(stockData.current_price)}</span>
                <span style={{ fontSize: 14, fontWeight: 500, color: clrVal(stockData.price_change_1d, T) }}>{pct(stockData.price_change_1d)} today</span>
                <span style={{ fontSize: 12, color: T.textSub }}>{stockData.trend}</span>
              </div>
            </div>
            <div className="six-col" style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", borderTop: `1px solid ${T.border}` }}>
              {[["1M", pct(stockData.price_change_1m), clrVal(stockData.price_change_1m, T)], ["1Y", pct(stockData.price_change_1y), clrVal(stockData.price_change_1y, T)], ["52W H", fmt(stockData["52w_high"]), T.green], ["52W L", fmt(stockData["52w_low"]), T.red], ["Vol", stockData.volume ? (stockData.volume / 100000).toFixed(1) + "L" : "—", T.text], ["Mkt Cap", stockData.market_cap ? (stockData.market_cap / 1e12).toFixed(2) + "T" : "—", T.text]].map(([l, v, c], i) => (
                <div key={i} style={{ padding: "10px 12px", textAlign: "center", borderRight: i < 5 ? `1px solid ${T.border}` : "none" }}>
                  <div style={{ fontSize: 10, color: T.textTer, textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 3 }}>{l}</div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: c, fontFamily: T.mono }}>{v}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* Chart */}
          {stockData.chart_1h?.close?.length > 1 && (
            <Card T={T} style={{ marginBottom: 12 }}>
              <SLabel T={T}>Price Chart · Last 1 Hour (hover for OHLC)</SLabel>
              <CandlestickChart chartData={stockData.chart_1h} T={T} />
            </Card>
          )}

          {/* Technical + Fundamental */}
          <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <Card T={T}>
              <SLabel T={T}>Technical Analysis</SLabel>
              <DataRow T={T} label="RSI" value={`${fmt(stockData.rsi)} · ${stockData.rsi_signal || "—"}`} color={parseFloat(stockData.rsi) < 30 ? T.green : parseFloat(stockData.rsi) > 70 ? T.red : T.text} />
              <DataRow T={T} label="MACD signal" value={stockData.macd_signal} color={stockData.macd_signal?.includes("Bull") ? T.green : T.red} />
              <DataRow T={T} label="MA 50" value={fmt(stockData.ma50)} />
              <DataRow T={T} label="MA 200" value={fmt(stockData.ma200)} />
              <DataRow T={T} label="Support" value={fmt(stockData.support)} color={T.green} />
              <DataRow T={T} label="Resistance" value={fmt(stockData.resistance)} color={T.red} />
              <DataRow T={T} label="Bollinger upper" value={fmt(stockData.bb_upper)} />
              <DataRow T={T} label="Bollinger lower" value={fmt(stockData.bb_lower)} />
            </Card>
            <Card T={T}>
              <SLabel T={T}>Fundamental Analysis</SLabel>
              <DataRow T={T} label="P/E ratio" value={fmt(stockData.pe_ratio)} />
              <DataRow T={T} label="EPS" value={fmt(stockData.eps)} />
              <DataRow T={T} label="Revenue" value={stockData.revenue && stockData.revenue !== "N/A" ? "₹" + (stockData.revenue / 1e12).toFixed(2) + "T" : "—"} />
              <DataRow T={T} label="Profit margin" value={stockData.profit_margin && stockData.profit_margin !== "N/A" ? (stockData.profit_margin * 100).toFixed(2) + "%" : "—"} />
              <DataRow T={T} label="ROE" value={stockData.roe && stockData.roe !== "N/A" ? (stockData.roe * 100).toFixed(2) + "%" : "—"} />
              <DataRow T={T} label="Debt / equity" value={fmt(stockData.debt_to_equity)} />
              <DataRow T={T} label="Dividend yield" value={stockData.dividend_yield && stockData.dividend_yield !== "N/A" ? stockData.dividend_yield + "%" : "—"} />
              <DataRow T={T} label="Market cap" value={stockData.market_cap ? (stockData.market_cap / 1e12).toFixed(2) + "T" : "—"} />
            </Card>
          </div>

          {/* AI Report */}
          {stockReport && (
            <Card T={T} style={{ padding: 0, overflow: "hidden" }}>
              <div style={{ padding: "10px 16px", background: T.bgSub, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: T.textSub, textTransform: "uppercase", letterSpacing: "1px" }}>🤖 AI Analysis Report</span>
                {vColors && <span style={{ fontSize: 12, fontWeight: 600, padding: "3px 14px", borderRadius: 20, color: vColors.color, background: vColors.bg, border: `1px solid ${vColors.border}` }}>{verdict.text}</span>}
              </div>
              <div style={{ padding: "16px 18px" }}>
                <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.85, color: T.text, fontFamily: "inherit" }}>{stockReport}</pre>
              </div>
            </Card>
          )}
        </div>
      )}

      {!stockData && !stockLoading && !stockError && (
        <div style={{ textAlign: "center", padding: "60px 20px", color: T.textTer }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📊</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Search for any asset above</div>
          <div style={{ fontSize: 12 }}>Stocks · Crypto · Forex · Commodities · Indices</div>
        </div>
      )}
    </div>
  )
}
