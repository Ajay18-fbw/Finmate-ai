import { Fragment } from "react"
import { parseBlocks, parseInline } from "./parseFormatted"

// Light, safe formatting for AI replies (see parseFormatted.js). Builds React
// elements only (no raw HTML), so nothing in a reply can inject markup.
function Inline({ text }) {
  return parseInline(text).map((r, i) => r.bold ? <strong key={i}>{r.text}</strong> : r.code ? <code key={i}>{r.text}</code> : <Fragment key={i}>{r.text}</Fragment>)
}

export function FormattedText({ text }) {
  return parseBlocks(text).map((b, i) => {
    switch (b.type) {
      case "table": return (
        <div className="md-table" key={i}><table>
          <thead><tr>{b.head.map((c, j) => <th key={j}><Inline text={c} /></th>)}</tr></thead>
          <tbody>{b.body.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}><Inline text={c} /></td>)}</tr>)}</tbody>
        </table></div>)
      case "ul": return <ul key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ul>
      case "ol": return <ol key={i} start={b.start}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ol>
      case "h":  return <p className="md-h" key={i}><Inline text={b.text} /></p>
      default:   return <p key={i}>{b.lines.map((l, j) => <Fragment key={j}>{j > 0 && <br />}<Inline text={l} /></Fragment>)}</p>
    }
  })
}
