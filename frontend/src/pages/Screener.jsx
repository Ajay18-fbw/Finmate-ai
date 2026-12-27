import { useState } from "react"
import { useNavigate } from "react-router"
import axios from "axios"
import { ChevronRight, LayoutGrid, List, RotateCcw } from "lucide-react"
import { Heatmap } from "../components/charts/Heatmap"
import { EmptyState } from "../components/ui/EmptyState"
import { useTilt } from "../hooks/useTilt"
import { API, errorText } from "../lib/api"
import { currencySymbol } from "../lib/format"
import styles from "./Screener.module.css"

// ─── SCREENER PAGE ────────────────────────────────────────────────
const DEFAULTS = { min_rsi: 0, max_rsi: 100, min_pe: 0, max_pe: 9999, min_1y: -100, max_1y: 9999, min_1d: -20, max_1d: 20, macd_signal: "any", trend: "any", asset_type: "all" }
const PRESETS = [
  { icon: "🟢", label: "Oversold stocks",  desc: "RSI under 35, bullish MACD",        c: "var(--up)",   f: { min_rsi: 0, max_rsi: 35, macd_signal: "bullish", trend: "any", asset_type: "stock", min_pe: 0, max_pe: 200, min_1y: -100, max_1y: 500, min_1d: -20, max_1d: 20 } },
  { icon: "🔥", label: "Momentum picks",   desc: "1Y over 30%, uptrend, bullish MACD", c: "var(--warn)", f: { min_1y: 30, max_1y: 500, trend: "up", macd_signal: "bullish", asset_type: "all", min_rsi: 0, max_rsi: 100, min_pe: 0, max_pe: 9999, min_1d: -20, max_1d: 20 } },
  { icon: "💎", label: "Value stocks",     desc: "P/E under 20, 1Y over 10%",          c: "var(--a3)",   f: { min_pe: 1, max_pe: 20, min_1y: 10, max_1y: 500, asset_type: "stock", min_rsi: 0, max_rsi: 100, macd_signal: "any", trend: "any", min_1d: -20, max_1d: 20 } },
  { icon: "🚀", label: "Crypto momentum",  desc: "Crypto, uptrend, 1Y over 20%",       c: "var(--a2)",   f: { asset_type: "crypto", trend: "up", min_1y: 20, max_1y: 9999, min_rsi: 0, max_rsi: 100, macd_signal: "any", min_pe: 0, max_pe: 9999, min_1d: -20, max_1d: 20 } },
  { icon: "📉", label: "Overbought alert", desc: "RSI over 70: a pullback may come",   c: "var(--down)", f: { min_rsi: 70, max_rsi: 100, asset_type: "all", macd_signal: "any", trend: "any", min_pe: 0, max_pe: 9999, min_1y: -100, max_1y: 500, min_1d: -20, max_1d: 20 } },
  { icon: "🛡️", label: "Stable large caps", desc: "Indian stocks, uptrend, RSI 30–60", c: "var(--a1)",   f: { asset_type: "stock", trend: "up", min_rsi: 30, max_rsi: 60, macd_signal: "any", min_pe: 0, max_pe: 9999, min_1y: -100, max_1y: 500, min_1d: -20, max_1d: 20 } },
]
const sameFilters = (a, b) => Object.keys(DEFAULTS).every(k => a[k] === b[k])
const TYPE_ICON = { stock: "📈", crypto: "₿", commodity: "🏅", index: "📊" }

function PresetCard({ p, active, onPick }) {
  const tilt = useTilt(6)
  return (
    <button ref={tilt} type="button" className={`fm-card tilt ${styles.preset} ${active ? styles.presetOn : ""}`} style={{ "--c": p.c }}
      aria-pressed={active} onClick={onPick}>
      <span className="shine" aria-hidden="true" />
      <span className={styles.presetIcon} aria-hidden="true">{p.icon}</span>
      <span className={styles.presetText}><b>{p.label}</b><small>{p.desc}</small></span>
    </button>
  )
}

function Choice({ label, fkey, options, filters, setF }) {
  return (
    <div className={styles.field}>
      <span className={styles.fieldLabel} id={`f-${fkey}`}>{label}</span>
      <div className={`seg ${styles.seg}`} role="group" aria-labelledby={`f-${fkey}`}>
        {options.map(([val, text]) => (
          <button key={val} type="button" aria-pressed={filters[fkey] === val} onClick={() => setF(fkey, val)}>{text}</button>
        ))}
      </div>
    </div>
  )
}

// Two sliders (minimum and maximum). Moving one past the other moves both.
function Range({ label, minKey, maxKey, min, max, step = 1, suffix = "", filters, setFilters }) {
  const lo = filters[minKey], hi = filters[maxKey]
  const show = (v) => (v >= 9000 ? "∞" : `${v}${suffix}`)
  const p = (v) => `${((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100}%`
  const set = (key, v) => setFilters(f => key === minKey
    ? { ...f, [minKey]: v, [maxKey]: Math.max(v, f[maxKey]) }
    : { ...f, [maxKey]: v, [minKey]: Math.min(v, f[minKey]) })
  return (
    <div className={styles.field}>
      <div className={styles.rangeHead}><span className={styles.fieldLabel}>{label}</span><span className="num">{show(lo)} – {show(hi)}</span></div>
      <input type="range" className="fm-range" min={min} max={max} step={step} value={Math.min(max, lo)} style={{ "--p": p(lo) }}
        aria-label={`Minimum ${label}`} aria-valuetext={show(lo)} onChange={e => set(minKey, parseFloat(e.target.value))} />
      <input type="range" className="fm-range" min={min} max={max} step={step} value={Math.min(max, hi)} style={{ "--p": p(hi) }}
        aria-label={`Maximum ${label}`} aria-valuetext={show(hi)} onChange={e => set(maxKey, parseFloat(e.target.value) >= max && maxKey !== "max_rsi" && maxKey !== "max_1d" ? 9999 : parseFloat(e.target.value))} />
    </div>
  )
}

export function ScreenerPage() {
  const navigate = useNavigate()
  const [filters, setFilters] = useState(DEFAULTS)
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [screened, setScreened] = useState(0)
  const [ran, setRan] = useState(false)
  const [view, setView] = useState("list")
  const setF = (key, val) => setFilters(p => ({ ...p, [key]: val }))
  const open = (sym) => navigate(`/stocks/${encodeURIComponent(sym)}`)

  const runScreener = async (e) => {
    e?.preventDefault()
    setLoading(true); setError(""); setResults([]); setRan(true)
    try {
      const params = new URLSearchParams({ ...filters, min_pe: filters.min_pe || 0, max_pe: filters.max_pe || 9999 })
      const r = await axios.get(`${API}/screener?${params}`)
      setResults(r.data.results)
      setScreened(r.data.screened)
    } catch (err) { setError(errorText(err, "The screener couldn't run right now. Please try again.")) }
    finally { setLoading(false) }
  }
  const reset = () => { setFilters(DEFAULTS); setResults([]); setRan(false); setError("") }

  const heatItems = [...results].sort((a, b) => Math.abs(b.change_1d) - Math.abs(a.change_1d))
    .map(r => ({ symbol: r.symbol, name: r.name, change: r.change_1d }))

  return (
    <div className={`page fade-in ${styles.page}`}>
      <div className="label">Markets</div>
      <h1 className="h2">Stock screener</h1>
      <p className="lead">Filter Indian and US stocks, crypto, commodities and indices by RSI, P/E, returns and trend.</p>

      <h2 className={styles.sub}>Quick presets</h2>
      <div className={`g3 ${styles.presets}`}>
        {PRESETS.map(p => <PresetCard key={p.label} p={p} active={sameFilters({ ...DEFAULTS, ...p.f }, filters)} onPick={() => setFilters({ ...DEFAULTS, ...p.f })} />)}
      </div>

      <div className={styles.layout}>
        {/* Filters */}
        <form className={`fm-card ${styles.panel}`} onSubmit={runScreener} aria-label="Screener filters">
          <h2 className={styles.sub}>Filters</h2>
          <Choice label="Asset type" fkey="asset_type" filters={filters} setF={setF} options={[["all", "All"], ["stock", "Stocks"], ["crypto", "Crypto"], ["commodity", "Commodities"], ["index", "Indices"]]} />
          <Choice label="MACD signal" fkey="macd_signal" filters={filters} setF={setF} options={[["any", "Any"], ["bullish", "▲ Bullish"], ["bearish", "▼ Bearish"]]} />
          <Choice label="Trend" fkey="trend" filters={filters} setF={setF} options={[["any", "Any"], ["up", "↑ Uptrend"], ["down", "↓ Downtrend"]]} />
          <Range label="RSI" minKey="min_rsi" maxKey="max_rsi" min={0} max={100} filters={filters} setFilters={setFilters} />
          <Range label="P/E ratio" minKey="min_pe" maxKey="max_pe" min={0} max={200} filters={filters} setFilters={setFilters} />
          <Range label="1-year return" minKey="min_1y" maxKey="max_1y" min={-100} max={500} step={5} suffix="%" filters={filters} setFilters={setFilters} />
          <Range label="Change today" minKey="min_1d" maxKey="max_1d" min={-20} max={20} step={0.5} suffix="%" filters={filters} setFilters={setFilters} />
          <div className={styles.actions}>
            <button type="submit" className={`fm-btn ${styles.run}`} disabled={loading}>{loading ? "Scanning…" : "Screen assets"}</button>
            <button type="button" className="icon-btn" onClick={reset} aria-label="Reset all filters" title="Reset all filters"><RotateCcw size={17} aria-hidden="true" /></button>
          </div>
          <p className={styles.hint}>About 30–40 seconds · 40 symbols scanned in parallel</p>
        </form>

        {/* Results */}
        <section className={styles.results} aria-label="Results">
          <div aria-live="polite">
            {loading && <p className={styles.status}>Scanning all symbols in parallel. This takes about half a minute…</p>}
            {error && <div className="fm-alert" role="alert">{error}</div>}
            {!loading && ran && !error && results.length === 0 && (
              <div className="fm-alert warn">No assets matched your filters. Try widening the ranges or picking another preset.</div>
            )}
          </div>

          {!ran && !loading && (
            <EmptyState icon="🔍" title="Set your filters, then screen">Or start from a quick preset above.</EmptyState>
          )}

          {loading && (
            <div className={styles.skel} aria-hidden="true">{[1, 2, 3, 4, 5, 6].map(i => <div key={i} className="sk" style={{ height: 68 }} />)}</div>
          )}

          {results.length > 0 && !loading && (
            <div className="fade-up">
              <div className={styles.resHead}>
                <p><b className="grad-text">{results.length}</b> of {screened} assets matched{view === "list" ? " · sorted by 1-year return" : " · tiles show today's move"}</p>
                <div className="seg" role="group" aria-label="Show results as">
                  <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={14} aria-hidden="true" /> List</button>
                  <button type="button" aria-pressed={view === "heat"} onClick={() => setView("heat")}><LayoutGrid size={14} aria-hidden="true" /> Heatmap</button>
                </div>
              </div>

              {view === "heat" ? <Heatmap items={heatItems} onPick={open} /> : (
                <ol className={styles.list}>
                  {results.map((r, i) => {
                    const up1d = r.change_1d >= 0, up1y = r.change_1y >= 0, bull = r.macd === "Bullish", upT = r.trend === "Uptrend"
                    return (
                      <li key={r.symbol}>
                        <button type="button" className={`fm-card is-clickable ${styles.item}`} onClick={() => open(r.symbol)}
                          aria-label={`${r.name}, ${r.symbol}. Open the analysis`}>
                          <span className={styles.rank}>#{i + 1}</span>
                          <span className={styles.who}>
                            <b><span aria-hidden="true">{TYPE_ICON[r.asset_type] || "📈"}</span> {r.name}</b>
                            <small className="num">{r.symbol}</small>
                          </span>
                          <span className={styles.price}>
                            <b className="num">{currencySymbol(r.currency)}{r.price?.toLocaleString("en-IN")}</b>
                            <small className={`num ${up1d ? "up" : "down"}`}>{up1d ? "▲" : "▼"} {Math.abs(r.change_1d).toFixed(2)}% today</small>
                          </span>
                          <span className={styles.metric}><small>RSI</small><b className="num">{r.rsi?.toFixed(1) ?? "—"}</b></span>
                          <span className={styles.metric}><small>P/E</small><b className="num">{r.pe || "—"}</b></span>
                          <span className={styles.metric}><small>1Y</small><b className={`num ${up1y ? "up" : "down"}`}>{up1y ? "▲" : "▼"} {Math.abs(r.change_1y).toFixed(1)}%</b></span>
                          <span className={styles.badges}>
                            <span className={`pill ${bull ? "up" : "down"}`}>{bull ? "▲" : "▼"} {r.macd}</span>
                            <span className={`pill ${upT ? "up" : "down"}`}>{upT ? "↑ Up" : "↓ Down"}</span>
                          </span>
                          <ChevronRight size={18} className={styles.chev} aria-hidden="true" />
                        </button>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
