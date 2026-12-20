// Shared wording and formatting for the paper trading page.
export const VIRTUAL_NOTE = "Virtual money for practice. No real trades."
export const EDU_NOTE = "For education only, not SEBI-registered investment advice."
export const INDIAN_SHARE = /^[A-Z0-9][A-Z0-9&-]{0,19}\.(NS|BO)$/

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
export const shares = (n) => `${Number(n).toLocaleString("en-IN")} ${Number(n) === 1 ? "share" : "shares"}`

const IST = { timeZone: "Asia/Kolkata" }
// "18 Dec, 3:39 pm"
export const dateTime = (iso) => new Date(iso).toLocaleString("en-IN", { ...IST, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
// "20 Dec 2026"
export const longDay = (iso) => new Date(iso).toLocaleDateString("en-IN", { ...IST, day: "numeric", month: "short", year: "numeric" })
// "Fri 18 Dec" for a YYYY-MM-DD date
export const shortDay = (ymd) => new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString("en-IN", { ...IST, weekday: "short", day: "numeric", month: "short" })
export const todayIst = () => new Date().toLocaleDateString("en-CA", IST)

// Plain-English error from an API failure.
export function errorText(err, fallback = "Something went wrong. Please try again.") {
  if (!err?.response) return "Couldn't reach the FinMate server. Check your internet connection and try again."
  const detail = err.response.data?.detail
  return typeof detail === "string" ? detail : fallback
}
