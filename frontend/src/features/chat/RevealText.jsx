import { useEffect, useState } from "react"
import { prefersReducedMotion } from "../../hooks/motion"
import { FormattedText } from "./FormattedText"

// Shows a new reply word by word, quickly (the API isn't streaming, so this is
// only the presentation). Screen readers get the whole reply at once.
export function RevealText({ text, onProgress, onDone }) {
  const words = text.split(/(\s+)/)          // keep the spaces and line breaks
  const [count, setCount] = useState(() => (prefersReducedMotion() ? words.length : 0))
  const done = count >= words.length

  useEffect(() => {
    if (done) { onDone?.(); return }
    const step = Math.max(1, Math.ceil(words.length / 140))   // long replies finish in about 2.5 s
    const id = setTimeout(() => { setCount(c => Math.min(words.length, c + step * 2)); onProgress?.() }, 18)
    return () => clearTimeout(id)
  }, [count, done, words.length, onProgress, onDone])

  return (
    <>
      <div aria-hidden={!done || undefined}><FormattedText text={done ? text : words.slice(0, count).join("")} /></div>
      {!done && <span className="sr-only">{text}</span>}
    </>
  )
}
