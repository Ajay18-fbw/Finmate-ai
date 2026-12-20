import { useEffect, useId, useRef } from "react"
import { ExternalLink, X } from "lucide-react"
import { inr } from "../../lib/format"
import { EDU_NOTE, TYPES, canAnalyse, longDate, money, shortDate } from "./calendarUtils"
import styles from "./EventDialog.module.css"

// Details of one calendar event, in a native <dialog>: focus stays inside, Escape or a
// click outside closes it, and focus goes back to the event that opened it.
export function EventDialog({ event, onClose, onAnalyse }) {
  const ref = useRef(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (event && !d.open) d.showModal()
    if (!event && d.open) d.close()
  }, [event])

  const e = event
  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={titleId}
      onCancel={ev => { ev.preventDefault(); onClose() }}
      onMouseDown={ev => { if (ev.target === ev.currentTarget) onClose() }}>
      {e && (
        <div className={styles.panel} style={{ "--c": TYPES[e.type].color }}>
          <div className={styles.top}>
            <span className={styles.type}>{TYPES[e.type].label}</span>
            {e.watchlist && <span className={styles.watch}>★ On your watchlist</span>}
            <button type="button" className={`icon-btn ${styles.close}`} onClick={onClose} aria-label="Close"><X size={18} /></button>
          </div>
          <h2 id={titleId} className={styles.title}>{e.name}</h2>
          <p className={styles.sub}>{e.title}{e.symbol ? <> · <span className="num">{e.symbol}</span></> : null}</p>

          <dl className={styles.facts}>
            <Fact label={e.type === "dividend" ? "Ex-dividend date" : "Date"}>
              {e.details?.between ? `Expected between ${shortDate(e.details.between[0])} and ${shortDate(e.details.between[1])}` : longDate(e.date)}
            </Fact>
            {e.type === "results" && <ResultsFacts d={e.details} />}
            {e.type === "dividend" && <DividendFacts d={e.details} />}
            {e.type === "split" && <Fact label="Ratio">{e.details.ratio}</Fact>}
            {e.type === "ipo" && <IpoFacts d={e.details} />}
          </dl>

          <p className={styles.note}>{NOTES[e.type]}</p>
          {(e.type === "results" || e.type === "ipo") && <p className={styles.edu}>{EDU_NOTE}</p>}

          <div className={styles.actions}>
            {e.type === "ipo" && e.details.source && (
              <a className={`btn-ghost ${styles.source}`} href={e.details.source} target="_blank" rel="noopener noreferrer">
                Source <ExternalLink size={14} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
            {canAnalyse(e) && <button type="button" className="fm-btn" onClick={() => onAnalyse(e.symbol)}>Analyse {e.symbol}</button>}
          </div>
        </div>
      )}
    </dialog>
  )
}

const NOTES = {
  results: "Results dates come from Yahoo Finance and can move. The company's stock exchange filing has the confirmed date.",
  dividend: "You need to own the shares before the ex-dividend date to get the dividend. Amounts are per share, from Yahoo Finance.",
  split: "Yahoo Finance lists bonus issues as splits, so this may be a bonus issue. Past prices are adjusted for it.",
  ipo: "IPO details are added to FinMate by hand and can change. Read the offer document (RHP) before you apply.",
}

function Fact({ label, children }) {
  return <div className={styles.fact}><dt>{label}</dt><dd>{children}</dd></div>
}

function ResultsFacts({ d }) {
  const eps = d.eps_estimate
  if (!eps) return null
  const range = eps.low != null && eps.high != null ? ` (range ${money(eps.low, eps.currency)} to ${money(eps.high, eps.currency)})` : ""
  return <Fact label="Analysts' EPS estimate">{money(eps.avg, eps.currency)} a share{range}</Fact>
}

function DividendFacts({ d }) {
  return (
    <>
      <Fact label="Amount">{d.amount != null ? `${money(d.amount, d.currency)} a share` : "Not on Yahoo Finance yet"}</Fact>
      {d.pay_date && <Fact label="Paid on">{longDate(d.pay_date)}</Fact>}
    </>
  )
}

function IpoFacts({ d }) {
  const band = d.price_band
  return (
    <>
      <Fact label="Apply">{shortDate(d.open)} to {shortDate(d.close)}</Fact>
      {d.allotment && <Fact label="Allotment">{shortDate(d.allotment)}</Fact>}
      <Fact label="Listing">{d.listing ? `${shortDate(d.listing)}${d.exchanges?.length ? ` on ${d.exchanges.join(" and ")}` : ""}` : "Not added yet"}</Fact>
      <Fact label="Price band">{band ? `${money(band[0], "INR")} to ${money(band[1], "INR")} a share` : "Not added yet"}</Fact>
      <Fact label="Lot size">{d.lot_size ? `${d.lot_size} shares` : "Not added yet"}</Fact>
      {d.min_investment && <Fact label="Minimum to apply">{inr(d.min_investment)} (one lot at the top of the band)</Fact>}
      {d.issue_size_cr && <Fact label="Issue size">{money(d.issue_size_cr, "INR")} crore</Fact>}
      <Fact label="Board">{d.board}</Fact>
    </>
  )
}
