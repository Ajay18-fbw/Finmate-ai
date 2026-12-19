import { Fragment } from "react"

// Light, safe formatting for AI replies: **bold**, `code`, "- " / "• " / "1. "
// lists, "#"-headings and "|"-tables. Builds React elements only (no raw HTML),
// so nothing in a reply can inject markup.
function inline(text, keyBase) {
  const out = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0, m, i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    out.push(tok.startsWith("**")
      ? <strong key={`${keyBase}-${i++}`}>{tok.slice(2, -2)}</strong>
      : <code key={`${keyBase}-${i++}`}>{tok.slice(1, -1)}</code>)
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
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

export function FormattedText({ text }) {
  const lines = String(text || "").replace(/\r/g, "").split("\n")
  const blocks = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }

    if (isTableRow(line)) {
      const rows = []
      while (i < lines.length && isTableRow(lines[i])) { if (!isDivider(lines[i])) rows.push(cells(lines[i])); i++ }
      const [head, ...body] = rows
      blocks.push(
        <div className="md-table" key={`t${i}`}><table>
          <thead><tr>{head.map((c, j) => <th key={j}>{inline(c, `h${i}${j}`)}</th>)}</tr></thead>
          <tbody>{body.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c, `c${i}${k}${j}`)}</td>)}</tr>)}</tbody>
        </table></div>)
      continue
    }
    if (/^\s*([-*•])\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*([-*•])\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*([-*•])\s+/, "")); i++ }
      blocks.push(<ul key={`u${i}`}>{items.map((t, j) => <li key={j}>{inline(t, `u${i}${j}`)}</li>)}</ul>)
      continue
    }
    if (isCapsTitle(line)) {
      blocks.push(<p className="md-h" key={`h${i}`}>{inline(line.replace(/^\s*#{1,6}\s+/, "").replace(/\*\*/g, ""), `hh${i}`)}</p>)
      i++; continue
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const start = parseInt(line, 10) || 1          // keep the writer's numbering ("2." stays 2)
      const items = []
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i]) && !isCapsTitle(lines[i])) { items.push(lines[i].replace(/^\s*\d+[.)]\s+/, "")); i++ }
      blocks.push(<ol key={`o${i}`} start={start}>{items.map((t, j) => <li key={j}>{inline(t, `o${i}${j}`)}</li>)}</ol>)
      continue
    }
    if (/^\s*#{1,6}\s+/.test(line)) {
      blocks.push(<p className="md-h" key={`h${i}`}>{inline(line.replace(/^\s*#{1,6}\s+/, ""), `hh${i}`)}</p>)
      i++; continue
    }
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) { i++; continue }
    // Paragraph: consecutive plain lines, keeping single line breaks.
    const para = []
    while (i < lines.length && lines[i].trim() && !isTableRow(lines[i]) && !/^\s*([-*•]|\d+[.)]|#{1,6})\s+/.test(lines[i])
      && (para.length === 0 || !isCapsTitle(lines[i]))) { para.push(lines[i]); i++ }
    blocks.push(<p key={`p${i}`}>{para.map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l, `p${i}${j}`)}</Fragment>)}</p>)
  }
  return <>{blocks}</>
}
