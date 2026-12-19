import { useEffect, useState } from "react"
import { prefersReducedMotion } from "../../hooks/motion"

// Progress ring that fills up when it appears (the demo's goal rings).
const C = 2 * Math.PI * 42
export function Ring({ pct = 0, color = "var(--a1)", size = 96, label, children }) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0))
  const [shown, setShown] = useState(prefersReducedMotion() ? p : 0)
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(p))
    return () => cancelAnimationFrame(id)
  }, [p])
  return (
    <div style={{ position: "relative", width: size, height: size }} role="img" aria-label={label ?? `${Math.round(p)}%`}>
      <svg viewBox="0 0 100 100" width={size} height={size} style={{ transform: "rotate(-90deg)" }} aria-hidden="true">
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--glass-b)" strokeWidth="10" />
        <circle cx="50" cy="50" r="42" fill="none" stroke={color} strokeWidth="10" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - shown / 100)}
          style={{ transition: "stroke-dashoffset 1.6s cubic-bezier(.2,.8,.2,1)" }} />
      </svg>
      <div aria-hidden="true" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>{children}</div>
    </div>
  )
}
