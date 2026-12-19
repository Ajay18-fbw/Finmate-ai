import { useState } from "react"
import axios from "axios"
import { API } from "../lib/api"

// ─── NEWS PAGE ────────────────────────────────────────────────────
export function NewsPage({ T }) {
  const [query, setQuery] = useState("")
  const [inputVal, setInputVal] = useState("")
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const trendingTopics = ["RELIANCE.NS", "TCS.NS", "NIFTY", "BTC-USD", "INFY.NS", "HDFCBANK.NS"]

  const fetchNews = async (sym) => {
    const s = sym || query; if (!s.trim()) return
    setQuery(s); setLoading(true); setArticles([]); setError("")
    try {
      const r = await axios.get(`${API}/news/${encodeURIComponent(s)}`)
      if (r.data.articles.length === 0) setError("No news found for this symbol. Try a different one.")
      setArticles(r.data.articles)
    } catch { setError("Couldn't load news right now. Please try again.") }
    finally { setLoading(false) }
  }

  const sentimentStyle = (s) => ({
    "Positive": { color: T.green, bg: T.greenBg, border: T.greenBd },
    "Negative": { color: T.red,   bg: T.redBg,   border: T.redBd },
    "Neutral" : { color: T.amber, bg: T.amberBg,  border: T.amberBd },
  }[s] || { color: T.textSub, bg: T.bgSub, border: T.border })

  return (
    <div className="fade-in" style={{ maxWidth: 780, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>📰 Market News</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Latest news for any stock or index — with AI summary and sentiment.</p>
      </div>

      {/* Search */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <input value={inputVal} onChange={e => setInputVal(e.target.value)}
          onKeyDown={e => e.key === "Enter" && fetchNews(inputVal)}
          placeholder="Stock symbol or name — e.g. RELIANCE.NS, TCS, BTC-USD..."
          style={{ flex: 1, padding: "11px 16px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 10, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
          onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${T.accent} 13%, transparent)` }}
          onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
        />
        <button onClick={() => fetchNews(inputVal)}
          style={{ padding: "11px 20px", background: loading ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 13, fontWeight: 500, transition: "background 0.15s" }}>
          {loading ? "..." : "Get News →"}
        </button>
      </div>

      {/* Trending chips */}
      <div style={{ display: "flex", gap: 6, marginBottom: 20, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: T.textTer, alignSelf: "center" }}>Trending:</span>
        {trendingTopics.map((t_, i) => (
          <button key={i} onClick={() => { setInputVal(t_); fetchNews(t_) }}
            style={{ padding: "4px 12px", border: `1px solid ${T.border}`, borderRadius: 16, fontSize: 11, color: T.textSub, background: T.bg, transition: "all 0.15s", cursor: "pointer" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
            {t_}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "12px 16px", color: T.red, marginBottom: 16, fontSize: 13 }}>❌ {error}</div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {[1,2,3,4].map(i => (
            <div key={i} style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "16px 18px" }}>
              <div style={{ height: 14, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 6, marginBottom: 10, width: "80%" }} />
              <div style={{ height: 11, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 6, width: "50%" }} />
            </div>
          ))}
          <div style={{ textAlign: "center", fontSize: 12, color: T.textSub, marginTop: 4 }}>AI summaries are being generated...</div>
        </div>
      )}

      {/* Articles */}
      {!loading && articles.length > 0 && (
        <div className="fade-up" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 12, color: T.textSub, marginBottom: 4 }}>
            {articles.length} articles found for <strong style={{ color: T.text }}>{query}</strong>
          </div>
          {articles.map((art, i) => {
            const sc = sentimentStyle(art.sentiment)
            return (
              <a key={i} href={art.link} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
                <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "14px 16px", transition: "border-color 0.15s, box-shadow 0.15s", cursor: "pointer" }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = T.borderEm; e.currentTarget.style.boxShadow = T.shadow }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 500, color: T.text, lineHeight: 1.5, flex: 1 }}>{art.title}</div>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: "3px 9px", borderRadius: 16, flexShrink: 0, color: sc.color, background: sc.bg, border: `1px solid ${sc.border}` }}>
                      {art.sentiment === "Positive" ? "📈" : art.sentiment === "Negative" ? "📉" : "➖"} {art.sentiment}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: T.accent, lineHeight: 1.5, marginBottom: 8, padding: "6px 10px", background: T.accentBg, borderRadius: 7, borderLeft: `3px solid ${T.accent}` }}>
                    🤖 {art.ai_summary}
                  </div>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <span style={{ fontSize: 10, color: T.textTer }}>{art.source}</span>
                    <span style={{ fontSize: 10, color: T.textTer }}>·</span>
                    <span style={{ fontSize: 10, color: T.textTer }}>{art.pub}</span>
                    <span style={{ fontSize: 10, color: T.accent, marginLeft: "auto" }}>Read full →</span>
                  </div>
                </div>
              </a>
            )
          })}
        </div>
      )}

      {!loading && !articles.length && !error && (
        <div style={{ textAlign: "center", padding: "60px 20px", color: T.textTer }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📰</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Search or choose a trending topic above</div>
          <div style={{ fontSize: 12 }}>Get AI summary + sentiment analysis for any asset</div>
        </div>
      )}
    </div>
  )
}
