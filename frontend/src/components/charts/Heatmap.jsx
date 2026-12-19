import styles from "./Heatmap.module.css"

// Market heatmap: one tile per stock, tinted green/red by today's move.
// items: [{ symbol, name, change }]. Text stays in the theme's text colour so it
// keeps its contrast; the tint strength shows the size of the move.
// even: same-size tiles (no big first tile), for short lists such as sectors.
export function Heatmap({ items, onPick, even = false }) {
  return (
    <ul className={even ? `${styles.heat} ${styles.even}` : styles.heat}>
      {items.map((it, i) => {
        const up = it.change >= 0
        const strength = Math.round(14 + Math.min(1, Math.abs(it.change) / 4) * 31)   // 14% – 45% tint
        return (
          <li key={it.symbol} className={i === 0 && !even ? styles.big : undefined}>
            <button type="button" className={styles.tile} onClick={() => onPick?.(it.symbol)}
              style={{ background: `color-mix(in srgb, var(${up ? "--up" : "--down"}) ${strength}%, transparent)` }}
              aria-label={`${it.name}: ${up ? "up" : "down"} ${Math.abs(it.change).toFixed(2)}% today. Analyse`}>
              <span className={styles.name}>{it.name}</span>
              <span className={`num ${styles.chg} ${up ? styles.up : styles.down}`}>{up ? "▲" : "▼"} {Math.abs(it.change).toFixed(2)}%</span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
