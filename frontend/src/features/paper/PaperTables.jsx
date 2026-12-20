import { useState } from "react"
import { Link } from "react-router"
import { EmptyState } from "../../components/ui/EmptyState"
import { change, dateTime, dayWord, money, pctChange, qtyNumber, tone, unitPrice } from "./paperUtils"
import styles from "./PaperTables.module.css"

// "0.0015 BTC" or "10": a coin or currency code is shown, "share" and "unit" are left out.
const withCode = (qty, unit) => `${qtyNumber(qty)}${unit === "share" || unit === "unit" ? "" : ` ${unit}`}`

// Holdings: one row per asset owned. On phones each row becomes a small card (data-label).
// Prices in other currencies show in that currency, with the rupee price below.
export function Holdings({ holdings, onTrade }) {
  if (!holdings.length) {
    return (
      <EmptyState icon="🌱" title="No holdings yet">
        Search for a share, a coin, a currency or gold in the order panel and buy some to start. Your virtual ₹10 lakh is waiting.
      </EmptyState>
    )
  }
  return (
    <div className={styles.wrap}>
      <table className={styles.table}>
        <caption className="sr-only">Your holdings, valued at the latest prices</caption>
        <thead>
          <tr>
            <th scope="col">Asset</th><th scope="col">Qty · avg price</th><th scope="col">Price</th>
            <th scope="col">Value · day</th><th scope="col">P&amp;L</th><th scope="col"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {holdings.map(h => (
            <tr key={h.symbol}>
              <th scope="row" className={styles.share}>
                <Link to={`/stocks/${encodeURIComponent(h.symbol)}`} className={styles.sym}>{h.symbol}</Link>
                <span className={styles.name}>{h.tag} · {h.name}</span>
              </th>
              <td data-label="Qty" className="num">
                {withCode(h.qty, h.unit)}
                <small>avg {h.currency === "INR" ? unitPrice(h.avg_price) : unitPrice(h.avg_native, h.currency)}</small>
              </td>
              <td data-label="Price" className="num">
                {h.currency === "INR" || !h.price_ok ? unitPrice(h.price) : unitPrice(h.native_price, h.currency)}
                {!h.price_ok && <span className={styles.stale} title="The live price isn't available: this is the last price you paid."> *<span className="sr-only"> (last price paid, live price unavailable)</span></span>}
                {h.currency !== "INR" && h.price_ok && <small>{unitPrice(h.price)}</small>}
              </td>
              <td data-label="Value" className="num">{money(h.value)}<small className={tone(h.day_change)}>{change(h.day_change)} {dayWord(h.session_date)}</small></td>
              <td data-label="P&L" className={`num ${tone(h.pnl)}`}>{change(h.pnl)}<small>{pctChange(h.pnl_pct)}</small></td>
              <td className={styles.actions}>
                <button type="button" className={styles.buy} onClick={() => onTrade(h.symbol, "BUY")} aria-label={`Buy more ${h.symbol}`}>Buy</button>
                <button type="button" className={styles.sell} onClick={() => onTrade(h.symbol, "SELL", Math.min(1, h.qty))} aria-label={`Sell ${h.symbol}`}>Sell</button>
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
                {o.after_hours && <span className={styles.after} title="Placed while the market was closed: filled at the last price">After hours</span>}
              </th>
              <td data-label="Qty" className="num">{withCode(o.qty, o.unit)}</td>
              <td data-label="Price" className="num">{unitPrice(o.price, o.currency)}</td>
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
