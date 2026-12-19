import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"
import axios from "axios"
import { ArrowRight, Trophy } from "lucide-react"
import { EmptyState } from "../components/ui/EmptyState"
import { SymbolCombobox } from "../components/ui/SymbolCombobox"
import { FormattedText } from "../features/chat/FormattedText"
import { API } from "../lib/api"
import { currencySymbol, fmt, isNum, pct } from "../lib/format"
import styles from "./Compare.module.css"

// ─── COMPARE PAGE ─────────────────────────────────────────────────
const PRESETS = [["TCS.NS", "INFY.NS"], ["RELIANCE.NS", "HDFCBANK.NS"], ["BTC-USD", "ETH-USD"], ["AAPL", "MSFT"]]
const short = (s) => s.replace(".NS", "").replace("-USD", "")

// One row of the comparison: the better side (if the metric has one) gets a ✓ and a tint.
function MetricRow({ label, v1, v2, show = (v) => v ?? "—", better, cls }) {
  const n1 = parseFloat(v1), n2 = parseFloat(v2)
  const valid = better && isNum(n1) && isNum(n2) && n1 !== n2
  const w1 = valid && (better === "higher" ? n1 > n2 : n1 < n2)
  const w2 = valid && !w1
  return (
    <tr>
      <td className={`num ${w1 ? styles.win : ""} ${cls?.(v1) || ""}`}>{show(v1)}{w1 && <span className={styles.tick}> ✓<span className="sr-only"> better</span></span>}</td>
      <th scope="row">{label}</th>
      <td className={`num ${w2 ? styles.win : ""} ${cls?.(v2) || ""}`}>{w2 && <span className={styles.tick}>✓<span className="sr-only"> better</span> </span>}{show(v2)}</td>
    </tr>
  )
}
const upDown = (v) => (isNum(v) ? (Number(v) >= 0 ? "up" : "down") : "")

// Autocomplete for one side. Values filled by a click (a chip or a suggestion) aren't searched again.
function useSuggestions(value, picked) {
  const [list, setList] = useState([])
  useEffect(() => {
    if (value === picked.current) return
    const tooShort = value.length < 2
    const t = setTimeout(async () => {
      if (tooShort) { setList([]); return }
      try { const r = await axios.get(`${API}/search/${encodeURIComponent(value)}`); setList(r.data.results.slice(0, 5)) } catch { /* best effort */ }
    }, tooShort ? 0 : 300)
    return () => clearTimeout(t)
  }, [value, picked])
  return [list, setList]
}

export function ComparePage() {
  const navigate = useNavigate()
  const [sym1, setSym1] = useState("")
  const [sym2, setSym2] = useState("")
  const picked1 = useRef(""), picked2 = useRef("")
  const [sug1, setSug1] = useSuggestions(sym1, picked1)
  const [sug2, setSug2] = useSuggestions(sym2, picked2)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const same = sym1 && sym2 && sym1.trim().toUpperCase() === sym2.trim().toUpperCase()

  const compare = async (e) => {
    e?.preventDefault()
    if (!sym1.trim() || !sym2.trim() || same) return
    setSug1([]); setSug2([])
    setLoading(true); setResult(null); setError("")
    try {
      const r = await axios.get(`${API}/compare`, { params: { sym1, sym2 } })
      setResult(r.data)
    } catch { setError("Comparison failed. Please check the symbols and try again.") }
    finally { setLoading(false) }
  }
  const pick = (n, s) => {
    if (n === 1) { picked1.current = s; setSym1(s); setSug1([]) } else { picked2.current = s; setSym2(s); setSug2([]) }
  }

  const d1 = result?.sym1?.data, d2 = result?.sym2?.data
  const isWinner = (d) => !!(result?.winner && d?.name && result.winner.toLowerCase().includes(d.name.toLowerCase().split(" ")[0]))
  const open = (s) => navigate(`/stocks/${encodeURIComponent(s)}`)

  return (
    <div className={`page fade-in ${styles.page}`}>
      <div className="label">Markets</div>
      <h1 className="h2">Compare two assets</h1>
      <p className="lead">Technicals, fundamentals and an AI verdict on which looks stronger, side by side.</p>

      <div className={styles.chips} role="group" aria-label="Quick compare">
        <span className={styles.chipsLabel}>Quick compare</span>
        {PRESETS.map(([a, b]) => (
          <button key={a + b} type="button" className="chip" onClick={() => { pick(1, a); pick(2, b) }}>{short(a)} vs {short(b)}</button>
        ))}
      </div>

      <form className={`fm-card ${styles.form}`} onSubmit={compare}>
        <div className={styles.inputs}>
          <SymbolCombobox id="cmp-1" label="First asset" value={sym1} onChange={setSym1} suggestions={sug1} onPick={s => pick(1, s.symbol)} placeholder="First asset, e.g. TCS.NS" />
          <span className={styles.vs} aria-hidden="true">VS</span>
          <SymbolCombobox id="cmp-2" label="Second asset" value={sym2} onChange={setSym2} suggestions={sug2} onPick={s => pick(2, s.symbol)} placeholder="Second asset, e.g. INFY.NS" />
        </div>
        {same && <div className="fm-alert warn">Pick two different assets to compare.</div>}
        <button type="submit" className={`fm-btn ${styles.go}`} disabled={loading || !sym1.trim() || !sym2.trim() || same}>
          {loading ? "Comparing… (30–40 s)" : "Compare now"}
        </button>
      </form>

      <div aria-live="polite">
        {error && <div className="fm-alert" role="alert">{error}</div>}
        {loading && <p className={styles.status}>Fetching both assets and running the AI comparison…</p>}
      </div>

      {loading && (
        <div className={styles.skel} aria-hidden="true">
          <div className="g2"><div className="sk" style={{ height: 130 }} /><div className="sk" style={{ height: 130 }} /></div>
          <div className="sk" style={{ height: 300 }} />
          <div className="sk" style={{ height: 180 }} />
        </div>
      )}

      {result && d1 && d2 && !loading && (
        <div className={`fade-up ${styles.result}`}>
          <div className="g2">
            {[[d1, sym1], [d2, sym2]].map(([d, raw]) => {
              const win = isWinner(d)
              return (
                <section key={raw} className={`fm-card ${styles.side} ${win ? `${styles.winner} glow-up` : ""}`} aria-label={`${d.name}${win ? ", AI pick" : ""}`}>
                  {win && <span className={styles.badge}><Trophy size={13} aria-hidden="true" /> AI pick</span>}
                  <span className={`num ${styles.sym}`}>{raw}</span>
                  <h2 className={styles.name}>{d.name}</h2>
                  <div className={`num ${styles.price}`}>{currencySymbol(d.currency)}{fmt(d.current_price)}</div>
                  <div className={`num ${styles.chg} ${upDown(d.price_change_1d)}`}>{pct(d.price_change_1d)} today</div>
                </section>
              )
            })}
          </div>

          <section className={`fm-card ${styles.tableCard}`} aria-labelledby="cmp-table">
            <h2 id="cmp-table" className="sr-only">Metrics side by side</h2>
            <table className={styles.table}>
              <thead><tr><th scope="col">{d1.name?.split(" ")[0]}</th><th scope="col">Metric</th><th scope="col">{d2.name?.split(" ")[0]}</th></tr></thead>
              <tbody>
                <MetricRow label="RSI" v1={d1.rsi} v2={d2.rsi} show={v => isNum(v) ? Number(v).toFixed(1) : "—"} better="lower" />
                <MetricRow label="1-year return" v1={d1.price_change_1y} v2={d2.price_change_1y} show={pct} better="higher" cls={upDown} />
                <MetricRow label="1-month return" v1={d1.price_change_1m} v2={d2.price_change_1m} show={pct} better="higher" cls={upDown} />
                <MetricRow label="P/E ratio" v1={d1.pe_ratio} v2={d2.pe_ratio} show={fmt} better="lower" />
                <MetricRow label="MA 50" v1={d1.ma50} v2={d2.ma50} show={fmt} />
                <MetricRow label="52-week high" v1={d1["52w_high"]} v2={d2["52w_high"]} show={fmt} />
                <MetricRow label="MACD" v1={d1.macd_signal} v2={d2.macd_signal} />
                <MetricRow label="Trend" v1={d1.trend} v2={d2.trend} />
              </tbody>
            </table>
          </section>

          <section className={`fm-card ${styles.verdict}`} aria-labelledby="cmp-verdict">
            <div className={styles.vHead}>
              <h2 id="cmp-verdict">AI comparison verdict</h2>
              {result.winner && <span className="pill up"><Trophy size={13} aria-hidden="true" /> {result.winner}</span>}
            </div>
            <div className="md"><FormattedText text={result.verdict} /></div>
            <div className={styles.more}>
              <button type="button" className="btn-ghost" onClick={() => open(sym1)}>Full analysis: {short(sym1)} <ArrowRight size={14} aria-hidden="true" /></button>
              <button type="button" className="btn-ghost" onClick={() => open(sym2)}>Full analysis: {short(sym2)} <ArrowRight size={14} aria-hidden="true" /></button>
            </div>
          </section>
        </div>
      )}

      {!result && !loading && !error && (
        <EmptyState icon="⚖️" title="Pick two assets to compare">Choose a quick pair above or search any two stocks, coins or indices.</EmptyState>
      )}
    </div>
  )
}
