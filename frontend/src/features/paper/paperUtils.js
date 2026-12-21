// Shared wording and formatting for the paper trading page.
export const VIRTUAL_NOTE = "Virtual money for practice. No real trades."
export const EDU_NOTE = "For education only, not SEBI-registered investment advice."
// A Yahoo symbol that can be traded: RELIANCE.NS, AAPL, BTC-USD, EURINR=X, GC=F. Indices (^NSEI) can't.
export const TRADABLE = /^[A-Z0-9][A-Z0-9.&=-]{0,24}$/
// Short labels for search results, from Yahoo's quote type.
export const TYPE_TAG = { CRYPTOCURRENCY: "Crypto", CURRENCY: "Forex", FUTURE: "Commodity", MUTUALFUND: "Fund", ETF: "ETF" }

// ₹1,23,456.78 (Indian grouping, always with paise)
export const money = (n) => {
  const v = Number(n) || 0
  return `${v < 0 ? "-" : ""}₹${Math.abs(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
// ▲ ₹80.00 (0.12%) — changes always carry an arrow as well as a colour.
export const change = (n, pct) => {
  const v = Number(n) || 0
  const arrow = v > 0 ? "▲ " : v < 0 ? "▼ " : ""
  return `${arrow}${money(Math.abs(v))}${pct === undefined || pct === null ? "" : ` (${Math.abs(Number(pct)).toFixed(2)}%)`}`
}
export const pctChange = (p) => {
  const v = Number(p) || 0
  return `${v > 0 ? "▲ " : v < 0 ? "▼ " : ""}${Math.abs(v).toFixed(2)}%`
}
export const tone = (n) => (Number(n) > 0 ? "up" : Number(n) < 0 ? "down" : "")
// A price for one share or unit, in any currency: ₹2,540.00, $1.0669, ₹0.0003
export const unitPrice = (n, currency = "INR") => {
  const v = Number(n) || 0
  const a = Math.abs(v)
  const digits = a === 0 || a >= 10 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
    : a >= 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 4 }
    : { minimumSignificantDigits: 2, maximumSignificantDigits: 4 }
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency, ...digits }).format(v)
  } catch {
    return `${v.toLocaleString("en-IN", digits)} ${currency}`
  }
}
// 10, 0.0015 (up to 8 decimal places)
export const qtyNumber = (q) => Number(q).toLocaleString("en-IN", { maximumFractionDigits: 8 })
// 10 shares, 1 share, 0.0015 BTC, 100.5 EUR, 0.5 units
export const quantity = (q, unit = "share") => {
  const text = qtyNumber(q)
  if (unit !== "share" && unit !== "unit") return `${text} ${unit}`
  return `${text} ${unit}${Number(q) === 1 ? "" : "s"}`
}

const IST = { timeZone: "Asia/Kolkata" }
// "18 Dec, 3:39 pm"
export const dateTime = (iso) => new Date(iso).toLocaleString("en-IN", { ...IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
// "20 Dec 2026"
export const longDay = (iso) => new Date(iso).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" })
// "Fri 18 Dec" for a YYYY-MM-DD date
export const shortDay = (ymd) => new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString("en-IN", { ...IST, weekday: "short", day: "numeric", month: "short" })
export const todayIst = () => new Date().toLocaleDateString("en-CA", IST)
// "today", or "on Fri" when a market's latest session was an earlier day
export const dayWord = (ymd) => (!ymd || ymd === todayIst() ? "today" : `on ${shortDay(ymd).split(",")[0].split(" ")[0]}`)

// Plain-English error from an API failure.
export function errorText(err, fallback = "Something went wrong. Please try again.") {
  if (!err?.response) return "Couldn't reach the FinMate server. Check your internet connection and try again."
  const detail = err.response.data?.detail
  return typeof detail === "string" ? detail : fallback
}
