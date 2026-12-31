// Tax rules year shown in the UI; keep in step with DEFAULT_FY in tax_calculator.py.
export const TAX_YEAR_LABEL = "Tax year 2026-27"

export const EMPTY_LIST = []
export const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`
// ─── Helpers ─────────────────────────────────────────────────────
export const fmt = v => (!v && v !== 0) || v === "N/A" ? "—" : typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : v
// A price. Small ones get the decimals they need: 1.0583 (euro/dollar), 0.04793 (Dogecoin), 0.000003214.
export const fmtPrice = v => {
  if (!isNum(v)) return "—"
  const a = Math.abs(Number(v))
  return Number(v).toLocaleString("en-IN", a > 0 && a < 1 ? { maximumSignificantDigits: 4 } : { maximumFractionDigits: a < 10 ? 4 : 2 })
}
export const pct = v => { if (!v && v !== 0) return "—"; const n = parseFloat(v); return `${n >= 0 ? "▲" : "▼"} ${Math.abs(n).toFixed(2)}%` }
// The first day of a share listed less than a year ago ("22 Nov 2026"), else null. Its "1-year" change
// (price_change_1y) counts from that day. Same limit as ai_report.py.
export function newListingDay(d) {
  const first = Date.parse(d?.history_from)
  if (!isNum(d?.price_change_1y) || !first || Date.now() - first >= 350 * 86400000) return null
  return new Date(first).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}
export const clrVal = (v, T) => parseFloat(v) >= 0 ? T.green : T.red

// The backend reads the report's FINAL_VERDICT line (see verdict.py). No verdict -> no badge,
// rather than guessing from words in the text.
const VERDICT_COLOR = { BUY: "green", BULLISH: "green", HOLD: "amber", NEUTRAL: "amber", SELL: "red", AVOID: "red", BEARISH: "red" }
export function getVerdict(verdict) {
  const k = VERDICT_COLOR[verdict]
  return k ? { text: verdict, k } : null
}

// Numbers from the backend can be numbers, numeric strings, null or "N/A".
export const isNum = v => v !== null && v !== undefined && v !== "" && v !== "N/A" && Number.isFinite(Number(v))
const CURRENCY_SYMBOL = { INR: "₹", USD: "$", EUR: "€", GBP: "£", JPY: "¥" }
export const currencySymbol = (c) => CURRENCY_SYMBOL[c] ?? (c ? `${c} ` : "")
// 12.35L / 540Cr for rupees (Indian grouping), 1.23M / 5.4B otherwise.
export const compact = (v, currency) => isNum(v)
  ? new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { notation: "compact", maximumFractionDigits: 2 }).format(Number(v)).replace(/LCr$/, "L Cr")
  : "—"
export const compactMoney = (v, currency) => isNum(v) ? currencySymbol(currency) + compact(v, currency) : "—"
// 0.1234 -> "12.34%"
export const ratioPct = v => isNum(v) ? `${(Number(v) * 100).toFixed(2)}%` : "—"
// Verdict colour key -> the up/warn/down classes.
export const VERDICT_CLASS = { green: "up", amber: "warn", red: "down" }
