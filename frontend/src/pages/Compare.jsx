import { useState, useEffect, useRef } from "react"
import axios from "axios"
import { API } from "../lib/api"
import { clrVal, fmt, pct } from "../lib/format"

// ─── COMPARE PAGE ─────────────────────────────────────────────────
function MetricRow({ label, v1, v2, higherIsBetter = true, T }) {
  const n1 = parseFloat(v1), n2 = parseFloat(v2)
  const valid = !isNaN(n1) && !isNaN(n2)
  const w1 = valid && (higherIsBetter ? n1 > n2 : n1 < n2)
  const w2 = valid && (higherIsBetter ? n2 > n1 : n2 < n1)
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 1fr", gap: 8, padding: "8px 0", borderBottom: `1px solid ${T.border}`, alignItems: "center" }}>
      <div style={{ fontSize: 12, fontWeight: w1 ? 600 : 400, color: w1 ? T.green : T.text, fontFamily: T.mono, textAlign: "right" }}>
        {v1 || "—"}{w1 && " ✓"}
      </div>
      <div style={{ fontSize: 11, color: T.textTer, textAlign: "center" }}>{label}</div>
      <div style={{ fontSize: 12, fontWeight: w2 ? 600 : 400, color: w2 ? T.green : T.text, fontFamily: T.mono }}>
        {w2 && "✓ "}{v2 || "—"}
      </div>
    </div>
  )
}

export function ComparePage({ T, analyzeStock, setTab }) {
  const [sym1, setSym1] = useState("")
  const [sym2, setSym2] = useState("")
  const [sug1, setSug1] = useState([])
  const [sug2, setSug2] = useState([])
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  // Values filled in by a click (quick-compare chip or a suggestion): don't search for them
  const pickedRef = useRef({ 1: "", 2: "" })

  // Autocomplete for sym1
  useEffect(() => {
    if (sym1 === pickedRef.current[1]) return
    const short = sym1.length < 2
    const t = setTimeout(async () => {
      if (short) { setSug1([]); return }
      try { const r = await axios.get(`${API}/search/${encodeURIComponent(sym1)}`); setSug1(r.data.results.slice(0,5)) } catch { /* best effort: ignore */ }
    }, short ? 0 : 300)
    return () => clearTimeout(t)
  }, [sym1])

  // Autocomplete for sym2
  useEffect(() => {
    if (sym2 === pickedRef.current[2]) return
    const short = sym2.length < 2
    const t = setTimeout(async () => {
      if (short) { setSug2([]); return }
      try { const r = await axios.get(`${API}/search/${encodeURIComponent(sym2)}`); setSug2(r.data.results.slice(0,5)) } catch { /* best effort: ignore */ }
    }, short ? 0 : 300)
    return () => clearTimeout(t)
  }, [sym2])

  const compare = async () => {
    if (!sym1.trim() || !sym2.trim()) return
    setSug1([]); setSug2([])
    setLoading(true); setResult(null); setError("")
    try {
      const r = await axios.get(`${API}/compare`, { params: { sym1, sym2 } })
      setResult(r.data)
    } catch { setError("Comparison failed. Please check the symbols and try again.") }
    finally { setLoading(false) }
  }

  const presets = [["TCS.NS", "INFY.NS"], ["RELIANCE.NS", "HDFCBANK.NS"], ["BTC-USD", "ETH-USD"], ["AAPL", "MSFT"]]

  const d1 = result?.sym1?.data
  const d2 = result?.sym2?.data

  return (
    <div className="fade-in" style={{ maxWidth: 900, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>⚖️ Stock Comparison</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Compare two assets side-by-side — technical, fundamental, and AI verdict.</p>
      </div>

      {/* Preset pairs */}
      <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: T.textTer, alignSelf: "center" }}>Quick compare:</span>
        {presets.map(([a, b], i) => (
          <button key={i} onClick={() => { pickedRef.current = { 1: a, 2: b }; setSym1(a); setSym2(b); setSug1([]); setSug2([]) }}
            style={{ padding: "4px 12px", border: `1px solid ${T.border}`, borderRadius: 16, fontSize: 11, color: T.textSub, background: T.bg, cursor: "pointer", transition: "all 0.15s" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
            {a.replace(".NS","").replace("-USD","")} vs {b.replace(".NS","").replace("-USD","")}
          </button>
        ))}
      </div>

      {/* Search inputs */}
      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
        {[
          { n: 1, val: sym1, setVal: setSym1, sug: sug1, setSug: setSug1, placeholder: "Stock 1 — e.g. TCS.NS" },
          { n: 2, val: sym2, setVal: setSym2, sug: sug2, setSug: setSug2, placeholder: "Stock 2 — e.g. INFY.NS" },
        ].map((field, idx) => (
          <div key={idx} style={{ position: "relative" }}>
            <input value={field.val} onChange={e => field.setVal(e.target.value)}
              onKeyDown={e => e.key === "Enter" && compare()}
              placeholder={field.placeholder}
              style={{ width: "100%", padding: "11px 16px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 10, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
              onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${T.accent} 13%, transparent)` }}
              onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
            />
            {field.sug.length > 0 && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: T.bg, border: `1px solid ${T.borderEm}`, borderRadius: 10, boxShadow: T.shadow, zIndex: 200, overflow: "hidden" }}>
                {field.sug.map((s, i) => (
                  <div key={i} onClick={() => { pickedRef.current[field.n] = s.symbol; field.setVal(s.symbol); field.setSug([]) }}
                    style={{ padding: "9px 14px", cursor: "pointer", fontSize: 12, color: T.text, borderBottom: i < field.sug.length - 1 ? `1px solid ${T.border}` : "none", transition: "background 0.1s", display: "flex", justifyContent: "space-between" }}
                    onMouseEnter={e => e.currentTarget.style.background = T.bgSub}
                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                    <span>{s.name}</span>
                    <span style={{ fontSize: 10, color: T.textTer }}>{s.symbol}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {sym1 && sym2 && sym1.toUpperCase() === sym2.toUpperCase() && (
        <div style={{ padding: "10px 14px", background: T.amberBg, border: `1px solid ${T.amberBd}`, borderRadius: 8, marginBottom: 10, fontSize: 12, color: T.amber }}>⚠️ Please select two different assets to compare.</div>
      )}
      <button onClick={compare} disabled={loading || !sym1 || !sym2 || sym1.toUpperCase() === sym2.toUpperCase()}
        style={{ width: "100%", padding: 12, background: loading || !sym1 || !sym2 || sym1.toUpperCase() === sym2.toUpperCase() ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 500, marginBottom: 20, transition: "background 0.15s" }}>
        {loading ? "Comparing... (30-40s)" : "⚖️ Compare Now →"}
      </button>

      {error && (
        <div style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "12px 16px", color: T.red, marginBottom: 16, fontSize: 13 }}>❌ {error}</div>
      )}

      {loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {[0,1].map(i => <div key={i} style={{ height: 120, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 12 }} />)}
          </div>
          <div style={{ height: 200, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 12 }} />
          <div style={{ textAlign: "center", fontSize: 12, color: T.textSub }}>Fetching both stocks and running the AI comparison...</div>
        </div>
      )}

      {result && d1 && d2 && (
        <div className="fade-up">
          {/* Price headers side by side */}
          <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
            {[
              { data: d1, raw: sym1, isWinner: result.winner && d1.name && result.winner.toLowerCase().includes(d1.name.toLowerCase().split(" ")[0]) },
              { data: d2, raw: sym2, isWinner: result.winner && d2.name && result.winner.toLowerCase().includes(d2.name.toLowerCase().split(" ")[0]) },
            ].map(({ data: d, raw, isWinner }, idx) => {
              return (
                <div key={idx} style={{ background: T.bg, border: `2px solid ${isWinner ? T.green : T.border}`, borderRadius: 12, padding: "14px 16px", position: "relative", transition: "border-color 0.3s" }}>
                  {isWinner && (
                    <div style={{ position: "absolute", top: -10, left: "50%", transform: "translateX(-50%)", background: T.green, color: "#fff", fontSize: 10, fontWeight: 700, padding: "2px 12px", borderRadius: 20 }}>
                      ✓ WINNER
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: T.textTer, marginBottom: 4 }}>{raw}</div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: T.text, marginBottom: 6 }}>{d.name}</div>
                  <div style={{ fontSize: 22, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{d.currency} {fmt(d.current_price)}</div>
                  <div style={{ fontSize: 12, color: clrVal(d.price_change_1d, T), marginTop: 2 }}>{pct(d.price_change_1d)} today</div>
                </div>
              )
            })}
          </div>

          {/* Metrics comparison table */}
          <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "14px 16px", marginBottom: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 1fr", gap: 8, padding: "0 0 10px", marginBottom: 6, borderBottom: `2px solid ${T.border}` }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: T.accent, textAlign: "right" }}>{d1.name?.split(" ")[0]}</div>
              <div style={{ fontSize: 11, color: T.textTer, textAlign: "center" }}>Metric</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: T.accent }}>{d2.name?.split(" ")[0]}</div>
            </div>
            <MetricRow T={T} label="RSI" v1={d1.rsi?.toFixed(1)} v2={d2.rsi?.toFixed(1)} higherIsBetter={false} />
            <MetricRow T={T} label="1Y Return %" v1={d1.price_change_1y?.toFixed(2)} v2={d2.price_change_1y?.toFixed(2)} higherIsBetter={true} />
            <MetricRow T={T} label="1M Return %" v1={d1.price_change_1m?.toFixed(2)} v2={d2.price_change_1m?.toFixed(2)} higherIsBetter={true} />
            <MetricRow T={T} label="P/E Ratio" v1={fmt(d1.pe_ratio)} v2={fmt(d2.pe_ratio)} higherIsBetter={false} />
            <MetricRow T={T} label="MA50" v1={fmt(d1.ma50)} v2={fmt(d2.ma50)} higherIsBetter={true} />
            <MetricRow T={T} label="52W High" v1={fmt(d1["52w_high"])} v2={fmt(d2["52w_high"])} higherIsBetter={true} />
            <MetricRow T={T} label="MACD" v1={d1.macd_signal} v2={d2.macd_signal} higherIsBetter={true} />
            <MetricRow T={T} label="Trend" v1={d1.trend} v2={d2.trend} higherIsBetter={true} />
          </div>

          {/* AI Verdict */}
          <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "10px 16px", background: T.bgSub, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: T.textSub, textTransform: "uppercase", letterSpacing: "1px" }}>🤖 AI Comparison Verdict</span>
              {result.winner && <span style={{ fontSize: 11, fontWeight: 600, color: T.green, background: T.greenBg, border: `1px solid ${T.greenBd}`, padding: "3px 12px", borderRadius: 20 }}>Winner: {result.winner}</span>}
            </div>
            <div style={{ padding: "14px 16px" }}>
              <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.8, color: T.text, fontFamily: "inherit" }}>{result.verdict}</pre>
            </div>
            <div style={{ padding: "10px 16px", borderTop: `1px solid ${T.border}`, display: "flex", gap: 8 }}>
              <button onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(sym1), 100) }}
                style={{ flex: 1, padding: "9px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 12, color: T.text, background: T.bgSub, cursor: "pointer", transition: "background 0.15s" }}
                onMouseEnter={e => e.currentTarget.style.background = T.bgTer}
                onMouseLeave={e => e.currentTarget.style.background = T.bgSub}>
                Full Analysis: {sym1.replace(".NS","").replace("-USD","")} →
              </button>
              <button onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(sym2), 100) }}
                style={{ flex: 1, padding: "9px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 12, color: T.text, background: T.bgSub, cursor: "pointer", transition: "background 0.15s" }}
                onMouseEnter={e => e.currentTarget.style.background = T.bgTer}
                onMouseLeave={e => e.currentTarget.style.background = T.bgSub}>
                Full Analysis: {sym2.replace(".NS","").replace("-USD","")} →
              </button>
            </div>
          </div>
        </div>
      )}

      {!result && !loading && !error && (
        <div style={{ textAlign: "center", padding: "50px 20px", color: T.textTer }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>⚖️</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Select two assets above to compare</div>
          <div style={{ fontSize: 12 }}>Get technical, fundamental, and AI verdict together</div>
        </div>
      )}
    </div>
  )
}
