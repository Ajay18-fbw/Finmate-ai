import { VERDICT_CLASS, currencySymbol, fmtPrice, isNum } from "../../lib/format"
import styles from "./ShareCard.module.css"

// The 1080×1080 image made by "Share". Rendered off-screen, then captured.
export function ShareCard({ d, verdict, levels, ref }) {
  const cur = currencySymbol(d.currency)
  const chg = parseFloat(d.price_change_1d)
  const up = chg >= 0
  const date = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })
  return (
    <div ref={ref} className={styles.card}>
      <i className={styles.glow1} /><i className={styles.glow2} />
      <header className={styles.top}>
        <span className={styles.logo}>₹</span>
        <b className={styles.brand}>FinMate AI</b>
        <span className={styles.date}>{date}</span>
      </header>

      <div className={styles.body}>
        <div className={styles.meta}>
          <span className={styles.sym}>{d.symbol}</span>
          {d.market_status?.market && <span>{d.market_status.market}</span>}
        </div>
        <h1 className={styles.name}>{d.name}</h1>
        <div className={styles.priceRow}>
          <span className={styles.price}>{cur}{fmtPrice(d.current_price)}</span>
          {isNum(d.price_change_1d) && <span className={`${styles.chg} ${up ? styles.up : styles.down}`}>{up ? "▲" : "▼"} {Math.abs(chg).toFixed(2)}% today</span>}
        </div>
        {verdict && <span className={`${styles.verdict} ${styles[VERDICT_CLASS[verdict.k]]}`}>▶ {verdict.text}</span>}
      </div>

      {levels.length > 0 && (
        <div className={styles.levels}>
          {levels.map(l => (
            <div key={l.key} className={`${styles.level} ${styles[l.key]}`}>
              <small>{l.title}</small>
              <b>{cur}{fmtPrice(l.low)}{l.high ? `–${fmtPrice(l.high)}` : ""}</b>
            </div>
          ))}
        </div>
      )}

      <footer className={styles.foot}>AI stock report · For education only, not SEBI-registered investment advice.</footer>
    </div>
  )
}
