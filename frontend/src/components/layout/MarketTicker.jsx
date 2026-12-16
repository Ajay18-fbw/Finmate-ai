import { useState, useEffect } from "react"
import axios from "axios"
import { API } from "../../lib/api"

// ─── Market Ticker ────────────────────────────────────────────────
export function MarketTicker({ T }) {
  const [stocks, setStocks] = useState([])
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    const go = async () => { try { const r = await axios.get(`${API}/ticker`); setStocks(r.data.data) } catch { /* best effort: ignore */ } }
    go(); const iv = setInterval(go, 60000); return () => clearInterval(iv)
  }, [])
  if (!stocks.length) return <div style={{ fontSize: 11, color: T.textSub }}>Loading market data...</div>
  const items = [...stocks, ...stocks]
  return (
    <div style={{ overflow: "hidden" }} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div style={{ display: "flex", gap: 28, animation: paused ? "none" : "ticker 32s linear infinite", whiteSpace: "nowrap" }}>
        {items.map((s, i) => (
          <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <span style={{ fontWeight: 500, color: T.text }}>{s.name}</span>
            {s.price ? <span style={{ fontSize: 11, fontFamily: T.mono, color: T.textSub }}>₹{s.price.toLocaleString("en-IN")}</span> : null}
            <span style={{ fontSize: 10, fontWeight: 600, padding: "1px 7px", borderRadius: 12, color: s.val >= 0 ? T.green : T.red, background: s.val >= 0 ? T.greenBg : T.redBg }}>
              {s.val >= 0 ? "▲" : "▼"} {Math.abs(s.val).toFixed(2)}%
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}
