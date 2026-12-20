// Event types, dates and wording shared by the Calendar page, Home and the watchlist.

export const TYPES = {
  ipo:      { label: "IPO",           color: "var(--a2)" },
  results:  { label: "Results",       color: "var(--a1)" },
  dividend: { label: "Dividend",      color: "var(--up)" },
  split:    { label: "Split / bonus", color: "var(--warn)" },
}
export const TYPE_ORDER = ["ipo", "results", "dividend", "split"]
export const EDU_NOTE = "For education only, not SEBI-registered investment advice."

// Dates travel as "YYYY-MM-DD" and are read as local days, so no time zone shifts them.
const pad = (n) => String(n).padStart(2, "0")
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseIso = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d) }
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }
export const todayIso = () => iso(new Date())

const fmtDate = (s, opts) => parseIso(s).toLocaleDateString("en-IN", opts)
export const shortDate = (s) => fmtDate(s, { day: "numeric", month: "short" })                     // 5 Jan
export const dayHeading = (s) => fmtDate(s, { weekday: "short", day: "numeric", month: "short" })  // Tue, 5 Jan
export const longDate = (s) => fmtDate(s, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
export const monthTitle = (y, m) => new Date(y, m, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" })

// The weeks shown for a month: Monday on or before the 1st to Sunday on or after the last day.
export function monthDays(y, m) {
  const first = new Date(y, m, 1), last = new Date(y, m + 1, 0)
  const start = addDays(first, -((first.getDay() + 6) % 7))
  const end = addDays(last, (7 - last.getDay()) % 7)
  const days = []
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(iso(d))
  return days
}

export function money(amount, currency) {
  const text = Number(amount).toLocaleString("en-IN", { maximumFractionDigits: 2 })
  return ({ INR: "₹", USD: "$" }[currency] || "") + text
}

const STAGE = { open: "opens", close: "closes", listing: "lists" }
// Short text for a pill or a row: "Reliance Industries results", "Carlsberg India IPO closes".
export function eventText(e) {
  if (e.type === "ipo") return `${e.name} IPO ${STAGE[e.details?.stage] || ""}`.trim()
  return `${e.name} ${{ results: "results", dividend: "dividend", split: "split" }[e.type]}`
}

// "Analyse" needs a listed stock: any stock event, or an IPO that has listed with a symbol.
export const canAnalyse = (e, today = todayIso()) =>
  Boolean(e.symbol) && (e.type !== "ipo" || Boolean(e.details?.listing && e.details.listing <= today))

// The watchlist's next event per symbol, from today on.
export function nextBySymbol(events, today = todayIso()) {
  const out = {}
  for (const e of events) if (e.watchlist && e.date >= today && !out[e.symbol]) out[e.symbol] = e
  return out
}
