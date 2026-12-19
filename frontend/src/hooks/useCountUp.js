import { useEffect, useRef, useState } from "react"
import { prefersReducedMotion } from "./motion"

// Animates a number from its previous value to `target` with an ease-out curve
// (the demo's counters). Jumps straight there when motion is reduced.
export function useCountUp(target, duration = 1600) {
  const to = Number.isFinite(target) ? target : 0
  const [value, setValue] = useState(prefersReducedMotion() ? to : 0)
  const from = useRef(value)

  useEffect(() => {
    const start = from.current
    if (prefersReducedMotion() || start === to || duration <= 0) {
      const id = requestAnimationFrame(() => { from.current = to; setValue(to) })
      return () => cancelAnimationFrame(id)
    }
    const t0 = performance.now()
    let id
    const step = (now) => {
      const k = Math.min(1, (now - t0) / duration)
      const v = start + (to - start) * (1 - Math.pow(1 - k, 3))
      from.current = v
      setValue(v)
      if (k < 1) id = requestAnimationFrame(step)
    }
    id = requestAnimationFrame(step)
    return () => cancelAnimationFrame(id)
  }, [to, duration])

  return value
}
