import { WatchlistSection } from "../components/WatchlistSection"
import { Btn, Card } from "../components/ui/primitives"
import { TAX_YEAR_LABEL } from "../lib/format"

// ─── HOME PAGE ────────────────────────────────────────────────────
export function HomePage({ setTab, setInput, chatInputRef, T, watchlist, setWatchlist, analyzeStock }) {
  const features = [
    { icon: "💬", title: "AI Financial Advisor", desc: "CA + Broker level personalized advice", tab: "chat" },
    { icon: "📊", title: "Stock Analysis",        desc: "AI-powered Buy / Hold / Sell reports",  tab: "stocks" },
    { icon: "🧾", title: "Tax Calculator",        desc: `Old vs New regime — ${TAX_YEAR_LABEL}`, tab: "tax" },
    { icon: "📈", title: "SIP Planner",           desc: "Goal planning & returns calculator",    tab: "sip" },
  ]
  const quickAsks = ["How to start a SIP?", "Best 80C investment options?", "What is an emergency fund?", "ELSS vs PPF — which is better?"]
  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "32px 20px 80px" }}>
      <div className="fade-up" style={{ textAlign: "center", marginBottom: 36 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.accent, textTransform: "uppercase", letterSpacing: "2px", marginBottom: 10 }}>
          AI-Powered · CA + Broker Intelligence
        </div>
        <h1 style={{ fontSize: 34, fontWeight: 600, color: T.text, lineHeight: 1.2, marginBottom: 10, letterSpacing: "-0.5px" }}>
          Your Personal CA, Broker<br />& Financial Advisor — in One.
        </h1>
        <p style={{ fontSize: 14, color: T.textSub, marginBottom: 22, lineHeight: 1.7, maxWidth: 480, margin: "0 auto 22px" }}>
          Stock entry/exit levels, tax planning, SIP calculations — ask anything in English or Hindi.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginBottom: 22 }}>
          {quickAsks.map((q, i) => (
            <button key={i} onClick={() => { setInput(q); setTab("chat"); setTimeout(() => chatInputRef.current?.focus(), 100) }}
              style={{ padding: "7px 16px", border: `1px solid ${T.border}`, borderRadius: 20, fontSize: 12, color: T.textSub, background: T.bg, transition: "all 0.15s" }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent; e.currentTarget.style.background = T.accentBg }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub; e.currentTarget.style.background = T.bg }}>
              {q}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <Btn onClick={() => setTab("chat")} T={T} style={{ padding: "11px 24px" }}>Ask FinMate AI →</Btn>
          <button onClick={() => setTab("stocks")}
            style={{ padding: "11px 24px", border: `1px solid ${T.borderEm}`, borderRadius: 8, fontSize: 13, color: T.text, background: T.bg, transition: "background 0.15s" }}
            onMouseEnter={e => e.currentTarget.style.background = T.bgSub}
            onMouseLeave={e => e.currentTarget.style.background = T.bg}>
            Analyze a Stock
          </button>
        </div>
      </div>

      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 20 }}>
        {features.map((f, i) => (
          <Card key={i} onClick={() => setTab(f.tab)} T={T} style={{ padding: "18px 20px", animationDelay: `${i * 0.06}s` }} className="fade-up">
            <div style={{ fontSize: 24, marginBottom: 10 }}>{f.icon}</div>
            <div style={{ fontSize: 14, fontWeight: 500, color: T.text, marginBottom: 4 }}>{f.title}</div>
            <div style={{ fontSize: 12, color: T.textSub, lineHeight: 1.6 }}>{f.desc}</div>
          </Card>
        ))}
      </div>

      <Card T={T} style={{ padding: 0, overflow: "hidden" }}>
        <div className="four-col" style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)" }}>
          {[["60+", "Symbols covered"], ["Groq", "AI engine"], [TAX_YEAR_LABEL.replace("Tax year ", ""), "Tax year"], ["Hi / En", "Languages"]].map(([v, l], i) => (
            <div key={i} style={{ padding: "16px 14px", textAlign: "center", borderRight: i < 3 ? `1px solid ${T.border}` : "none" }}>
              <div style={{ fontSize: 18, fontWeight: 600, color: T.accent, fontFamily: T.mono }}>{v}</div>
              <div style={{ fontSize: 11, color: T.textSub, marginTop: 3 }}>{l}</div>
            </div>
          ))}
        </div>
      </Card>

      <WatchlistSection watchlist={watchlist} setWatchlist={setWatchlist} analyzeStock={analyzeStock} setTab={setTab} T={T} />
    </div>
  )
}
