// Pull Entry / Stop loss / Target out of the AI report text, for the report card's
// mini-cards. The report is free text, so only clear "Label: price" pairs count;
// anything else (e.g. "Stop Loss: 2-4% below entry") is skipped, and a level that
// isn't found is simply not shown.
const N = String.raw`[₹$€£¥]?\s?(\d[\d,]*(?:\.\d+)?)`
// One price, or a range like "₹1,240 – ₹1,250".
const NUM = N + String.raw`(?:\s*[–—-]\s*` + N + ")?"
const SEP = String.raw`[\s*:\-–—]{1,6}`
const LABELS = {
  entry: String.raw`\bEntry(?:\s*Price)?`,
  stop: String.raw`\b(?:Stop[\s-]*Loss|SL)`,
  target: String.raw`\b(?:Target(?:\s*1)?|TP1)(?:\s*\([^)]{0,40}\))?`,
}

function find(text, label) {
  const re = new RegExp(label + SEP + NUM, "gi")
  for (const m of text.matchAll(re)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 12)
    if (/^\s*(?:-\s*\d+(?:\.\d+)?\s*)?%/.test(after)) continue          // a percentage, not a price
    const [low, high] = [m[1], m[2]].map(v => v && v.replace(/,/g, ""))
    if (!Number(low)) continue
    return { low: Number(low), high: Number(high) > Number(low) ? Number(high) : null }
  }
  return null
}

export function reportLevels(text) {
  const t = String(text || "")
  const out = []
  for (const [key, title] of [["entry", "Entry"], ["stop", "Stop loss"], ["target", "Target"]]) {
    const v = find(t, LABELS[key])
    if (v) out.push({ key, title, ...v })
  }
  return out
}
