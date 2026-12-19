import { useEffect, useId, useState } from "react"
import { isNum } from "../../lib/format"
import styles from "./RsiGauge.module.css"

// Half-circle RSI gauge with a needle that swings into place (the demo's gauge).
// 0-30 oversold (green end), 70-100 overbought (red end). The zone is also
// written out, so colour is never the only signal.
export function RsiGauge({ value }) {
  const id = useId()
  const ok = isNum(value)
  const v = ok ? Math.max(0, Math.min(100, Number(value))) : 50
  const zone = !ok ? null : v < 30 ? ["Oversold", "up"] : v > 70 ? ["Overbought", "down"] : ["Neutral", "warn"]
  const [angle, setAngle] = useState(-90)
  useEffect(() => {
    const r = requestAnimationFrame(() => setAngle(-90 + (v / 100) * 180))
    return () => cancelAnimationFrame(r)
  }, [v])

  return (
    <div className={styles.wrap} role="img" aria-label={ok ? `RSI ${v.toFixed(1)}, ${zone[0].toLowerCase()}` : "RSI not available"}>
      <svg viewBox="0 0 220 130" className={styles.svg} aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" x2="1">
            <stop offset="0" style={{ stopColor: "var(--up)" }} />
            <stop offset="0.5" style={{ stopColor: "var(--warn)" }} />
            <stop offset="1" style={{ stopColor: "var(--down)" }} />
          </linearGradient>
        </defs>
        <path d="M20 115 A90 90 0 0 1 200 115" fill="none" stroke="var(--glass-b)" strokeWidth="16" strokeLinecap="round" />
        <path d="M20 115 A90 90 0 0 1 200 115" fill="none" stroke={`url(#${id})`} strokeWidth="16" strokeLinecap="round" opacity={ok ? 0.9 : 0.25} />
        {ok && <line x1="110" y1="115" x2="110" y2="40" className={styles.needle} style={{ transform: `rotate(${angle}deg)` }} />}
        <circle cx="110" cy="115" r="9" fill="var(--text)" />
        <text x="16" y="129" className={styles.tick}>0</text>
        <text x="186" y="129" className={styles.tick}>100</text>
      </svg>
      <div className={`num ${styles.value}`}>{ok ? v.toFixed(1) : "—"}</div>
      {zone && <span className={`pill ${zone[1]}`}>{zone[0]}</span>}
    </div>
  )
}
