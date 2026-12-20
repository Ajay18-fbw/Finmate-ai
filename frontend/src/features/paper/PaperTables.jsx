import { useState } from "react"
import { Link } from "react-router"
import { EmptyState } from "../../components/ui/EmptyState"
import { change, dateTime, money, pctChange, tone } from "./paperUtils"
import styles from "./PaperTables.module.css"

// Holdings: one row per share owned. On phones each row becomes a small card (data-label).
// dayWord: "today", or "on Fri" when the latest session was an earlier day.
export function Holdings({ holdings, onTrade, dayWord = "today" }) {
  if (!holdings.length) {
    return (
      <EmptyState icon="🌱" title="No holdings yet">
        Search for a share in the order panel and buy a few to start. Your virtual ₹10 lakh is waiting.
      </EmptyState>
    )
  }
  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <caption className="sr-only">Your holdings, valued at the latest prices</caption>
        <thead>
          <tr>
            <th scope="col">Share</th><th scope="col">Qty · avg price</th><th scope="col">Price</th>
            <th scope="col">Value · today</th><th scope="col">P&amp;L</th><th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {holdings.map(h => (
            <tr key={h.symbol}>
              <th scope="row" className={styles.share}>
                <Link to={`/stocks/${encodeURIComponent(h.symbol)}`} className={styles.sym}>{h.symbol}</Link>
                <span className={styles.name}>{h.name}</span>
              </th>
              <td data-label="Qty" className="num">{h.qty.toLocaleString("en-IN")}<small>avg {money(h.avg_price)}</small></td>
              <td data-label="Price" className="num">
                {money(h.price)}
                {!h.price_ok && <span className={styles.stale} title="The live price isn't available: this is the last price you paid."> *<span className="sr-only"> (last price paid, live price unavailable)</span></span>}
              </td>
              <td data-label="Value" className="num">{money(h.value)}<small className={tone(h.day_change)}>{change(h.day_change)} {dayWord}</small></td>
              <td data-label="P&L" className={`num ${tone(h.pnl)}`}>{change(h.pnl)}<small>{pctChange(h.pnl_pct)}</small></td>
              <td className={styles.actions}>
                <button type="button" className={styles.buy} onClick={() => onTrade(h.symbol, "BUY")} aria-label={`Buy more ${h.symbol}`}>Buy</button>
                <button type="button" className={styles.sell} onClick={() => onTrade(h.symbol, "SELL")} aria-label={`Sell ${h.symbol}`}>Sell</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {holdings.some(h => !h.price_ok) && <p className={styles.foot}>* Live price unavailable: valued at the last price you paid.</p>}
    </div>
  )
}

const SHOWN = 10

// Every order, newest first.
export function OrderHistory({ orders }) {
  const [all, setAll] = useState(false)
  if (!orders.length) return <p className={styles.none}>No orders yet. Your buys and sells will be listed here.</p>
  const shown = all ? orders : orders.slice(0, SHOWN)
  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <caption className="sr-only">Your orders, newest first</caption>
        <thead>
          <tr>
            <th scope="col">When</th><th scope="col">Order</th><th scope="col">Qty</th><th scope="col">Price</th>
            <th scope="col">Charges</th><th scope="col">Total</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(o => (
            <tr key={o.id}>
              <td data-label="When" className={styles.when}>{dateTime(o.created_at)}</td>
              <th scope="row" className={styles.share}>
                <span className={`${styles.side} ${o.side === "BUY" ? styles.sideBuy : styles.sideSell}`}>{o.side === "BUY" ? "Buy" : "Sell"}</span>
                <span className={styles.sym}>{o.symbol}</span>
              </th>
              <td data-label="Qty" className="num">{o.qty.toLocaleString("en-IN")}</td>
              <td data-label="Price" className="num">{money(o.price)}</td>
              <td data-label="Charges" className="num">{money(o.charges)}</td>
              <td data-label="Total" className="num">{o.side === "BUY" ? "−" : "+"}{money(o.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {orders.length > SHOWN && (
        <button type="button" className={`btn-ghost ${styles.more}`} onClick={() => setAll(a => !a)} aria-expanded={all}>
          {all ? "Show fewer orders" : `Show all ${orders.length} orders`}
        </button>
      )}
    </div>
  )
}
