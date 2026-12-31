import { fmt, fmtPrice, isNum, newListingDay } from "../../lib/format"

// The rows of a comparison, shared by the Compare page and its PDF.
// better: which side wins ("higher" / "lower"); none = just shown side by side.
// signed: a +/- percentage shown with ▲/▼ and green/red.
export const COMPARE_METRICS = [
  { label: "RSI",            get: d => d.rsi,               show: v => isNum(v) ? Number(v).toFixed(1) : "—", better: "lower" },
  // Not for a new listing: its change over a few months doesn't compare with a full year.
  { label: "1-year return",  get: d => newListingDay(d) ? null : d.price_change_1y, signed: true, better: "higher" },
  { label: "1-month return", get: d => d.price_change_1m,   signed: true, better: "higher" },
  { label: "P/E ratio",      get: d => d.pe_ratio,          show: fmt, better: "lower" },
  { label: "MA 50",          get: d => d.ma50,              show: fmtPrice },
  { label: "52-week high",   get: d => d["52w_high"],       show: fmtPrice },
  { label: "MACD",           get: d => d.macd_signal },
  { label: "Trend",          get: d => d.trend },
]

// 1 or 2 for the better side, 0 for a tie or no comparison.
export function betterSide(m, v1, v2) {
  const n1 = parseFloat(v1), n2 = parseFloat(v2)
  if (!m.better || !isNum(n1) || !isNum(n2) || n1 === n2) return 0
  return (m.better === "higher" ? n1 > n2 : n1 < n2) ? 1 : 2
}

// Short column headings, as many words as it takes to tell the two apart: "Tata" and "Infosys",
// but "HDFC Bank" and "HDFC Life". The symbols when the names are the same (one share on NSE and BSE).
export function columnNames(d1, d2) {
  const [a, b] = [d1, d2].map(d => String(d?.name || d?.symbol || "").replace(/^the\s+/i, "").split(/\s+/))
  const start = (w, n) => w.slice(0, n).join(" ").replace(/[,.]+$/, "")
  for (let n = 1; n <= Math.max(a.length, b.length); n++) {
    const [x, y] = [start(a, n), start(b, n)]
    if (x.toLowerCase() !== y.toLowerCase()) return [x, y]
  }
  return [d1?.symbol || start(a), d2?.symbol || start(b)]
}

// How well the AI's winner fits one asset. The AI is asked for the exact name (with the symbol
// in brackets when both names are the same) but may shorten it: "HDFC Bank", "TCS". So otherwise
// count how many words from the start of the name it wrote.
const words = (s) => String(s || "").toLowerCase().match(/[\p{L}\p{N}&]+/gu) || []
function fit(winner, d) {
  const said = String(winner || "").trim().toLowerCase(), symbol = String(d?.symbol || "").toLowerCase()
  if (!said || !d) return 0
  if (said === String(d.name || "").trim().toLowerCase()) return Infinity
  if (symbol && (said.includes(`(${symbol})`) || said === symbol || said === symbol.replace(/\.(ns|bo)$/, ""))) return Infinity
  const w = words(winner), name = words(d.name)
  if (name[0] === "the") name.shift()
  let best = 0
  for (let i = 0; i < w.length; i++) {
    let n = 0
    while (n < name.length && w[i + n] === name[n]) n++
    best = Math.max(best, n)
  }
  return best
}

// Which side the AI picked: 1 or 2, or 0 when its answer fits both equally well, or neither.
export function winnerSide(winner, d1, d2) {
  const f1 = fit(winner, d1), f2 = fit(winner, d2)
  return f1 === f2 ? 0 : f1 > f2 ? 1 : 2
}
