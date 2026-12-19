import { useEffect, useRef, useState } from "react"

// Fade-and-rise when the element scrolls into view (the demo's .reveal).
// Returns [ref, visible]: put the ref on the element and add the "in" class when
// visible. Kept in React state so re-renders never drop it. Reduced motion
// shows it at once (base.css).
export function useReveal() {
  const ref = useRef(null)
  const [visible, setVisible] = useState(() => typeof window === "undefined" || !("IntersectionObserver" in window))
  useEffect(() => {
    const el = ref.current
    if (!el || visible) return
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setVisible(true); io.disconnect() }
    }, { threshold: 0.08 })
    io.observe(el)
    return () => io.disconnect()
  }, [visible])
  return [ref, visible]
}
