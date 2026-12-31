// Report PDFs, made in the browser. This module (pdf-lib, fontkit and the Hind
// font) only loads when someone presses "Download PDF".
import "regenerator-runtime/runtime"   // @pdf-lib/fontkit's Hindi (Indic) shaper expects this global
import fontkit from "@pdf-lib/fontkit"
import { PDFDocument, PDFHexString, PDFName, PDFOperator, PDFOperatorNames, endMarkedContent, rgb } from "pdf-lib"
import { parseBlocks, parseInline } from "../chat/parseFormatted"
import { COMPARE_METRICS, betterSide, columnNames, winnerSide } from "../compare/metrics"
import { compact, compactMoney, currencySymbol, fmt, fmtPrice, inr, isNum, newListingDay, ratioPct } from "../../lib/format"

const W = 595.28, H = 841.89, M = 46, CW = W - 2 * M     // A4 in points
const BOTTOM = M + 30                                     // keep clear of the footer
const SEBI_NOTE = "For education only, not SEBI-registered investment advice."

// Hind (Indian Type Foundry, SIL OFL) covers Latin, Devanagari and ₹.
let fontFiles
function loadFonts() {
  fontFiles ??= Promise.all(["/fonts/Hind-Regular.ttf", "/fonts/Hind-Bold.ttf"].map(async (url) => {
    const r = await fetch(url)
    if (!r.ok) throw new Error(`Couldn't load ${url} (${r.status})`)
    return r.arrayBuffer()
  })).catch((e) => { fontFiles = undefined; throw e })
  return fontFiles
}

// Colours come from the light theme's tokens (a PDF is printed on white).
function lightTokens() {
  const probe = document.createElement("div")
  probe.setAttribute("data-theme", "light")
  probe.hidden = true
  document.body.append(probe)
  const cs = getComputedStyle(probe)
  const t = {}
  for (const k of ["text", "sub", "muted", "up", "down", "warn", "accent", "a1", "a2", "on-grad", "bg-sub", "bg3"]) t[k] = cs.getPropertyValue(`--${k}`).trim()
  probe.remove()
  return t
}
function toRgb(css) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css)
  if (!m) return rgb(0.35, 0.38, 0.45)
  const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join("") : m[1]
  const n = parseInt(h, 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}
const tint = (c, a) => rgb(1 - (1 - c.red) * a, 1 - (1 - c.green) * a, 1 - (1 - c.blue) * a)   // mix with white

// The gradient ₹ logo, drawn on a canvas so it matches the app.
async function logoPng(t) {
  const c = document.createElement("canvas")
  c.width = c.height = 128
  const g = c.getContext("2d")
  const grad = g.createLinearGradient(0, 0, 128, 128)
  grad.addColorStop(0, t.a1); grad.addColorStop(1, t.a2)
  g.fillStyle = grad
  g.beginPath(); g.roundRect(0, 0, 128, 128, 30); g.fill()
  g.fillStyle = t["on-grad"]
  g.font = "800 78px Inter, system-ui, sans-serif"
  g.textAlign = "center"; g.textBaseline = "middle"
  g.fillText("₹", 64, 70)
  const blob = await new Promise(res => c.toBlob(res, "image/png"))
  return new Uint8Array(await blob.arrayBuffer())
}

// Characters the font lacks. Arrows are drawn as shapes where we place them; in free text
// they become plain marks. AI text often uses non-breaking hyphens and special spaces.
const SWAP = {
  "▲": "+", "▼": "−", "▶": "", "►": "", "→": "->", "←": "<-", "✓": "", "✔": "",
  "\u2010": "-", "\u2011": "-", "\u2012": "–", "\u2015": "—", "\u00AD": "",
  "\u00A0": " ", "\u2007": " ", "\u2009": " ", "\u200A": " ", "\u202F": " ", "\t": " ",
}
const rr = (w, h, r) => `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`
// Shaped Hindi is stored as glyphs in display order; /ActualText keeps the real text for copy and search.
const DEVANAGARI = /\p{Script=Devanagari}/u
const pctText = (v) => `${Math.abs(parseFloat(v)).toFixed(2)}%`
const dirOf = (v) => (isNum(v) ? (Number(v) >= 0 ? "up" : "down") : null)
const stamp = () => new Date().toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })

class PdfWriter {
  constructor(doc, reg, bold, logo, C, label) {
    Object.assign(this, { doc, reg, bold, logo, C, label })
    this.chars = new Set(reg.getCharacterSet())
    this.newPage()
  }

  // ── basics ──
  clean(s) {
    let out = ""
    for (const ch of String(s ?? "")) {
      if (ch in SWAP) out += SWAP[ch]
      else { const cp = ch.codePointAt(0); if (cp === 0x200C || cp === 0x200D || this.chars.has(cp)) out += ch }
    }
    return out
  }
  font(b) { return b ? this.bold : this.reg }
  width(s, size, b) { return this.font(b).widthOfTextAtSize(this.clean(s), size) }
  text(s, x, y, size, { bold, color } = {}) {
    const t = this.clean(s)
    if (!t) return 0
    const tag = DEVANAGARI.test(t)
    if (tag) this.page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [PDFName.of("Span"), this.doc.context.obj({ ActualText: PDFHexString.fromText(t) })]))
    this.page.drawText(t, { x, y, size, font: this.font(bold), color: color || this.C.text })
    if (tag) this.page.pushOperators(endMarkedContent())
    return this.font(bold).widthOfTextAtSize(t, size)
  }
  // Fits one line into maxW: shrinks a little, then cuts with "…".
  fit(s, x, y, size, maxW, opts = {}) {
    let t = this.clean(s), sz = size
    while (sz > size * 0.75 && this.width(t, sz, opts.bold) > maxW) sz -= 0.5
    if (this.width(t, sz, opts.bold) > maxW) { while (t.length > 1 && this.width(t + "…", sz, opts.bold) > maxW) t = t.slice(0, -1); t += "…" }
    return this.text(t, x, y, sz, opts)
  }
  box(x, top, w, h, { fill, border, r = 6 } = {}) {
    this.page.drawSvgPath(rr(w, h, r), { x, y: top, ...(fill && { color: fill }), ...(border && { borderColor: border, borderWidth: 0.8 }) })
  }
  tri(x, base, dir, color, s = 6.5) {
    const p = dir === "up" ? `M 0 0 L ${s} 0 L ${s / 2} ${-s * 0.9} Z` : `M 0 ${-s * 0.9} L ${s} ${-s * 0.9} L ${s / 2} 0 Z`
    this.page.drawSvgPath(p, { x, y: base, color })
    return s + 3
  }
  play(x, base, color, s = 6) { this.page.drawSvgPath(`M 0 ${-s} L ${s * 0.9} ${-s / 2} L 0 0 Z`, { x, y: base, color }); return s + 3 }
  tick(x, base, color, s = 7) { this.page.drawSvgPath(`M 0 ${-s * 0.5} L ${s * 0.38} 0 L ${s} ${-s}`, { x, y: base, borderColor: color, borderWidth: 1.4 }) }

  // ── pages ──
  newPage() {
    const p = this.page = this.doc.addPage([W, H])
    p.drawImage(this.logo, { x: M, y: H - M - 20, width: 20, height: 20 })
    p.drawText("FinMate AI", { x: M + 27, y: H - M - 14.5, size: 12, font: this.bold, color: this.C.text })
    const lw = this.reg.widthOfTextAtSize(this.clean(this.label), 9)
    this.text(this.label, W - M - lw, H - M - 13.5, 9, { color: this.C.muted })
    p.drawLine({ start: { x: M, y: H - M - 28 }, end: { x: W - M, y: H - M - 28 }, thickness: 0.6, color: this.C.line })
    this.y = H - M - 44
  }
  ensure(h) { if (this.y - h < BOTTOM) this.newPage() }
  gap(n) { this.y -= n }

  // ── text flow ──
  // runs: [{ text, bold, code }] -> lines of runs that fit maxW
  wrap(runs, size, maxW) {
    const lines = [[]]
    let lw = 0, space = false
    const put = (text, r) => {
      const line = lines[lines.length - 1], last = line[line.length - 1]
      if (last && last.bold === !!r.bold && last.code === !!r.code) last.text += text
      else line.push({ text, bold: !!r.bold, code: !!r.code })
    }
    for (const r of runs) {
      for (const tok of this.clean(r.text).split(/(\s+)/)) {
        if (!tok) continue
        if (/^\s+$/.test(tok)) { space = true; continue }
        const ww = this.width(tok, size, r.bold)
        const sw = space && lw > 0 ? this.width(" ", size, r.bold) : 0
        space = false
        if (lw > 0 && lw + sw + ww > maxW) { lines.push([]); lw = 0 } else if (sw) { put(" ", r); lw += sw }
        if (ww <= maxW - lw) { put(tok, r); lw += ww; continue }
        let chunk = ""                                   // a very long word (a URL): break it
        for (const ch of tok) {
          if (chunk && this.width(chunk + ch, size, r.bold) > maxW - lw) { put(chunk, r); lines.push([]); lw = 0; chunk = ch }
          else chunk += ch
        }
        if (chunk) { put(chunk, r); lw += this.width(chunk, size, r.bold) }
      }
    }
    return lines.filter((l, i) => l.length || i === 0)
  }
  drawLine(line, x, base, size, color) {
    let cx = x
    for (const p of line) cx += this.text(p.text, cx, base, size, { bold: p.bold, color: p.code ? this.C.accent : color })
  }
  para(runs, { size = 10, lh = 1.55, x = M, maxW = CW, color, after = 6 } = {}) {
    for (const line of this.wrap(runs, size, maxW)) {
      this.ensure(size * lh)
      this.drawLine(line, x, this.y - size, size, color)
      this.y -= size * lh
    }
    this.y -= after
  }
  heading(text, { size = 12.5, color } = {}) {
    this.ensure(size * 1.5 + 40)                          // don't leave a heading alone at the page end
    this.gap(8)
    this.para(parseInline(text).map(r => ({ ...r, bold: true })), { size, lh: 1.35, color, after: 5 })
  }
  list(items, ordered, start = 1) {
    items.forEach((item, i) => {
      this.ensure(15.5)
      const marker = ordered ? `${start + i}.` : "•"
      this.text(marker, M + 4, this.y - 10, 10, { bold: ordered, color: this.C.sub })
      this.para(parseInline(item), { x: M + 20, maxW: CW - 20, after: 2 })
    })
    this.gap(5)
  }
  table(head, body) {
    const n = Math.max(head.length, ...body.map(r => r.length), 1), cw = CW / n, size = 9, lh = 1.4, pad = 5
    const row = (cells, header) => {
      const lines = Array.from({ length: n }, (_, j) => this.wrap(parseInline(cells[j] || "").map(r => (header ? { ...r, bold: true } : r)), size, cw - 2 * pad))
      const h = Math.max(...lines.map(l => l.length)) * size * lh + 2 * pad
      this.ensure(h)
      const top = this.y
      if (header) this.page.drawRectangle({ x: M, y: top - h, width: CW, height: h, color: this.C.bgSub })
      lines.forEach((ls, j) => ls.forEach((line, k) => this.drawLine(line, M + j * cw + pad, top - pad - size - k * size * lh + 1.5, size)))
      this.page.drawLine({ start: { x: M, y: top - h }, end: { x: W - M, y: top - h }, thickness: 0.5, color: this.C.line })
      this.y = top - h
    }
    row(head, true)
    body.forEach(r => row(r, false))
    this.gap(10)
  }
  // AI text (same formatting as on screen)
  blocks(text) {
    for (const b of parseBlocks(text)) {
      if (b.type === "h") this.heading(b.text, { size: 11 })
      else if (b.type === "ul") this.list(b.items, false)
      else if (b.type === "ol") this.list(b.items, true, b.start)
      else if (b.type === "table") this.table(b.head, b.body)
      else b.lines.forEach((l, i) => this.para(parseInline(l), { after: i === b.lines.length - 1 ? 7 : 1 }))
    }
  }

  // ── report pieces ──
  title(main, sub) {
    this.para([{ text: main, bold: true }], { size: 21, lh: 1.25, after: 2 })
    if (sub) this.para([{ text: sub }], { size: 9.5, color: this.C.sub, after: 10 })
  }
  pill(label, x, base, kind) {
    const c = this.C[kind] || this.C.sub, size = 9.5, tw = this.width(label, size, true), w = tw + 26, h = 18
    this.box(x, base + 12.5, w, h, { fill: tint(c, 0.12), border: tint(c, 0.45), r: 9 })
    this.play(x + 9, base - 0.5, c, 6)
    this.text(label, x + 18, base, size, { bold: true, color: c })
    return w
  }
  // Big value, a ▲/▼ change and an optional pill on one line.
  headline(value, change, suffix, pill) {
    this.ensure(34)
    const base = this.y - 22
    let x = M + this.text(value, M, base, 24, { bold: true }) + 12
    const dir = dirOf(change)
    if (dir) {
      x += this.tri(x, base + 2, dir, this.C[dir], 8)
      x += this.text(`${pctText(change)}${suffix ? ` ${suffix}` : ""}`, x, base + 1, 11.5, { bold: true, color: this.C[dir] }) + 14
    }
    if (pill) this.pill(pill.text, Math.min(x, W - M - 90), base + 1, pill.kind)
    this.y = base - 16
  }
  // [{ title, value, kind, plain }] side by side; plain = tint the box only
  tiles(items, { h = 44 } = {}) {
    const gap = 8, cw = (CW - gap * (items.length - 1)) / items.length
    this.ensure(h + 8)
    const top = this.y
    items.forEach((it, j) => {
      const x = M + j * (cw + gap), c = it.kind ? this.C[it.kind] : null
      this.box(x, top, cw, h, { fill: c ? tint(c, 0.07) : this.C.bgSub, border: c ? tint(c, 0.4) : null, r: 7 })
      this.text(it.title, x + 10, top - 15, 8.5, { color: this.C.sub })
      this.fit(it.value, x + 10, top - 33, 13, cw - 20, { bold: true, color: c && !it.plain ? c : this.C.text })
    })
    this.y = top - h - 12
  }
  // [[label, value, dir?]] in a grid of small cards
  grid(all, cols = 4) {
    const items = all.filter(([, v]) => v && !/^[—\s/]+$/.test(v))      // skip numbers the asset doesn't have
    const gap = 6, cw = (CW - gap * (cols - 1)) / cols, h = 36
    for (let i = 0; i < items.length; i += cols) {
      this.ensure(h + gap)
      const top = this.y
      items.slice(i, i + cols).forEach(([label, value, dir], j) => {
        const x = M + j * (cw + gap)
        this.box(x, top, cw, h, { fill: this.C.bgSub, r: 5 })
        this.text(label, x + 8, top - 13, 8, { color: this.C.sub })
        let vx = x + 8
        if (dir) vx += this.tri(vx, top - 27.5, dir, this.C[dir], 6)
        this.fit(value, vx, top - 28.5, 10.5, cw - (vx - x) - 6, { bold: true, color: dir ? this.C[dir] : this.C.text })
      })
      this.y = top - h - gap
    }
    this.gap(4)
  }
  // label / value rows
  rows(items) {
    for (const [label, value] of items) {
      this.ensure(20)
      const base = this.y - 13
      this.fit(label, M, base, 10, CW * 0.62, { color: this.C.sub })
      const t = this.clean(value), vw = this.width(t, 10, true)
      this.text(t, W - M - vw, base, 10, { bold: true })
      this.page.drawLine({ start: { x: M, y: this.y - 19 }, end: { x: W - M, y: this.y - 19 }, thickness: 0.5, color: this.C.line })
      this.y -= 20
    }
    this.gap(10)
  }
  note(text) {
    this.ensure(40)
    this.gap(6)
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 0.6, color: this.C.line })
    this.gap(6)
    this.para([{ text }], { size: 9, color: this.C.muted })
  }

  async finish(footer) {
    const pages = this.doc.getPages()
    pages.forEach((p, i) => {
      p.drawText(this.clean(footer), { x: M, y: M - 8, size: 8, font: this.reg, color: this.C.muted })
      const t = `Page ${i + 1} of ${pages.length}`
      p.drawText(t, { x: W - M - this.reg.widthOfTextAtSize(t, 8), y: M - 8, size: 8, font: this.reg, color: this.C.muted })
    })
    return new Blob([await this.doc.save()], { type: "application/pdf" })
  }
}

async function start({ label, title, subject }) {
  const [regular, bold] = await loadFonts()
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const t = lightTokens()
  const [reg, b, logo] = await Promise.all([doc.embedFont(regular, { subset: true }), doc.embedFont(bold, { subset: true }), logoPng(t).then(p => doc.embedPng(p))])
  const text = toRgb(t.text)
  const C = { text, sub: toRgb(t.sub), muted: toRgb(t.muted), up: toRgb(t.up), down: toRgb(t.down), warn: toRgb(t.warn), accent: toRgb(t.accent), bgSub: toRgb(t["bg-sub"]), line: tint(text, 0.14) }
  doc.setTitle(title, { showInWindowTitleBar: true })
  doc.setAuthor("FinMate AI"); doc.setCreator("FinMate AI"); doc.setSubject(subject)
  doc.setLanguage("en-IN"); doc.setCreationDate(new Date())
  return new PdfWriter(doc, reg, b, logo, C, `${label} · ${stamp()}`)
}

const VERDICT_KIND = { green: "up", amber: "warn", red: "down" }
const STYLE_LABEL = { intraday: "Intraday", swing: "Swing", positional: "Positional", longterm: "Long-term" }

// ─── Stock report ────────────────────────────────────────────────
export async function stockReportPdf({ d, report, levels, verdict }) {
  const cur = currencySymbol(d.currency)
  const pw = await start({ label: "AI stock report", title: `${d.name} (${d.symbol}) · FinMate AI report`, subject: "AI stock analysis" })
  const fetched = d.fetched_at instanceof Date ? `data from ${d.fetched_at.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : null
  pw.title(d.name, [d.symbol, d.sector && d.sector !== "N/A" ? d.sector : null, d.market_status?.market,
    STYLE_LABEL[d.trading_style] && `${STYLE_LABEL[d.trading_style]} report`, fetched].filter(Boolean).join("  ·  "))
  pw.headline(`${cur}${fmtPrice(d.current_price)}`, d.price_change_1d, "today", verdict && { text: verdict.text, kind: VERDICT_KIND[verdict.k] })

  const money = (v) => `${cur}${fmtPrice(v)}`
  if (levels.length) pw.tiles(levels.map(l => ({ title: l.title, value: l.high ? `${money(l.low)} – ${money(l.high)}` : money(l.low), kind: { entry: "accent", stop: "down", target: "up" }[l.key] })))

  pw.heading("Key numbers")
  pw.grid([
    ["1 month", isNum(d.price_change_1m) ? pctText(d.price_change_1m) : "—", dirOf(d.price_change_1m)],
    [newListingDay(d) ? "Since listing" : "1 year", isNum(d.price_change_1y) ? pctText(d.price_change_1y) : "—", dirOf(d.price_change_1y)],
    ["52W high", fmtPrice(d["52w_high"])], ["52W low", fmtPrice(d["52w_low"])],
    ["RSI (14)", isNum(d.rsi) ? Number(d.rsi).toFixed(1) : "—"], ["MACD", d.macd_signal || "—", d.macd_signal ? (d.macd_signal.includes("Bull") ? "up" : "down") : null],
    ["Trend", d.trend || "—"], ["MA 50 / MA 200", `${fmtPrice(d.ma50)} / ${fmtPrice(d.ma200)}`],
    ["Support", fmtPrice(d.support)], ["Resistance", fmtPrice(d.resistance)], ["Volume", compact(d.volume, d.currency)], ["Market cap", compactMoney(d.market_cap, d.currency)],
    ["P/E ratio", fmt(d.pe_ratio)], ["EPS", fmt(d.eps)], ["Revenue", compactMoney(d.revenue, d.currency)], ["Profit margin", ratioPct(d.profit_margin)],
    ["ROE", ratioPct(d.roe)], ["Debt / equity", fmt(d.debt_to_equity)], ["Dividend yield", isNum(d.dividend_yield) ? `${d.dividend_yield}%` : "—"],
  ])

  if (report) { pw.heading("AI analysis report", { size: 14 }); pw.blocks(report) }
  pw.note(`AI-generated ${SEBI_NOTE.charAt(0).toLowerCase()}${SEBI_NOTE.slice(1)} Prices may be delayed; check live data before you act.`)
  return pw.finish(SEBI_NOTE)
}

// ─── Comparison ──────────────────────────────────────────────────
export async function comparePdf({ sym1, sym2, d1, d2, winner, verdict }) {
  const pw = await start({ label: "AI comparison", title: `${sym1} vs ${sym2} · FinMate AI comparison`, subject: "AI comparison of two assets" })
  pw.title(`${d1.name} vs ${d2.name}`, `${sym1}  vs  ${sym2}`)
  const aiPick = winnerSide(winner, d1, d2)
  const side = (d, sym, win) => ({ title: `${sym}${win ? "  ·  AI pick" : ""}`, value: `${currencySymbol(d.currency)}${fmtPrice(d.current_price)}   ${isNum(d.price_change_1d) ? `${Number(d.price_change_1d) >= 0 ? "+" : "−"}${pctText(d.price_change_1d)} today` : ""}`, kind: win ? "up" : null, plain: true })
  pw.tiles([side(d1, sym1, aiPick === 1), side(d2, sym2, aiPick === 2)], { h: 48 })

  // Metric table: value 1 | metric | value 2, the better side ticked.
  pw.heading("Side by side")
  const colW = CW / 3, size = 10
  const cell = (v, m, x, base, win) => {
    let cx = x
    if (m.signed && isNum(v)) { const dir = dirOf(v); cx += pw.tri(cx, base + 1, dir, pw.C[dir], 6); cx += pw.text(pctText(v), cx, base, size, { bold: win, color: pw.C[dir] }) }
    else cx += pw.text(m.show ? m.show(v) : (v ?? "—"), cx, base, size, { bold: win })
    if (win) pw.tick(cx + 6, base + 1, pw.C.up)
  }
  const head = pw.y, [col1, col2] = columnNames(d1, d2)
  pw.page.drawRectangle({ x: M, y: head - 22, width: CW, height: 22, color: pw.C.bgSub })
  pw.text(col1 || sym1, M + 8, head - 15, 9.5, { bold: true }); pw.text("Metric", M + colW + 8, head - 15, 9.5, { bold: true }); pw.text(col2 || sym2, M + 2 * colW + 8, head - 15, 9.5, { bold: true })
  pw.y = head - 22
  for (const m of COMPARE_METRICS) {
    pw.ensure(22)
    const v1 = m.get(d1), v2 = m.get(d2), b = betterSide(m, v1, v2), base = pw.y - 15
    cell(v1, m, M + 8, base, b === 1)
    pw.text(m.label, M + colW + 8, base, size, { color: pw.C.sub })
    cell(v2, m, M + 2 * colW + 8, base, b === 2)
    pw.page.drawLine({ start: { x: M, y: pw.y - 22 }, end: { x: W - M, y: pw.y - 22 }, thickness: 0.5, color: pw.C.line })
    pw.y -= 22
  }
  pw.gap(12)

  pw.heading(winner ? `AI verdict: ${winner}` : "AI verdict", { size: 14 })
  pw.blocks(verdict)
  pw.note(`AI-generated ${SEBI_NOTE.charAt(0).toLowerCase()}${SEBI_NOTE.slice(1)} Past returns don't predict future returns.`)
  return pw.finish(SEBI_NOTE)
}

// ─── Tax ─────────────────────────────────────────────────────────
export async function taxPdf(r) {
  const form = r.inputs || {}
  const pw = await start({ label: "Tax comparison", title: `Old vs new regime, ${r.financial_year_label} · FinMate AI`, subject: "Income tax regime comparison" })
  const tie = r.old_regime_tax === r.new_regime_tax
  pw.title("Income tax: old vs new regime", `${r.financial_year_label} rules  ·  salaried, below 60`)
  pw.tiles([
    { title: "Best option for you", value: tie ? "Both cost the same" : r.better_regime, kind: "up" },
    { title: "You save in a year", value: inr(r.you_save), kind: r.you_save > 0 ? "up" : null },
    { title: "Effective tax rate", value: `${r.effective_rate}%` },
  ], { h: 48 })

  pw.heading("Tax under each regime")
  pw.table(["Regime", "Tax a year", "Tax a month", "Taxable income"], [
    [`Old regime${!tie && r.better_regime === "Old Regime" ? " (lower)" : ""}`, inr(r.old_regime_tax), inr(r.monthly_old), inr(r.taxable_income_old)],
    [`New regime${!tie && r.better_regime === "New Regime" ? " (lower)" : ""}`, inr(r.new_regime_tax), inr(r.monthly_new), inr(r.taxable_income_new)],
  ])

  pw.heading("What you entered")
  pw.rows([
    ["Annual salary", inr(r.annual_salary)],
    ["80C investments (old regime only)", inr(form.investments_80c)],
    ["Health insurance, 80D (old regime only)", inr(form.insurance_80d)],
    ["HRA exemption (old regime only)", inr(form.hra)],
    ["Old regime deductions used (incl. ₹50,000 standard)", inr(r.deductions_used)],
  ])

  if (r.suggestions?.length) { pw.heading("Ways to save more"); pw.list(r.suggestions, false) }
  pw.note(`Estimates for education only, not tax advice, using ${r.financial_year_label} rules. Check with a tax professional before you file.`)
  return pw.finish("Estimates for education only, not tax advice.")
}
