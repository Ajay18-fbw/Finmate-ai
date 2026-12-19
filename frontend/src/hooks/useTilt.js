import { useEffect, useRef } from "react"
import { hasFinePointer, prefersReducedMotion } from "./motion"

// 3D tilt toward the cursor with a light that follows it (the demo's .tilt cards).
// Off on touch screens and with reduced motion. Returns a ref for the element;
// add the `tilt` class and a <span className="shine" /> child for the light.
export function useTilt(strength = 14) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el || !hasFinePointer() || prefersReducedMotion()) return
    const move = (e) => {
      const r = el.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height
      el.style.transform = `perspective(800px) rotateX(${(0.5 - y) * strength}deg) rotateY(${(x - 0.5) * strength}deg) translateY(-4px)`
      el.style.setProperty("--mx", `${x * 100}%`)
      el.style.setProperty("--my", `${y * 100}%`)
    }
    const leave = () => { el.style.transform = "" }
    el.addEventListener("mousemove", move)
    el.addEventListener("mouseleave", leave)
    return () => { el.removeEventListener("mousemove", move); el.removeEventListener("mouseleave", leave) }
  }, [strength])
  return ref
}
