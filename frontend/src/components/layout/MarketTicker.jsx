import styles from "./MarketTicker.module.css"

const INDICES = new Set(["NIFTY 50", "SENSEX"])   // index points, not rupees

function Row({ s, flash }) {
  const up = s.val >= 0
  return (
    <span className={styles.item}>
      <span className={styles.name}>{s.name}</span>
      {s.price ? (
        <span className={`num ${styles.price} ${flash === "up" ? styles.flashUp : flash === "down" ? styles.flashDown : ""}`}>
          {INDICES.has(s.name) ? "" : "₹"}{s.price.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
        </span>
      ) : null}
      <span className={`num ${styles.chg} ${up ? styles.up : styles.down}`}>
        {up ? "▲" : "▼"} {Math.abs(s.val).toFixed(2)}%
      </span>
    </span>
  )
}

// ─── Market Ticker ────────────────────────────────────────────────
// Scrolls endlessly; pauses on hover or keyboard focus. Prices flash on change.
export function MarketTicker({ stocks, flash }) {
  if (!stocks.length) return <div className={styles.row}><div className={styles.loading}>Loading market data…</div></div>
  return (
    <div className={styles.row} role="region" aria-label="Market prices" tabIndex={0}>
      <div className={styles.track}>
        <span className={styles.set}>{stocks.map(s => <Row key={s.name} s={s} flash={flash[s.name]} />)}</span>
        <span className={styles.set} aria-hidden="true">{stocks.map(s => <Row key={s.name} s={s} flash={flash[s.name]} />)}</span>
      </div>
    </div>
  )
}
