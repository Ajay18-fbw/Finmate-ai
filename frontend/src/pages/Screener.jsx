import { useState } from "react"
import axios from "axios"
import { ThinkDots } from "../components/ui/primitives"
import { API } from "../lib/api"

// ─── SCREENER PAGE ────────────────────────────────────────────────
// Row components live at top level: defined inside ScreenerPage they were a new
// component type on every render, so the sliders remounted mid-drag.
function ScreenerSliderRow({ label, minKey, maxKey, min, max, step = 1, suffix = "", filters, setF, T }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 500, color: T.textSub }}>{label}</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: T.text, fontFamily: T.mono }}>
          {filters[minKey]}{suffix} — {filters[maxKey] >= 9000 ? "∞" : filters[maxKey] + suffix}
        </span>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input type="range" min={min} max={max} step={step} value={filters[minKey]}
          onChange={e => setF(minKey, parseFloat(e.target.value))}
          style={{ flex: 1, accentColor: T.accent }} />
        <input type="range" min={min} max={max} step={step} value={filters[maxKey]}
          onChange={e => setF(maxKey, parseFloat(e.target.value))}
          style={{ flex: 1, accentColor: T.accent }} />
      </div>
    </div>
  )
}

function ScreenerSelectRow({ label, fkey, options, filters, setF, T }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>{label}</label>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {options.map(([val, lbl]) => (
          <button key={val} onClick={() => setF(fkey, val)}
            style={{ padding: "5px 14px", borderRadius: 16, fontSize: 12, fontWeight: 500, border: `1px solid ${filters[fkey] === val ? T.accent : T.border}`, background: filters[fkey] === val ? T.accentBg : T.bg, color: filters[fkey] === val ? T.accent : T.textSub, cursor: "pointer", transition: "all 0.15s" }}>
            {lbl}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ScreenerPage({ T, analyzeStock, setTab }) {
  const [filters, setFilters] = useState({
    min_rsi    : 0,   max_rsi  : 100,
    min_pe     : 0,   max_pe   : 9999,
    min_1y     : -100,max_1y   : 9999,
    min_1d     : -20, max_1d   : 20,
    macd_signal: "any",
    trend      : "any",
    asset_type : "all",
  })
  const [results, setResults]   = useState([])
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState("")
  const [screened, setScreened] = useState(0)
  const [ran, setRan]           = useState(false)

  const setF = (key, val) => setFilters(p => ({ ...p, [key]: val }))

  const presets = [
    { label: "🟢 Oversold Stocks",   desc: "RSI < 35, Bullish MACD",         f: { min_rsi:0, max_rsi:35, macd_signal:"bullish", trend:"any", asset_type:"stock", min_pe:0, max_pe:200, min_1y:-100, max_1y:500, min_1d:-20, max_1d:20 } },
    { label: "🔥 Momentum Picks",    desc: "1Y > 30%, Uptrend, Bullish MACD", f: { min_1y:30, max_1y:500, trend:"up", macd_signal:"bullish", asset_type:"all", min_rsi:0, max_rsi:100, min_pe:0, max_pe:9999, min_1d:-20, max_1d:20 } },
    { label: "💎 Value Stocks",      desc: "P/E < 20, 1Y > 10%",             f: { min_pe:1, max_pe:20, min_1y:10, max_1y:500, asset_type:"stock", min_rsi:0, max_rsi:100, macd_signal:"any", trend:"any", min_1d:-20, max_1d:20 } },
    { label: "🚀 Crypto Momentum",   desc: "Crypto, Uptrend, 1Y > 20%",      f: { asset_type:"crypto", trend:"up", min_1y:20, max_1y:9999, min_rsi:0, max_rsi:100, macd_signal:"any", min_pe:0, max_pe:9999, min_1d:-20, max_1d:20 } },
    { label: "📉 Overbought Alert",  desc: "RSI > 70 — possible correction",  f: { min_rsi:70, max_rsi:100, asset_type:"all", macd_signal:"any", trend:"any", min_pe:0, max_pe:9999, min_1y:-100, max_1y:500, min_1d:-20, max_1d:20 } },
    { label: "🛡️ Stable Large Cap",  desc: "Indian stocks, Uptrend, Low RSI", f: { asset_type:"stock", trend:"up", min_rsi:30, max_rsi:60, macd_signal:"any", min_pe:0, max_pe:9999, min_1y:-100, max_1y:500, min_1d:-20, max_1d:20 } },
  ]

  const runScreener = async () => {
    setLoading(true); setError(""); setResults([]); setRan(true)
    try {
      const params = new URLSearchParams({
        ...filters,
        min_pe : filters.min_pe  || 0,
        max_pe : filters.max_pe  || 9999,
      })
      const r = await axios.get(`${API}/screener?${params}`)
      setResults(r.data.results)
      setScreened(r.data.screened)
      if (r.data.results.length === 0) setError("No stocks matched your filters. Try adjusting the criteria.")
    } catch { setError("The screener couldn't run right now. Please try again.") }
    finally { setLoading(false) }
  }

  const rowProps = { filters, setF, T }

  return (
    <div className="fade-in" style={{ maxWidth: 1000, margin: "0 auto", padding: "20px 20px 80px" }}>

      {/* Header */}
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>🔍 Stock Screener</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Filter assets by RSI, P/E, returns, and trend. Covers Indian stocks, US stocks, Crypto, and Commodities.</p>
      </div>

      {/* Preset filters */}
      <div style={{ marginBottom: 18 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 10 }}>Quick Presets</div>
        <div className="three-col" style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8 }}>
          {presets.map((p, i) => (
            <button key={i} onClick={() => { setFilters(p.f) }}
              style={{ padding: "10px 14px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.bg, cursor: "pointer", textAlign: "left", transition: "all 0.15s" }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.background = T.accentBg }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.background = T.bg }}>
              <div style={{ fontSize: 12, fontWeight: 500, color: T.text, marginBottom: 2 }}>{p.label}</div>
              <div style={{ fontSize: 11, color: T.textTer }}>{p.desc}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 14, alignItems: "start" }}>

        {/* Filters panel */}
        <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", position: "sticky", top: 70 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 16 }}>Filters</div>

          <ScreenerSelectRow {...rowProps} label="Asset Type" fkey="asset_type" options={[["all","All"],["stock","Stocks"],["crypto","Crypto"],["commodity","Commodities"],["index","Indices"]]} />
          <ScreenerSelectRow {...rowProps} label="MACD Signal" fkey="macd_signal" options={[["any","Any"],["bullish","Bullish 🟢"],["bearish","Bearish 🔴"]]} />
          <ScreenerSelectRow {...rowProps} label="Trend" fkey="trend" options={[["any","Any"],["up","Uptrend 🟢"],["down","Downtrend 🔴"]]} />

          <ScreenerSliderRow {...rowProps} label="RSI Range" minKey="min_rsi" maxKey="max_rsi" min={0} max={100} step={1} />
          <ScreenerSliderRow {...rowProps} label="P/E Ratio" minKey="min_pe" maxKey="max_pe" min={0} max={200} step={1} />
          <ScreenerSliderRow {...rowProps} label="1Y Return %" minKey="min_1y" maxKey="max_1y" min={-100} max={500} step={5} suffix="%" />
          <ScreenerSliderRow {...rowProps} label="1D Change %" minKey="min_1d" maxKey="max_1d" min={-20} max={20} step={0.5} suffix="%" />

          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={runScreener} disabled={loading}
              style={{ flex: 1, padding: 12, background: loading ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 13, fontWeight: 500, transition: "background 0.15s", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              {loading ? <><ThinkDots /> Scanning...</> : "🔍 Screen →"}
            </button>
            <button onClick={() => { setFilters({ min_rsi:0, max_rsi:100, min_pe:0, max_pe:9999, min_1y:-100, max_1y:9999, min_1d:-20, max_1d:20, macd_signal:"any", trend:"any", asset_type:"all" }); setResults([]); setRan(false); setError("") }}
              style={{ padding: "12px 14px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.bgSub, color: T.textSub, fontSize: 13, cursor: "pointer", transition: "all 0.15s" }}
              title="Reset all filters">
              ↺
            </button>
          </div>
          <div style={{ fontSize: 11, color: T.textTer, textAlign: "center", marginTop: 8 }}>~30-40 seconds · 40 symbols scanned in parallel</div>
        </div>

        {/* Results */}
        <div>
          {!ran && !loading && (
            <div style={{ textAlign: "center", padding: "60px 20px", color: T.textTer }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
              <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Set your filters and click Screen Stocks</div>
              <div style={{ fontSize: 12 }}>Or pick a quick preset above</div>
            </div>
          )}

          {loading && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[1,2,3,4,5,6].map(i => (
                <div key={i} style={{ height: 72, background: `linear-gradient(90deg,${T.skeletonA} 25%,${T.skeletonB} 50%,${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 12 }} />
              ))}
              <div style={{ textAlign: "center", fontSize: 12, color: T.textSub, marginTop: 4 }}>Scanning all symbols in parallel — please wait...</div>
            </div>
          )}

          {error && (
            <div style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "14px 16px", color: T.red, fontSize: 13 }}>❌ {error}</div>
          )}

          {results.length > 0 && (
            <div className="fade-up">
              <div style={{ fontSize: 12, color: T.textSub, marginBottom: 10 }}>
                <strong style={{ color: T.accent }}>{results.length}</strong> of {screened} assets matched · sorted by 1Y return
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {results.map((r, i) => {
                  const isUp1d = r.change_1d >= 0
                  const isUp1y = r.change_1y >= 0
                  const rsiColor = r.rsi < 30 ? T.green : r.rsi > 70 ? T.red : T.amber
                  const typeEmoji = { stock: "📈", crypto: "₿", commodity: "🏅", index: "📊" }[r.asset_type] || "📈"
                  return (
                    <div key={i} onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(r.symbol), 100) }}
                      style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "12px 16px", cursor: "pointer", transition: "all 0.15s", display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}
                      onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.boxShadow = T.shadow }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none" }}>

                      {/* Rank */}
                      <div style={{ fontSize: 12, fontWeight: 700, color: T.textTer, width: 24, textAlign: "center", flexShrink: 0 }}>#{i+1}</div>

                      {/* Name + symbol */}
                      <div style={{ flex: 1, minWidth: 120 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.text, display: "flex", alignItems: "center", gap: 6 }}>
                          {typeEmoji} {r.name}
                        </div>
                        <div style={{ fontSize: 11, color: T.textTer, marginTop: 1 }}>{r.symbol}</div>
                      </div>

                      {/* Price */}
                      <div style={{ textAlign: "right", minWidth: 80 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: T.mono }}>
                          {r.currency === "USD" ? "$" : "₹"}{r.price?.toLocaleString("en-IN")}
                        </div>
                        <div style={{ fontSize: 11, color: isUp1d ? T.green : T.red, fontWeight: 500 }}>
                          {isUp1d ? "▲" : "▼"} {Math.abs(r.change_1d).toFixed(2)}% today
                        </div>
                      </div>

                      {/* RSI */}
                      <div style={{ textAlign: "center", minWidth: 60 }}>
                        <div style={{ fontSize: 10, color: T.textTer, marginBottom: 2 }}>RSI</div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: rsiColor, fontFamily: T.mono }}>{r.rsi?.toFixed(1)}</div>
                      </div>

                      {/* P/E */}
                      <div style={{ textAlign: "center", minWidth: 50 }}>
                        <div style={{ fontSize: 10, color: T.textTer, marginBottom: 2 }}>P/E</div>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.text, fontFamily: T.mono }}>{r.pe || "—"}</div>
                      </div>

                      {/* 1Y Return */}
                      <div style={{ textAlign: "center", minWidth: 70 }}>
                        <div style={{ fontSize: 10, color: T.textTer, marginBottom: 2 }}>1Y Return</div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: isUp1y ? T.green : T.red, fontFamily: T.mono }}>
                          {isUp1y ? "▲" : "▼"} {Math.abs(r.change_1y).toFixed(1)}%
                        </div>
                      </div>

                      {/* MACD + Trend badges */}
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, fontWeight: 600, color: r.macd === "Bullish" ? T.green : T.red, background: r.macd === "Bullish" ? T.greenBg : T.redBg, border: `1px solid ${r.macd === "Bullish" ? T.greenBd : T.redBd}` }}>
                          {r.macd}
                        </span>
                        <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, fontWeight: 600, color: r.trend === "Uptrend" ? T.green : T.red, background: r.trend === "Uptrend" ? T.greenBg : T.redBg, border: `1px solid ${r.trend === "Uptrend" ? T.greenBd : T.redBd}` }}>
                          {r.trend === "Uptrend" ? "↑ Up" : "↓ Down"}
                        </span>
                      </div>

                      <div style={{ fontSize: 11, color: T.accent, flexShrink: 0 }}>Analyze →</div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
