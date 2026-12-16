import { useState, useEffect } from "react"
import axios from "axios"
import { API } from "../lib/api"

// ─── WATCHLIST SECTION (used in HomePage) ────────────────────────
export function WatchlistSection({ watchlist, setWatchlist, analyzeStock, setTab, T }) {
  const [prices, setPrices] = useState({})
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!watchlist.length) return
    const fetchPrices = async () => {
      setLoading(true)
      try {
        const r = await axios.post(`${API}/watchlist/prices`, { symbols: watchlist.map(w => w.symbol) })
        const map = {}
        r.data.data.forEach(d => { map[d.symbol] = d })
        setPrices(map)
      } catch { /* best effort: ignore */ } finally { setLoading(false) }
    }
    fetchPrices()
    const iv = setInterval(fetchPrices, 60000)
    return () => clearInterval(iv)
  }, [watchlist])

  const remove = (sym) => setWatchlist(prev => prev.filter(w => w.symbol !== sym))

  if (!watchlist.length) return null

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: T.text }}>⭐ Watchlist</div>
        <span style={{ fontSize: 11, color: T.textTer }}>{watchlist.length} stocks · auto-refresh every 60s</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {watchlist.map((w, i) => {
          const p = prices[w.symbol]
          const isUp = p && p.change >= 0
          return (
            <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: T.bg, border: `1px solid ${T.border}`, borderRadius: 10, transition: "border-color 0.15s" }}
              onMouseEnter={e => e.currentTarget.style.borderColor = T.borderEm}
              onMouseLeave={e => e.currentTarget.style.borderColor = T.border}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}
                onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(w.symbol), 100) }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: T.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: T.accent }}>
                  {w.name?.charAt(0) || w.symbol?.charAt(0)}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: T.text }}>{w.name || w.symbol}</div>
                  <div style={{ fontSize: 11, color: T.textTer }}>{w.symbol}</div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {p ? (
                  <>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{p.currency === "USD" ? "$" : "₹"}{p.price?.toLocaleString("en-IN") || "—"}</div>
                      <div style={{ fontSize: 11, fontWeight: 500, color: isUp ? T.green : T.red }}>{isUp ? "▲" : "▼"} {Math.abs(p.change).toFixed(2)}%</div>
                    </div>
                  </>
                ) : loading ? (
                  <div style={{ fontSize: 11, color: T.textTer }}>Loading...</div>
                ) : null}
                <button onClick={() => remove(w.symbol)} style={{ fontSize: 16, color: T.textTer, padding: 2, lineHeight: 1, transition: "color 0.15s" }}
                  onMouseEnter={e => e.currentTarget.style.color = T.red}
                  onMouseLeave={e => e.currentTarget.style.color = T.textTer}>✕</button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
