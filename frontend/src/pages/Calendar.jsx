import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { CalendarDays, ChevronLeft, ChevronRight, List, RefreshCw, Star } from "lucide-react"
import { EmptyState } from "../components/ui/EmptyState"
import { EventDialog } from "../features/calendar/EventDialog"
import { useCalendar, watchKeyOf } from "../features/calendar/useCalendar"
import {
  EDU_NOTE, TYPES, TYPE_ORDER, addDays, dayHeading, eventText, iso, longDate, monthDays, monthTitle, parseIso, shortDate, todayIso,
} from "../features/calendar/calendarUtils"
import styles from "./Calendar.module.css"

const cx = (...c) => c.filter(Boolean).join(" ")
const MAX_PILLS = 3
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const VIEW_KEY = "fm-calendar-view"
const REACH = 11            // months either side of today (the server allows a year)

function firstView() {
  try { const v = localStorage.getItem(VIEW_KEY); if (v === "month" || v === "list") return v } catch { /* private mode */ }
  return window.matchMedia?.("(max-width: 640px)").matches ? "list" : "month"
}

// ─── /calendar ────────────────────────────────────────────────────
export function CalendarPage({ watchlist }) {
  const navigate = useNavigate()
  const today = todayIso()
  const now = parseIso(today)
  const [view, setViewState] = useState(firstView)
  const [month, setMonth] = useState({ y: now.getFullYear(), m: now.getMonth() })
  const [types, setTypes] = useState(() => new Set(TYPE_ORDER))
  const [watchOnly, setWatchOnly] = useState(false)
  const [selected, setSelected] = useState(today)
  const [openEvent, setOpenEvent] = useState(null)
  const [showEarlier, setShowEarlier] = useState(false)
  const gridRef = useRef(null)
  const focusDay = useRef(false)

  useEffect(() => { window.scrollTo(0, 0) }, [])
  // Arrow keys move the selected day; focus follows it once the new day is drawn.
  useEffect(() => {
    if (!focusDay.current) return
    focusDay.current = false
    gridRef.current?.querySelector(`[data-day="${selected}"]`)?.focus()
  }, [selected, month])

  const days = useMemo(() => monthDays(month.y, month.m), [month])
  const monthKey = `${month.y}-${String(month.m + 1).padStart(2, "0")}`
  const inMonth = (d) => d.startsWith(monthKey)
  const cal = useCalendar(days[0], days[days.length - 1], watchKeyOf(watchlist))
  const data = cal.data
  const stocks = data?.sources.stocks, ipos = data?.sources.ipos

  const visible = useMemo(() => (data?.events || []).filter(e => !watchOnly || e.watchlist), [data, watchOnly])
  const shown = useMemo(() => visible.filter(e => types.has(e.type)), [visible, types])
  const byDay = useMemo(() => {
    const m = new Map()
    for (const e of shown) m.set(e.date, [...(m.get(e.date) || []), e])
    return m
  }, [shown])
  const counts = useMemo(() => {
    const c = Object.fromEntries(TYPE_ORDER.map(t => [t, 0]))
    for (const e of visible) if (e.date.startsWith(monthKey)) c[e.type]++
    return c
  }, [visible, monthKey])
  const monthEvents = shown.filter(e => inMonth(e.date))

  const offset = (month.y - now.getFullYear()) * 12 + month.m - now.getMonth()
  const setView = (v) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* private mode */ } }
  const showMonth = (d, day) => {
    setMonth({ y: d.getFullYear(), m: d.getMonth() })
    setSelected(day ?? (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() ? today : iso(d)))
    setShowEarlier(false)
  }
  const goMonth = (delta) => showMonth(new Date(month.y, month.m + delta, 1))
  const toggleType = (t) => setTypes(s => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })
  const analyse = (symbol) => { setOpenEvent(null); navigate(`/stocks/${encodeURIComponent(symbol)}`) }

  // Roving focus in the month grid: one tab stop, arrow keys move between days.
  const focusable = days.includes(selected) ? selected : days.find(inMonth)
  const onGridKey = (ev) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key]
    const sel = parseIso(focusable)
    let next = null
    if (step) next = addDays(sel, step)
    else if (ev.key === "Home") next = addDays(sel, -((sel.getDay() + 6) % 7))
    else if (ev.key === "End") next = addDays(sel, 6 - ((sel.getDay() + 6) % 7))
    else if (ev.key === "PageUp" || ev.key === "PageDown") next = new Date(sel.getFullYear(), sel.getMonth() + (ev.key === "PageUp" ? -1 : 1), Math.min(sel.getDate(), 28))
    if (!next) return
    ev.preventDefault()
    const nextOffset = (next.getFullYear() - now.getFullYear()) * 12 + next.getMonth() - now.getMonth()
    if (Math.abs(nextOffset) > REACH) return
    focusDay.current = true
    if (days.includes(iso(next)) && ev.key !== "PageUp" && ev.key !== "PageDown") setSelected(iso(next))
    else showMonth(next, iso(next))
  }

  const emptyTitle = `Nothing ${watchOnly ? "for your watchlist " : ""}in ${monthTitle(month.y, month.m)}`
  const emptyHint = watchOnly ? "Try another month, or turn off Watchlist only."
    : ipos && ipos.status !== "ok" && types.size === 1 && types.has("ipo") ? "IPO dates aren't available right now. Try again later."
    : "Try another month, or turn on more event types."
  const ipoNote = !ipos ? "" : ipos.status === "ok"
    ? `IPO details are added by hand${ipos.updated ? ` (last updated ${shortDate(ipos.updated)})` : ""}; check the offer document before applying.`
    : "IPO dates aren't available right now."

  return (
    <div className="page">
      <div className="label">Calendar</div>
      <h1 className="h2">Results, dividends and IPOs</h1>
      <p className="lead">Key dates for your watchlist and the Nifty 50, plus upcoming IPOs. Tap any event for the details.</p>

      <div className={styles.toolbar}>
        <div className={styles.monthNav}>
          <button type="button" className="icon-btn" onClick={() => goMonth(-1)} disabled={offset <= -REACH} aria-label="Previous month"><ChevronLeft size={18} /></button>
          <h2 className={styles.monthTitle} aria-live="polite">{monthTitle(month.y, month.m)}</h2>
          <button type="button" className="icon-btn" onClick={() => goMonth(1)} disabled={offset >= REACH} aria-label="Next month"><ChevronRight size={18} /></button>
          {offset !== 0 && <button type="button" className={cx("btn-ghost", styles.todayBtn)} onClick={() => showMonth(now)}>Today</button>}
        </div>
        <div className={cx("seg", styles.views)} role="group" aria-label="Show as">
          <button type="button" aria-pressed={view === "month"} onClick={() => setView("month")}><CalendarDays size={14} aria-hidden="true" /> Month</button>
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}><List size={14} aria-hidden="true" /> List</button>
        </div>
      </div>

      <div className={styles.filters} role="group" aria-label="Event types">
        {TYPE_ORDER.map(t => (
          <button key={t} type="button" className={styles.filter} style={{ "--c": TYPES[t].color }} aria-pressed={types.has(t)} onClick={() => toggleType(t)}
            aria-label={data ? `${TYPES[t].label}, ${counts[t]} this month` : undefined}>
            <span className={styles.dot} aria-hidden="true" />{TYPES[t].label}
            {data && <span className={styles.count}>{counts[t]}</span>}
          </button>
        ))}
        <button type="button" className={cx(styles.filter, styles.watchFilter)} aria-pressed={watchOnly} onClick={() => setWatchOnly(v => !v)}>
          <Star size={14} aria-hidden="true" /> Watchlist only
        </button>
      </div>

      {cal.status === "loading" && !data && view === "month" && (
        <p className={styles.status} role="status"><RefreshCw size={14} className={styles.spin} aria-hidden="true" /> Loading events…</p>
      )}
      {stocks?.status === "loading" && (
        <p className={styles.status} role="status"><RefreshCw size={14} className={styles.spin} aria-hidden="true" /> Still loading dates for {stocks.pending} {stocks.pending === 1 ? "stock" : "stocks"} from Yahoo Finance…</p>
      )}
      {stocks?.status === "unavailable" && (
        <div className={cx("fm-alert", styles.alert)} role="status">
          <span>Results and dividend dates couldn't load from Yahoo Finance just now. IPO dates still show.</span>
          <button type="button" className="btn-ghost" onClick={cal.retry}>Try again</button>
        </div>
      )}

      {stocks?.status === "ok" && stocks.results_missing > 0 && (
        <p className={styles.missing} role="status">
          Results dates for {stocks.results_missing} of {stocks.loaded} stocks couldn't load from Yahoo Finance. Please check back in about 15 minutes.
        </p>
      )}

      {cal.status === "error" && !data ? (
        <div className="fm-card">
          <EmptyState icon="📅" title="Couldn't load the calendar" action={<button type="button" className="fm-btn" onClick={cal.retry}>Try again</button>}>
            Check your connection, then try again.
          </EmptyState>
        </div>
      ) : !data && view === "list" ? (
        <div className={cx("sk", styles.skeleton)} aria-label="Loading the calendar" />
      ) : watchOnly && data && !data.watchlist.length ? (
        <div className="fm-card">
          <EmptyState icon="⭐" title="No watchlist stocks with dates"
            action={<button type="button" className="fm-btn" onClick={() => navigate("/stocks")}>Find a stock</button>}>
            Add shares to your watchlist from Markets to see their results and dividends here. Crypto, indices and currencies have none.
          </EmptyState>
        </div>
      ) : view === "month" ? (
        <>
          <div className={cx("fm-card", styles.monthCard)}>
            <div className={styles.weekdays} aria-hidden="true">{WEEKDAYS.map(w => <span key={w}>{w}</span>)}</div>
            <ol ref={gridRef} className={styles.grid} aria-label={`${monthTitle(month.y, month.m)}. Use the arrow keys to move between days.`}>
              {days.map(d => {
                const evs = byDay.get(d) || []
                const n = evs.length
                return (
                  <li key={d} className={cx(styles.cell, !inMonth(d) && styles.outside, d === today && styles.today, d === selected && styles.selected)}>
                    <button type="button" data-day={d} className={styles.dayBtn} tabIndex={d === focusable ? 0 : -1}
                      aria-pressed={d === selected} aria-current={d === today ? "date" : undefined}
                      aria-label={`${longDate(d)}${d === today ? ", today" : ""}: ${n ? `${n} ${n === 1 ? "event" : "events"}` : "no events"}`}
                      onClick={() => setSelected(d)} onKeyDown={onGridKey}>
                      <span className={styles.num}>{parseIso(d).getDate()}</span>
                      {n > 0 && (
                        <span className={styles.dots} aria-hidden="true">
                          {[...new Set(evs.map(e => e.type))].map(t => <i key={t} style={{ "--c": TYPES[t].color }} />)}
                        </span>
                      )}
                    </button>
                    {n > 0 && (
                      <div className={styles.pills}>
                        {evs.slice(0, MAX_PILLS).map(e => (
                          <button key={e.id} type="button" tabIndex={-1} className={styles.pill} style={{ "--c": TYPES[e.type].color }}
                            onClick={() => { setSelected(d); setOpenEvent(e) }}>
                            {e.watchlist && <span aria-hidden="true">★ </span>}{eventText(e)}
                          </button>
                        ))}
                        {n > MAX_PILLS && <button type="button" tabIndex={-1} className={styles.more} onClick={() => setSelected(d)}>+{n - MAX_PILLS} more</button>}
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
          </div>
          <section className={styles.dayPanel} aria-labelledby="cal-day">
            <h3 id="cal-day" className={styles.dayTitle}>{longDate(selected)}{selected === today ? " · Today" : ""}</h3>
            {(byDay.get(selected) || []).length
              ? <ul className={styles.rows}>{byDay.get(selected).map(e => <EventRow key={e.id} e={e} onOpen={setOpenEvent} />)}</ul>
              : <p className={styles.none}>{!data ? "Loading…" : monthEvents.length ? "Nothing on this day." : `${emptyTitle}. ${emptyHint}`}</p>}
          </section>
        </>
      ) : (
        <ListView events={monthEvents} today={today} showEarlier={showEarlier || offset !== 0} onShowEarlier={() => setShowEarlier(true)}
          onOpen={setOpenEvent} emptyTitle={emptyTitle} emptyHint={emptyHint} />
      )}

      <p className={styles.note}>
        Results dates, dividends and splits are for your watchlist and the Nifty 50, from Yahoo Finance, and can change. Dividends are shown on
        their ex-date. Yahoo lists bonus issues as splits, and splits appear only once they happen. {ipoNote} {EDU_NOTE}
      </p>

      <EventDialog event={openEvent} onClose={() => setOpenEvent(null)} onAnalyse={analyse} />
    </div>
  )
}

function ListView({ events, today, showEarlier, onShowEarlier, onOpen, emptyTitle, emptyHint }) {
  const listRef = useRef(null)
  // The button goes away once pressed: move focus to the first event instead of losing it.
  const expand = () => { onShowEarlier(); requestAnimationFrame(() => listRef.current?.querySelector("button")?.focus()) }
  const earlier = showEarlier ? 0 : events.filter(e => e.date < today).length
  const list = earlier ? events.filter(e => e.date >= today) : events
  const groups = []
  for (const e of list) {
    const last = groups[groups.length - 1]
    if (last && last.day === e.date) last.events.push(e)
    else groups.push({ day: e.date, events: [e] })
  }
  if (!events.length) {
    return (
      <div className="fm-card">
        <EmptyState icon="📅" title={emptyTitle}>{emptyHint}</EmptyState>
      </div>
    )
  }
  return (
    <div className={styles.listWrap}>
      {earlier > 0 && (
        <button type="button" className={cx("btn-ghost", styles.earlier)} onClick={expand}>
          Show {earlier} earlier {earlier === 1 ? "event" : "events"} this month
        </button>
      )}
      {groups.length ? (
        <ol ref={listRef} className={styles.days}>
          {groups.map(g => (
            <li key={g.day} className={cx("fm-card", styles.dayGroup)}>
              <h3 className={styles.groupTitle}>{dayHeading(g.day)}{g.day === today && <span className={styles.todayTag}>Today</span>}</h3>
              <ul className={styles.rows}>{g.events.map(e => <EventRow key={e.id} e={e} onOpen={onOpen} />)}</ul>
            </li>
          ))}
        </ol>
      ) : (
        <p className={styles.none}>Nothing else this month.</p>
      )}
    </div>
  )
}

function EventRow({ e, onOpen }) {
  return (
    <li>
      <button type="button" className={styles.row} style={{ "--c": TYPES[e.type].color }} onClick={() => onOpen(e)}>
        <span className={styles.badge}>{TYPES[e.type].label}</span>
        <span className={styles.rowText}>
          <b>{e.name}</b>
          <small>{e.title}{e.symbol ? ` · ${e.symbol}` : ""}</small>
        </span>
        {e.watchlist && <span className={styles.rowStar}><Star size={14} aria-hidden="true" /><span className="sr-only">On your watchlist</span></span>}
        <ChevronRight size={16} className={styles.chev} aria-hidden="true" />
      </button>
    </li>
  )
}
