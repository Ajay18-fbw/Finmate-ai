import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { WatchlistSection } from "../components/WatchlistSection"
import { Counter } from "../components/ui/Counter"
import { Coin3D } from "../components/hero/Coin3D"
import { Ring } from "../components/charts/Ring"
import { useReveal } from "../hooks/useReveal"
import { useTilt } from "../hooks/useTilt"
import { useWatchlistPrices } from "../hooks/useWatchlistPrices"
import { TAX_YEAR_LABEL, inr } from "../lib/format"
import { indianMarketStatus } from "../lib/market"
import { MarketSummary } from "../features/market/MarketSummary"
import { useProgress, useTracks } from "../features/learn/useLearn"
import { EventDialog } from "../features/calendar/EventDialog"
import { useCalendar, watchKeyOf } from "../features/calendar/useCalendar"
import { TYPES, addDays, dayHeading, iso, nextBySymbol, parseIso, todayIso } from "../features/calendar/calendarUtils"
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
// "Continue where you left off" for the Learn section (hidden if progress can't load).
function LearnCard() {
  const progress = useProgress(true)
  const tracks = useTracks()
  if (progress.status === "loading") return <div className={`sk ${styles.learnSk}`} />
  if (progress.status !== "ready") return null
  const total = tracks.tracks.reduce((n, t) => n + t.lessons.length, 0)
  const done = Object.keys(progress.items).length
  const next = progress.next
  const pct = total ? Math.round((100 * done) / total) : 0
  return (
    <div className={`fm-card ${styles.learn}`}>
      {done > 0
        ? <Ring pct={pct} size={52} color="var(--a3)" label={`${done} of ${total || "all"} lessons done`}><span className={styles.learnPct}>{pct}%</span></Ring>
        : <span className={styles.learnIc} aria-hidden="true">📚</span>}
      <div className={styles.learnText}>
        <div className={styles.statTitle}>{!next ? "Learn" : done ? "Continue where you left off" : "New: learn the basics"}</div>
        {next
          ? <p><b>{next.title}</b> <span className={styles.learnMeta}>· {next.track.title} · {next.minutes} min</span></p>
          : <p><b>All lessons done. 🎉</b> <span className={styles.learnMeta}>Retake a quiz any time.</span></p>}
      </div>
      <Link to={next ? `/learn/${next.id}` : "/learn"} className={`fm-btn ${styles.learnBtn}`}>
        {!next ? "See lessons" : done ? "Continue" : "Start learning"} →
      </Link>
    </div>
  )
}

// "Upcoming this week" from the calendar: watchlist events first, at most five.
function UpcomingCard({ cal, today, onOpen }) {
  if (!cal.data) return cal.status === "loading" ? <div className={`sk ${styles.upSk}`} /> : null
  const weekEnd = iso(addDays(parseIso(today), 6))
  const week = cal.data.events.filter(e => e.date >= today && e.date <= weekEnd)
  const picked = [...week.filter(e => e.watchlist), ...week.filter(e => !e.watchlist)].slice(0, 5)
    .sort((a, b) => week.indexOf(a) - week.indexOf(b))
  return (
    <div className={`fm-card ${styles.upcoming}`}>
      <div className={styles.upHead}>
        <h3 className={styles.upTitle}>Upcoming this week</h3>
        <Link to="/calendar" className={styles.link}>See calendar →</Link>
      </div>
      {picked.length ? (
        <ul className={styles.upList}>
          {picked.map(e => (
            <li key={e.id}>
              <button type="button" className={styles.upRow} style={{ "--c": TYPES[e.type].color }} onClick={() => onOpen(e)}>
                <span className={styles.upDate}>{e.date === today ? "Today" : dayHeading(e.date)}</span>
                <span className={styles.upType}>{TYPES[e.type].label}</span>
                <span className={styles.upText}>
                  <b>{e.watchlist && <span aria-label="On your watchlist">★ </span>}{e.name}</b>
                  <span>{e.title}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.upEmpty}>
          {cal.data.sources.stocks.status === "loading" ? "Loading this week's dates…" : "No results, dividends or IPO dates this week for your watchlist or the Nifty 50."}
        </p>
      )}
      {week.length > picked.length && <p className={styles.upMore}>+{week.length - picked.length} more this week</p>}
    </div>
  )
}

export function HomePage({ profile, chats = [], watchlist, setWatchlist, setInput, chatInputRef }) {
  const navigate = useNavigate()
  const { prices, loading: pricesLoading } = useWatchlistPrices(watchlist)
  const today = todayIso()
  const upcoming = useCalendar(today, iso(addDays(parseIso(today), 60)), watchKeyOf(watchlist))
  const [openEvent, setOpenEvent] = useState(null)
  const market = indianMarketStatus()

  const newChat = () => navigate("/chat", { state: { newChat: true } })
  const ask = (q) => { setInput(q); newChat(); setTimeout(() => chatInputRef.current?.focus(), 100) }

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
            <button className={`fm-btn ${styles.big}`} onClick={newChat}>Ask FinMate AI →</button>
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

          <Stat title="Chats with FinMate" foot={chats.length
              ? <button className={styles.link} onClick={() => navigate(`/chat/${chats[0].id}`)}>Continue your last chat →</button>
              : <button className={styles.link} onClick={newChat}>Ask your first question →</button>}
            visual={<span className={styles.chatIc}>💬</span>}>
            <Counter value={chats.length} />
          </Stat>
        </div>
        <LearnCard />
      </Reveal>

      {/* 3. Market today */}
      <Reveal className="section">
        <div className="label">Market today</div>
        <MarketSummary onOpen={(s) => navigate(`/stocks/${encodeURIComponent(s)}`)} />
        <UpcomingCard cal={upcoming} today={today} onOpen={setOpenEvent} />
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
        <WatchlistSection watchlist={watchlist} setWatchlist={setWatchlist} prices={prices} loading={pricesLoading}
          nextEvents={upcoming.data ? nextBySymbol(upcoming.data.events, today) : {}} />
      </Reveal>
      <EventDialog event={openEvent} onClose={() => setOpenEvent(null)}
        onAnalyse={(s) => { setOpenEvent(null); navigate(`/stocks/${encodeURIComponent(s)}`) }} />
    </div>
  )
}
