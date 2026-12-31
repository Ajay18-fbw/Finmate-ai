import { lazy, Suspense, useState } from "react"
import { Link } from "react-router"
import { FileDown, RefreshCw, Search, Star } from "lucide-react"
import { RsiGauge } from "../components/charts/RsiGauge"
import { EmptyState } from "../components/ui/EmptyState"
import { SymbolCombobox } from "../components/ui/SymbolCombobox"
import { FormattedText } from "../features/chat/FormattedText"
import { ShareButton } from "../features/export/ShareButton"
import { downloadBlob, exportName } from "../features/export/download"
import { useExport } from "../features/export/useExport"
import { reportLevels } from "../features/stocks/reportLevels"
import { VERDICT_CLASS, compact, compactMoney, currencySymbol, fmt, fmtPrice, getVerdict, isNum, newListingDay, pct, ratioPct } from "../lib/format"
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
// Why some of a share's figures are blank, or null when none are.
const FIGURES = ["pe_ratio", "eps", "revenue", "profit_margin", "roe", "debt_to_equity", "dividend_yield"]
function blankFiguresNote(d) {
  if (d?.asset_type !== "stock") return null
  const blank = FIGURES.filter(k => !isNum(d[k])).length
  if (blank === FIGURES.length) return "Company figures aren't available for this share right now."
  return blank ? "A dash (—) means there is no reliable figure. A company making a loss has no P/E, for example." : null
}
const upDown = (v) => (isNum(v) ? (Number(v) >= 0 ? "up" : "down") : "")

function StockSearch({ symbol, setSymbol, suggestions, analyzeStock, loading }) {
  return (
    <form role="search" onSubmit={e => { e.preventDefault(); analyzeStock() }}>
      <SymbolCombobox id="stock-search" label="Search a stock, index, crypto, currency or commodity" className={styles.search}
        value={symbol} onChange={setSymbol} suggestions={suggestions} onPick={s => analyzeStock(s.symbol)}
        inputClassName={styles.searchInput} placeholder="Apple, Reliance, TCS, Bitcoin, Gold, USD/INR…"
        icon={<Search size={18} className={styles.searchIcon} aria-hidden="true" />}>
        <button type="submit" className={`fm-btn ${styles.searchBtn}`} disabled={loading}>{loading ? "Analysing…" : "Analyse"}</button>
      </SymbolCombobox>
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
    <div className={styles.levelBar} role="img" aria-label={`Price ${cur}${fmtPrice(p)} is ${Math.round(at)}% of the way from support ${cur}${fmtPrice(s)} to resistance ${cur}${fmtPrice(r)}`}>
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
  const fundNote = blankFiguresNote(d)
  const styleChanged = d && d.trading_style && d.trading_style !== tradingStyle
  const [exporting, runExport] = useExport()
  const prefetchPdf = () => { import("../features/export/pdf") }
  const downloadPdf = () => runExport("pdf", async () => {
    const { stockReportPdf } = await import("../features/export/pdf")
    downloadBlob(await stockReportPdf({ d, report: stockReport, levels, verdict }), exportName([d.symbol], "pdf"))
  }, { ok: "PDF downloaded", fail: "Couldn't make the PDF. Please try again." })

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
                {!d.symbol.startsWith("^") && (
                  <Link to={`/paper?symbol=${encodeURIComponent(d.symbol)}`} className={`btn-ghost ${styles.practice}`}>Practice trade</Link>
                )}
                <button type="button" className={`icon-btn ${watched ? styles.starOn : ""}`} onClick={() => addToWatchlist(d.symbol, d.name)}
                  aria-pressed={watched} aria-label={watched ? `${d.symbol} is in your watchlist` : `Add ${d.symbol} to watchlist`} title={watched ? "In your watchlist" : "Add to watchlist"}>
                  <Star size={18} fill={watched ? "currentColor" : "none"} aria-hidden="true" />
                </button>
              </div>
            </div>
            {resolvedNote && <div className="fm-alert warn">{resolvedNote} Not what you meant? Search the exact ticker, e.g. HDFCLIFE.NS.</div>}
            <div className={styles.priceRow}>
              <span className={`num ${styles.price}`}>{cur}{fmtPrice(d.current_price)}</span>
              <span className={`num ${styles.change} ${upDown(d.price_change_1d)}`}>{pct(d.price_change_1d)} today</span>
              {d.trend && <span className={styles.trend}>{d.trend}</span>}
            </div>
            <dl className={styles.stats}>
              <Stat label="1 month" className={upDown(d.price_change_1m)}>{pct(d.price_change_1m)}</Stat>
              <Stat label={newListingDay(d) ? "Since listing" : "1 year"} className={upDown(d.price_change_1y)}>{pct(d.price_change_1y)}</Stat>
              <Stat label="52W high">{fmtPrice(d["52w_high"])}</Stat>
              <Stat label="52W low">{fmtPrice(d["52w_low"])}</Stat>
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
              <div className={styles.cardHead}><h3 id="rsi-title">RSI (14)</h3><Link to="/learn/rsi" className={styles.learn}>What is RSI?</Link></div>
              <RsiGauge value={d.rsi} />
            </section>
            <section className="fm-card" aria-labelledby="trend-title">
              <div className={styles.cardHead}><h3 id="trend-title">Trend and momentum</h3><Link to="/learn/macd" className={styles.learn}>What is MACD?</Link></div>
              <dl className={styles.rows}>
                <Row label="Trend">{d.trend || "—"}</Row>
                <Row label="MACD" className={d.macd_signal ? (d.macd_signal.includes("Bull") ? "up" : "down") : ""}>
                  {d.macd_signal ? `${d.macd_signal.includes("Bull") ? "▲" : "▼"} ${d.macd_signal}` : "—"}
                </Row>
                <Row label="MA 50">{fmtPrice(d.ma50)}</Row>
                <Row label="MA 200">{fmtPrice(d.ma200)}</Row>
                {isNum(d.ma50) && isNum(d.current_price) && (
                  <Row label="Price vs MA 50" className={upDown(d.current_price - d.ma50)}>{Number(d.current_price) >= Number(d.ma50) ? "▲ Above" : "▼ Below"}</Row>
                )}
              </dl>
            </section>
            <section className="fm-card" aria-labelledby="levels-title">
              <div className={styles.cardHead}><h3 id="levels-title">Key levels</h3><Link to="/learn/support-resistance" className={styles.learn} aria-label="What are support and resistance?">What are these?</Link></div>
              <LevelBar support={d.support} resistance={d.resistance} price={d.current_price} cur={cur} />
              <dl className={styles.rows}>
                <Row label="Support">{fmtPrice(d.support)}</Row>
                <Row label="Resistance">{fmtPrice(d.resistance)}</Row>
                <Row label="Bollinger upper">{fmtPrice(d.bb_upper)}</Row>
                <Row label="Bollinger lower">{fmtPrice(d.bb_lower)}</Row>
              </dl>
            </section>
          </div>

          {/* Fundamentals */}
          <section className="fm-card" aria-labelledby="fund-title">
            <div className={styles.cardHead}><h3 id="fund-title">Fundamentals</h3><Link to="/learn/pe-ratio" className={styles.learn}>What is P/E?</Link></div>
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
            {fundNote && <p className={styles.fundNote}>{fundNote}</p>}
          </section>

          {/* AI report */}
          {stockReport && (
            <section className={`fm-card ${styles.report}`} aria-labelledby="report-title">
              <div className={`${styles.cardHead} ${styles.reportHead}`}>
                <h3 id="report-title">AI analysis report</h3>
                <div className={styles.reportActions}>
                  {verdict && <span className={`pill ${vClass}`}>▶ {verdict.text}</span>}
                  <button type="button" className={`btn-ghost ${styles.action}`} onClick={downloadPdf} onPointerEnter={prefetchPdf} onFocus={prefetchPdf} disabled={!!exporting}>
                    <FileDown size={15} aria-hidden="true" /> {exporting === "pdf" ? "Making PDF…" : "Download PDF"}
                  </button>
                  <ShareButton d={d} verdict={verdict} levels={levels} className={styles.action} />
                </div>
              </div>
              {levels.length > 0 && (
                <dl className={styles.levels}>
                  {levels.map(l => (
                    <div key={l.key} className={`${styles.level} ${styles[l.key]}`}><dt>{l.title}</dt><dd className="num">{cur}{fmtPrice(l.low)}{l.high && <> – {cur}{fmtPrice(l.high)}</>}</dd></div>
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
