import { fmt, isNum } from "../../lib/format"

// The rows of a comparison, shared by the Compare page and its PDF.
// better: which side wins ("higher" / "lower"); none = just shown side by side.
// signed: a +/- percentage shown with ▲/▼ and green/red.
export const COMPARE_METRICS = [
  { label: "RSI",            get: d => d.rsi,               show: v => isNum(v) ? Number(v).toFixed(1) : "—", better: "lower" },
  { label: "1-year return",  get: d => d.price_change_1y,   signed: true, better: "higher" },
  { label: "1-month return", get: d => d.price_change_1m,   signed: true, better: "higher" },
  { label: "P/E ratio",      get: d => d.pe_ratio,          show: fmt, better: "lower" },
  { label: "MA 50",          get: d => d.ma50,              show: fmt },
  { label: "52-week high",   get: d => d["52w_high"],       show: fmt },
  { label: "MACD",           get: d => d.macd_signal },
  { label: "Trend",          get: d => d.trend },
]

// 1 or 2 for the better side, 0 for a tie or no comparison.
export function betterSide(m, v1, v2) {
  const n1 = parseFloat(v1), n2 = parseFloat(v2)
  if (!m.better || !isNum(n1) || !isNum(n2) || n1 === n2) return 0
  return (m.better === "higher" ? n1 > n2 : n1 < n2) ? 1 : 2
}

// Which side the AI picked, from the winner's name.
export const isWinner = (winner, d) => !!(winner && d?.name && winner.toLowerCase().includes(d.name.toLowerCase().split(" ")[0]))
