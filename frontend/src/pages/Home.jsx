import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import axios from "axios"
import { WatchlistSection } from "../components/WatchlistSection"
import { Counter } from "../components/ui/Counter"
import { Coin3D } from "../components/hero/Coin3D"
import { Heatmap } from "../components/charts/Heatmap"
import { Ring } from "../components/charts/Ring"
import { useReveal } from "../hooks/useReveal"
import { useTilt } from "../hooks/useTilt"
import { useWatchlistPrices } from "../hooks/useWatchlistPrices"
import { API } from "../lib/api"
import { TAX_YEAR_LABEL, inr } from "../lib/format"
import { indianMarketStatus } from "../lib/market"
import styles from "./Home.module.css"

const FEATURES = [
  { icon: "🤖", c: "var(--a1)", title: "AI financial advisor", desc: "Ask anything in English or Hindi. Answers use your real salary, goals and risk profile.", to: "/chat" },
  { icon: "📈", c: "var(--up)", title: "AI stock reports", desc: "Entry, stop-loss and targets with a BUY / HOLD / SELL verdict for any stock or crypto.", to: "/stocks" },
  { icon: "🧾", c: "var(--a2)", title: "Tax optimiser", desc: `Old vs new regime for ${TAX_YEAR_LABEL.replace("Tax year ", "FY ")}, with exact rupee savings from 80C, 80D and HRA.`, to: "/tax" },
  { icon: "🎯", c: "var(--warn)", title: "SIP planner", desc: "See what a monthly SIP grows to, or how much you need each month to hit a goal.", to: "/sip" },
  { icon: "🔎", c: "var(--a3)", title: "Stock screener", desc: "Filter 40+ stocks, indices and crypto by RSI, MACD, trend, P/E and returns.", to: "/screener" },
  { icon: "⚖️", c: "var(--down)", title: "Compare stocks", desc: "Two assets side by side, with an AI verdict on which looks stronger.", to: "/compare" },
]
const QUICK_ASKS = ["How do I start a SIP?", "Best 80C investment options?", "How big should my emergency fund be?", "ELSS vs PPF: which is better?", "Mujhe kitna tax dena hoga?"]

function Reveal({ as: Tag = "section", className = "", children, ...rest }) {
  const [ref, visible] = useReveal()
  return <Tag ref={ref} className={`reveal ${visible ? "in " : ""}${className}`.trim()} {...rest}>{children}</Tag>
}

function FeatureCard({ f, onOpen }) {
  const ref = useTilt()
  return (
    <button ref={ref} type="button" className={`fm-card tilt ${styles.feat}`} style={{ "--c": f.c }} onClick={onOpen}>
      <span className="shine" aria-hidden="true" />
      <span className={styles.featIc} aria-hidden="true">{f.icon}</span>
      <span className={styles.featTitle}>{f.title}</span>
      <span className={styles.featDesc}>{f.desc}</span>
    </button>
  )
}

// Stat card: counter + a small real-data visual + glow by direction.
function Stat({ title, glow, children, visual, foot }) {
  return (
    <div className={`fm-card ${styles.stat} ${glow === "up" ? "glow-up" : glow === "down" ? "glow-down" : ""}`}>
      <h3 className={styles.statTitle}>{title}</h3>
      <div className={styles.statValue}>{children}</div>
      <div className={styles.statFoot}>{foot}</div>
      {visual && <div className={styles.statVisual} aria-hidden="true">{visual}</div>}
    </div>
  )
}

// ─── HOME ─────────────────────────────────────────────────────────
export function HomePage({ profile, messageCount = 0, watchlist, setWatchlist, setInput, chatInputRef }) {
  const navigate = useNavigate()
  const { prices, loading: pricesLoading } = useWatchlistPrices(watchlist)
  const market = indianMarketStatus()

  // Market heatmap from the screener's data (cached on the server for 10 minutes).
  const [heat, setHeat] = useState({ state: "loading", items: [] })
  useEffect(() => {
    let alive = true
    axios.get(`${API}/screener`)
      .then(r => {
        if (!alive) return
        const items = (r.data.results || [])
          .filter(x => x.symbol.endsWith(".NS") && Number.isFinite(x.change_1d))
          .sort((a, b) => Math.abs(b.change_1d) - Math.abs(a.change_1d))
          .slice(0, 15)   // the big tile + 14 fill the grid exactly at 6 and 3 columns
          .map(x => ({ symbol: x.symbol, name: x.name, change: x.change_1d }))
        setHeat({ state: items.length ? "ok" : "empty", items })
      })
      .catch(() => alive && setHeat({ state: "error", items: [] }))
    return () => { alive = false }
  }, [])

  const ask = (q) => { setInput(q); navigate("/chat"); setTimeout(() => chatInputRef.current?.focus(), 100) }

  // Real numbers for the stat cards
  const salary = profile?.salary || 0, expenses = profile?.expenses || 0
  const savings = salary - expenses
  const savingsPct = salary > 0 ? Math.round((savings / salary) * 100) : 0
  const goals = profile?.goals || []
  const topGoal = goals[0]
  const goalPct = goals.length ? Math.round(goals.reduce((s, g) => s + (g.progress_pct || 0), 0) / goals.length) : 0
  const priced = watchlist.map(w => prices[w.symbol]).filter(p => p && p.price != null)
  const avgChange = priced.length ? priced.reduce((s, p) => s + p.change, 0) / priced.length : 0
  const upCount = priced.filter(p => p.change >= 0).length

  const coinCards = [
    salary > 0 ? { label: "Monthly savings", value: inr(savings), tone: savings >= 0 ? "up" : "down" } : { label: "Markets", value: market.is_open ? "NSE open" : "NSE closed" },
    topGoal ? { label: topGoal.name, value: `${Math.round(topGoal.progress_pct || 0)}% saved` } : { label: "Tax rules", value: TAX_YEAR_LABEL.replace("Tax year ", "FY ") },
  ]

  return (
    <div className="page">
      {/* 1. Hero */}
      <section className={styles.hero}>
        <div className="fade-up">
          <div className={styles.pill}><span>NEW</span> AI tax planner for {TAX_YEAR_LABEL.replace("Tax year ", "FY ")}</div>
          <h1 className={styles.h1}>Your personal <span className="grad-text">CA, broker</span> and money coach.</h1>
          <p className={styles.heroText}>Live markets, AI stock reports, tax planning and goal tracking, in English or Hindi. Built for Indian investors.</p>
          <div className={styles.cta}>
            <button className={`fm-btn ${styles.big}`} onClick={() => navigate("/chat")}>Ask FinMate AI →</button>
            <button className={`btn-ghost ${styles.big}`} onClick={() => navigate("/stocks")}>Analyse a stock</button>
          </div>
          <div className={styles.trust}>
            <span title={market.note}><span className={market.is_open ? "live-dot" : "live-dot off"} aria-hidden="true" /> {market.is_open ? "NSE open" : "NSE closed"}</span>
            <span>🗣️ English, Hindi or Hinglish</span>
            <span>📊 Data via Yahoo Finance</span>
          </div>
        </div>
        <Coin3D cards={coinCards} />
      </section>

      {/* 2. Your numbers */}
      <Reveal className={styles.first}>
        <div className="label">Your money at a glance</div>
        <div className="g4">
          <Stat title="Monthly savings" glow={salary > 0 ? (savings >= 0 ? "up" : "down") : undefined}
            foot={salary > 0
              ? <span className={savings >= 0 ? styles.up : styles.down}>{savings >= 0 ? "▲" : "▼"} {Math.abs(savingsPct)}% of income</span>
              : <button className={styles.link} onClick={() => navigate("/profile")}>Add your income →</button>}
            visual={salary > 0 && <div className={styles.split}><i style={{ width: `${Math.max(0, Math.min(100, savingsPct))}%` }} /></div>}>
            {salary > 0 ? <Counter value={savings} format={(v) => (v < 0 ? "-" : "") + inr(Math.abs(v))} /> : <span className={styles.na}>—</span>}
          </Stat>

          <Stat title="Goal progress"
            foot={topGoal ? <span>{topGoal.name}{topGoal.target_year ? ` · ${topGoal.target_year}` : ""}{goals.length > 1 ? ` +${goals.length - 1} more` : ""}</span>
              : <button className={styles.link} onClick={() => navigate("/profile")}>Set your first goal →</button>}
            visual={goals.length > 0 && <Ring pct={goalPct} size={54} color="var(--a1)" label={`${goalPct}% of goals saved`} />}>
            {goals.length ? <Counter value={goalPct} format={(v) => `${Math.round(v)}%`} /> : <span className={styles.na}>—</span>}
          </Stat>

          <Stat title="Watchlist today" glow={priced.length ? (avgChange >= 0 ? "up" : "down") : undefined}
            foot={priced.length
              ? <span className={avgChange >= 0 ? styles.up : styles.down}>{avgChange >= 0 ? "▲" : "▼"} {upCount} of {priced.length} up</span>
              : watchlist.length ? <span>{pricesLoading ? "Loading prices…" : "Prices unavailable"}</span>
              : <button className={styles.link} onClick={() => navigate("/stocks")}>Add a stock →</button>}
            visual={priced.length > 0 && (
              <div className={styles.bars}>{priced.slice(0, 8).map((p, i) => (
                <i key={i} style={{ height: `${Math.min(100, 18 + Math.abs(p.change) * 22)}%`, background: p.change >= 0 ? "var(--up)" : "var(--down)" }} />
              ))}</div>
            )}>
            {priced.length
              ? <Counter value={avgChange} format={(v) => `${v >= 0 ? "+" : "-"}${Math.abs(v).toFixed(2)}%`} className={avgChange >= 0 ? styles.up : styles.down} />
              : <span className={styles.na}>—</span>}
          </Stat>

          <Stat title="Chats with FinMate" foot={<button className={styles.link} onClick={() => navigate("/chat")}>{messageCount > 0 ? "Continue the chat →" : "Ask your first question →"}</button>}
            visual={<span className={styles.chatIc}>💬</span>}>
            <Counter value={Math.max(0, messageCount)} />
          </Stat>
        </div>
      </Reveal>

      {/* 3. Market today */}
      <Reveal className="section">
        <div className="label">Market today</div>
        <div className={styles.secHead}>
          <h2 className="h2">Biggest moves on NSE</h2>
          <span className={styles.meta}>Colour shows today's move · tap a stock to analyse it</span>
        </div>
        <div className="fm-card">
          {heat.state === "loading" && (
            <div className={styles.heatSk} aria-label="Loading market heatmap">
              {Array.from({ length: 12 }, (_, i) => <span key={i} className={`sk ${i === 0 ? styles.skBig : ""}`} />)}
            </div>
          )}
          {heat.state === "ok" && <Heatmap items={heat.items} onPick={(s) => navigate(`/stocks/${encodeURIComponent(s)}`)} />}
          {(heat.state === "empty" || heat.state === "error") && (
            <p className={styles.heatMsg}>Market data isn't available right now. Try again in a few minutes.</p>
          )}
        </div>
      </Reveal>

      {/* 4. Features */}
      <Reveal className="section">
        <div className="label">Everything in one place</div>
        <h2 className="h2">Everything your money needs</h2>
        <p className="lead">Pick a tool, or just ask FinMate in plain words.</p>
        <div className="g3 stack-sm">
          {FEATURES.map(f => <FeatureCard key={f.to} f={f} onOpen={() => navigate(f.to)} />)}
        </div>
      </Reveal>

      {/* 5. Ask + watchlist */}
      <Reveal className={`section g2 ${styles.bottom}`}>
        <div className="fm-card">
          <div className="label">Ask FinMate</div>
          <h3 className={styles.askTitle}>Not sure where to start?</h3>
          <p className={styles.askText}>Tap a question to open it in the chat.</p>
          <div className={styles.chips}>
            {QUICK_ASKS.map(q => <button key={q} type="button" className="chip" onClick={() => ask(q)}>{q}</button>)}
          </div>
        </div>
        <WatchlistSection watchlist={watchlist} setWatchlist={setWatchlist} prices={prices} loading={pricesLoading} />
      </Reveal>
    </div>
  )
}
