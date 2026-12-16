// Tax rules year shown in the UI; keep in step with DEFAULT_FY in tax_calculator.py.
export const TAX_YEAR_LABEL = "Tax year 2026-27"

export const EMPTY_LIST = []
export const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`
// ─── Helpers ─────────────────────────────────────────────────────
export const fmt = v => (!v && v !== 0) || v === "N/A" ? "—" : typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : v
export const pct = v => { if (!v && v !== 0) return "—"; const n = parseFloat(v); return `${n >= 0 ? "▲" : "▼"} ${Math.abs(n).toFixed(2)}%` }
export const clrVal = (v, T) => parseFloat(v) >= 0 ? T.green : T.red

// The backend reads the report's FINAL_VERDICT line (see verdict.py). No verdict -> no badge,
// rather than guessing from words in the text.
const VERDICT_COLOR = { BUY: "green", BULLISH: "green", HOLD: "amber", NEUTRAL: "amber", SELL: "red", AVOID: "red", BEARISH: "red" }
export function getVerdict(verdict) {
  const k = VERDICT_COLOR[verdict]
  return k ? { text: verdict, k } : null
}
