import { lazy, Suspense, useId, useState } from "react"
import { RefreshCw, Search, Star } from "lucide-react"
import { RsiGauge } from "../components/charts/RsiGauge"
import { EmptyState } from "../components/ui/EmptyState"
import { FormattedText } from "../features/chat/FormattedText"
import { reportLevels } from "../features/stocks/reportLevels"
import { VERDICT_CLASS, compact, compactMoney, currencySymbol, fmt, getVerdict, isNum, pct, ratioPct } from "../lib/format"
import styles from "./Stocks.module.css"

// The chart library is only downloaded when a chart is shown.
const PriceChart = lazy(() => import("../components/charts/PriceChart"))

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
const STYLES = [
  { key: "intraday",   icon: "⚡", label: "Intraday",   desc: "Same day" },
  { key: "swing",      icon: "🔄", label: "Swing",      desc: "2–10 days" },
  { key: "positional", icon: "📅", label: "Positional", desc: "Weeks–months" },
  { key: "longterm",   icon: "🌱", label: "Long-term",  desc: "1 yr+" },
]
const upDown = (v) => (parseFloat(v) >= 0 ? "up" : "down")

// Search box with an accessible autocomplete list (arrow keys, Enter, Escape).
function StockSearch({ symbol, setSymbol, suggestions, analyzeStock, loading }) {
  const listId = useId()
  const [nav, setNav] = useState({ list: null, idx: -1 })
  const [dismissed, setDismissed] = useState(null)
  const idx = nav.list === suggestions ? nav.idx : -1
  const open = suggestions.length > 0 && dismissed !== suggestions
  const n = suggestions.length

  const move = (d) => setNav({ list: suggestions, idx: idx === -1 && d < 0 ? n - 1 : (idx + d + n) % n })
  const onKey = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!n) return
      e.preventDefault()
      if (!open) { setDismissed(null); return }
      move(e.key === "ArrowDown" ? 1 : -1)
    } else if (e.key === "Enter" && open && idx >= 0) {
      e.preventDefault(); analyzeStock(suggestions[idx].symbol)
    } else if (e.key === "Escape" && open) {
      e.preventDefault(); setDismissed(suggestions)
    }
  }

  return (
    <form className={styles.search} role="search" onSubmit={e => { e.preventDefault(); analyzeStock() }}>
      <label htmlFor="stock-search" className="sr-only">Search a stock, index, crypto, currency or commodity</label>
      <Search size={18} className={styles.searchIcon} aria-hidden="true" />
      <input id="stock-search" className={`fm-input ${styles.searchInput}`} value={symbol} autoComplete="off" spellCheck={false}
        onChange={e => { setSymbol(e.target.value); setDismissed(null) }} onKeyDown={onKey}
        onBlur={() => setDismissed(suggestions)} onFocus={() => setDismissed(null)}
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && idx >= 0 ? `${listId}-${idx}` : undefined}
        placeholder="Apple, Reliance, TCS, Bitcoin, Gold, USD/INR…" />
      <button type="submit" className={`fm-btn ${styles.searchBtn}`} disabled={loading}>{loading ? "Analysing…" : "Analyse"}</button>
      {open && (
        <ul id={listId} role="listbox" className={styles.suggest} aria-label="Matching assets">
          {suggestions.map((s, i) => (
            <li key={s.symbol} id={`${listId}-${i}`} role="option" aria-selected={i === idx}
              className={`${styles.option} ${i === idx ? styles.optionOn : ""}`}
              onMouseDown={e => e.preventDefault()} onClick={() => analyzeStock(s.symbol)}>
              <span className={styles.optName}>{s.name}</span>
              <span className={styles.optTags}><span className={`num ${styles.tag}`}>{s.symbol}</span>{s.exchange && <span className={styles.tagEx}>{s.exchange}</span>}</span>
            </li>
          ))}
        </ul>
      )}
    </form>
  )
}

function Stat({ label, children, className = "" }) {
  return <div className={styles.stat}><dt>{label}</dt><dd className={`num ${className}`}>{children}</dd></div>
}
function Row({ label, children, className = "" }) {
  return <div className={styles.row}><dt>{label}</dt><dd className={`num ${className}`}>{children}</dd></div>
}

// Where today's price sits between support and resistance.
function LevelBar({ support, resistance, price, cur }) {
  if (![support, resistance, price].every(isNum) || Number(resistance) <= Number(support)) return null
  const s = Number(support), r = Number(resistance), p = Number(price)
  const at = Math.max(0, Math.min(100, ((p - s) / (r - s)) * 100))
  return (
    <div className={styles.levelBar} role="img" aria-label={`Price ${cur}${fmt(p)} is ${Math.round(at)}% of the way from support ${cur}${fmt(s)} to resistance ${cur}${fmt(r)}`}>
      <div className={styles.levelTrack}><i style={{ left: `${at}%` }} /></div>
      <div className={styles.levelEnds} aria-hidden="true"><span>Support</span><span>Now</span><span>Resistance</span></div>
    </div>
  )
}

export function StocksPage({ symbol, setSymbol, suggestions, stockData: d, stockReport, stockLoading, stockError, analyzeStock, addToWatchlist, isWatched, tradingStyle, setTradingStyle }) {
  const [category, setCategory] = useState("India")
  const verdict = getVerdict(d?.verdict)
  const vClass = verdict ? VERDICT_CLASS[verdict.k] : ""
  const ms = d?.market_status
  const cur = currencySymbol(d?.currency)
  const watched = d ? isWatched(d.symbol) : false
  const levels = reportLevels(stockReport)
  // When the typed text was matched by prefix or Yahoo search, say what we picked.
  const resolvedNote = d?.resolved && ["prefix", "search"].includes(d.resolved.how)
    && String(d.searched || "").trim().toUpperCase() !== d.resolved.symbol.toUpperCase()
    ? `Showing ${d.resolved.name} (${d.resolved.symbol}) for “${d.searched}”.` : null
  const styleChanged = d && d.trading_style && d.trading_style !== tradingStyle

  return (
    <div className={`page fade-in ${styles.page}`}>
      <div className="label">Markets</div>
      <h1 className="h2">Stock analysis</h1>
      <p className="lead">Search any stock, index, crypto, currency or commodity for live data and an AI report with a clear verdict.</p>

      <StockSearch symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} analyzeStock={analyzeStock} loading={stockLoading} />

      {/* Popular picks by market */}
      <div className={styles.picks}>
        <div className={`seg ${styles.seg}`} role="group" aria-label="Market">
          {Object.keys(QUICK_PICKS).map(c => (
            <button key={c} type="button" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>
          ))}
        </div>
        <div className={styles.chips} role="group" aria-label={`Popular in ${category}`}>
          {QUICK_PICKS[category].map(([sym, label]) => (
            <button key={sym} type="button" className="chip" title={sym} disabled={stockLoading} onClick={() => analyzeStock(sym)}>{label}</button>
          ))}
        </div>
      </div>

      {/* Report style */}
      <fieldset className={`fm-card ${styles.styleCard}`}>
        <legend className="sr-only">AI report style</legend>
        <div className={styles.styleHead} aria-hidden="true">
          <b>AI report style</b><span>The report's entry, stop-loss and target suit how you trade.</span>
        </div>
        <div className={styles.styleOpts}>
          {STYLES.map(s => (
            <label key={s.key} className={`${styles.styleOpt} ${tradingStyle === s.key ? styles.styleOn : ""}`}>
              <input type="radio" name="trading-style" className="sr-only" value={s.key} checked={tradingStyle === s.key} onChange={() => setTradingStyle(s.key)} />
              <span aria-hidden="true">{s.icon}</span><b>{s.label}</b><small>{s.desc}</small>
            </label>
          ))}
        </div>
        {styleChanged && !stockLoading && (
          <button type="button" className={`btn-ghost ${styles.rerun}`} onClick={() => analyzeStock(d.symbol)}>
            <RefreshCw size={14} aria-hidden="true" /> Re-run {d.symbol} as {STYLES.find(s => s.key === tradingStyle)?.label}
          </button>
        )}
      </fieldset>

      <div aria-live="polite">
        {stockError && <div className="fm-alert fade-in" role="alert">{stockError}</div>}
        {stockLoading && <p className={styles.loadingText}>Fetching live data and writing the AI report (20–30 s)…</p>}
      </div>

      {stockLoading && (
        <div className={styles.skel} aria-hidden="true">
          <div className="sk" style={{ height: 150 }} />
          <div className="sk" style={{ height: 340 }} />
          <div className="g3"><div className="sk" style={{ height: 230 }} /><div className="sk" style={{ height: 230 }} /><div className="sk" style={{ height: 230 }} /></div>
          <div className="sk" style={{ height: 200 }} />
        </div>
      )}

      {d && !stockLoading && (
        <div className={`fade-up ${styles.result}`}>
          {/* Header */}
          <section className={`fm-card ${styles.head}`} aria-labelledby="stock-name">
            <div className={styles.headTop}>
              <div className={styles.headMain}>
                <div className={styles.meta}>
                  <span className={`num ${styles.sym}`}>{d.symbol}</span>
                  <span>{d.sector && d.sector !== "N/A" ? d.sector : "Global market"}</span>
                  {ms && <span className={`pill ${ms.is_open ? "up" : "warn"}`} title={ms.note}>{ms.is_open ? "● Open" : "○ Closed"} · {ms.market}{ms.data_note ? ` · ${ms.data_note}` : ""}</span>}
                  {d.fetched_at && <span className={styles.fetched}>fetched {d.fetched_at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}</span>}
                </div>
                <h2 id="stock-name" className={styles.name}>{d.name}</h2>
              </div>
              <div className={styles.headActions}>
                {verdict && <span className={`pill ${vClass} ${styles.verdict}`}>▶ {verdict.text}</span>}
                <button type="button" className={`icon-btn ${watched ? styles.starOn : ""}`} onClick={() => addToWatchlist(d.symbol, d.name)}
                  aria-pressed={watched} aria-label={watched ? `${d.symbol} is in your watchlist` : `Add ${d.symbol} to watchlist`} title={watched ? "In your watchlist" : "Add to watchlist"}>
                  <Star size={18} fill={watched ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              </div>
            </div>
            {resolvedNote && <div className="fm-alert warn">{resolvedNote} Not what you meant? Search the exact ticker, e.g. HDFCLIFE.NS.</div>}
            <div className={styles.priceRow}>
              <span className={`num ${styles.price}`}>{cur}{fmt(d.current_price)}</span>
              <span className={`num ${styles.change} ${upDown(d.price_change_1d)}`}>{pct(d.price_change_1d)} today</span>
              {d.trend && <span className={styles.trend}>{d.trend}</span>}
            </div>
            <dl className={styles.stats}>
              <Stat label="1 month" className={upDown(d.price_change_1m)}>{pct(d.price_change_1m)}</Stat>
              <Stat label="1 year" className={upDown(d.price_change_1y)}>{pct(d.price_change_1y)}</Stat>
              <Stat label="52W high">{fmt(d["52w_high"])}</Stat>
              <Stat label="52W low">{fmt(d["52w_low"])}</Stat>
              <Stat label="Volume">{compact(d.volume, d.currency)}</Stat>
              <Stat label="Market cap">{compactMoney(d.market_cap, d.currency)}</Stat>
            </dl>
          </section>

          {/* Chart */}
          <section className="fm-card" aria-labelledby="chart-title">
            <div className={styles.cardHead}>
              <h3 id="chart-title">Price chart</h3>
              <span className={styles.range} title="The backend provides the last hour of 5-minute candles">1H · 5-min candles</span>
            </div>
            {d.chart_1h?.close?.length > 1
              ? <Suspense fallback={<div className="sk" style={{ height: 330 }} />}><PriceChart data={d.chart_1h} currency={d.currency} /></Suspense>
              : <p className={styles.muted}>Intraday candles aren't available for this asset right now (the market may be closed or the data delayed).</p>}
          </section>

          {/* Technicals */}
          <div className="g3">
            <section className="fm-card" aria-labelledby="rsi-title">
              <div className={styles.cardHead}><h3 id="rsi-title">RSI (14)</h3></div>
              <RsiGauge value={d.rsi} />
            </section>
            <section className="fm-card" aria-labelledby="trend-title">
              <div className={styles.cardHead}><h3 id="trend-title">Trend and momentum</h3></div>
              <dl className={styles.rows}>
                <Row label="Trend">{d.trend || "—"}</Row>
                <Row label="MACD" className={d.macd_signal ? (d.macd_signal.includes("Bull") ? "up" : "down") : ""}>
                  {d.macd_signal ? `${d.macd_signal.includes("Bull") ? "▲" : "▼"} ${d.macd_signal}` : "—"}
                </Row>
                <Row label="MA 50">{fmt(d.ma50)}</Row>
                <Row label="MA 200">{fmt(d.ma200)}</Row>
                {isNum(d.ma50) && isNum(d.current_price) && (
                  <Row label="Price vs MA 50" className={upDown(d.current_price - d.ma50)}>{Number(d.current_price) >= Number(d.ma50) ? "▲ Above" : "▼ Below"}</Row>
                )}
              </dl>
            </section>
            <section className="fm-card" aria-labelledby="levels-title">
              <div className={styles.cardHead}><h3 id="levels-title">Key levels</h3></div>
              <LevelBar support={d.support} resistance={d.resistance} price={d.current_price} cur={cur} />
              <dl className={styles.rows}>
                <Row label="Support">{fmt(d.support)}</Row>
                <Row label="Resistance">{fmt(d.resistance)}</Row>
                <Row label="Bollinger upper">{fmt(d.bb_upper)}</Row>
                <Row label="Bollinger lower">{fmt(d.bb_lower)}</Row>
              </dl>
            </section>
          </div>

          {/* Fundamentals */}
          <section className="fm-card" aria-labelledby="fund-title">
            <div className={styles.cardHead}><h3 id="fund-title">Fundamentals</h3></div>
            <dl className={styles.fund}>
              <Stat label="P/E ratio">{fmt(d.pe_ratio)}</Stat>
              <Stat label="EPS">{fmt(d.eps)}</Stat>
              <Stat label="Revenue">{compactMoney(d.revenue, d.currency)}</Stat>
              <Stat label="Profit margin">{ratioPct(d.profit_margin)}</Stat>
              <Stat label="ROE">{ratioPct(d.roe)}</Stat>
              <Stat label="Debt / equity">{fmt(d.debt_to_equity)}</Stat>
              <Stat label="Dividend yield">{isNum(d.dividend_yield) ? `${d.dividend_yield}%` : "—"}</Stat>
              <Stat label="Market cap">{compactMoney(d.market_cap, d.currency)}</Stat>
            </dl>
          </section>

          {/* AI report */}
          {stockReport && (
            <section className={`fm-card ${styles.report}`} aria-labelledby="report-title">
              <div className={styles.cardHead}>
                <h3 id="report-title">AI analysis report</h3>
                {verdict && <span className={`pill ${vClass}`}>▶ {verdict.text}</span>}
              </div>
              {levels.length > 0 && (
                <dl className={styles.levels}>
                  {levels.map(l => (
                    <div key={l.key} className={`${styles.level} ${styles[l.key]}`}><dt>{l.title}</dt><dd className="num">{cur}{fmt(l.low)}{l.high && <> – {cur}{fmt(l.high)}</>}</dd></div>
                  ))}
                </dl>
              )}
              <div className={`md ${styles.reportText}`}><FormattedText text={stockReport} /></div>
              <p className={styles.disclaimer}>AI-generated for education only, not SEBI-registered investment advice.</p>
            </section>
          )}
        </div>
      )}

      {!d && !stockLoading && !stockError && (
        <EmptyState icon="📊" title="Search for any asset">Stocks · Indices · Crypto · Forex · Commodities. Try a popular pick above.</EmptyState>
      )}
    </div>
  )
}
