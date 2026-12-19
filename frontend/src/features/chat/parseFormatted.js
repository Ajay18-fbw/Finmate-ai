// Parses the light formatting AI replies use, into plain data that both the
// on-screen FormattedText and the PDF export render:
// **bold**, `code`, "- " / "• " / "1. " lists, "#" headings, caps titles and "|" tables.

// "Some **bold** and `code`" -> [{ text }, { text, bold: true }, { text }, { text, code: true }]
export function parseInline(text) {
  const out = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0, m
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    const tok = m[0]
    out.push(tok.startsWith("**") ? { text: tok.slice(2, -2), bold: true } : { text: tok.slice(1, -1), code: true })
    last = m.index + tok.length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l)
const isDivider = (l) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("-")
// A short line in capitals ("1. EXECUTIVE SUMMARY", "RISK ASSESSMENT:") is a section title.
const isCapsTitle = (l) => {
  const t = l.replace(/^\s*(\d+[.)]|#{1,6}|[▶►•*-])?\s*/, "").replace(/[*:]/g, "").trim()
  return t.length >= 3 && t.length <= 60 && /[A-Z]/.test(t) && t === t.toUpperCase() && !/^[\d\s.,₹$%|-]+$/.test(t)
}
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim())
const BULLET = /^\s*([-*•])\s+/
const NUMBERED = /^\s*\d+[.)]\s+/

// Blocks, in order:
//   { type: "h", text }                 { type: "p", lines: [text] }
//   { type: "ul", items: [text] }       { type: "ol", start, items: [text] }
//   { type: "table", head: [text], body: [[text]] }
export function parseBlocks(text) {
  const lines = String(text || "").replace(/\r/g, "").split("\n")
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (isTableRow(line)) {
      const rows = []
      while (i < lines.length && isTableRow(lines[i])) { if (!isDivider(lines[i])) rows.push(cells(lines[i])); i++ }
      if (rows.length) blocks.push({ type: "table", head: rows[0], body: rows.slice(1) })
      continue
    }
    if (BULLET.test(line)) {
      const items = []
      while (i < lines.length && BULLET.test(lines[i])) { items.push(lines[i].replace(BULLET, "")); i++ }
      blocks.push({ type: "ul", items })
      continue
    }
    if (isCapsTitle(line)) {
      blocks.push({ type: "h", text: line.replace(/^\s*#{1,6}\s+/, "").replace(/\*\*/g, "") })
      i++; continue
    }
    if (NUMBERED.test(line)) {
      const start = parseInt(line, 10) || 1          // keep the writer's numbering ("2." stays 2)
      const items = []
      while (i < lines.length && NUMBERED.test(lines[i]) && !isCapsTitle(lines[i])) { items.push(lines[i].replace(NUMBERED, "")); i++ }
      blocks.push({ type: "ol", start, items })
      continue
    }
    if (/^\s*#{1,6}\s+/.test(line)) {
      blocks.push({ type: "h", text: line.replace(/^\s*#{1,6}\s+/, "") })
      i++; continue
    }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { i++; continue }
    // Paragraph: consecutive plain lines, keeping single line breaks.
    const para = []
    while (i < lines.length && lines[i].trim() && !isTableRow(lines[i]) && !/^\s*([-*•]|\d+[.)]|#{1,6})\s+/.test(lines[i])
      && (para.length === 0 || !isCapsTitle(lines[i]))) { para.push(lines[i]); i++ }
    blocks.push({ type: "p", lines: para })
  }
  return blocks
}
