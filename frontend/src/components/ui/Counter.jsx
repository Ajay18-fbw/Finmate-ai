import { useCountUp } from "../../hooks/useCountUp"

// A number that counts up to `value`. `format` turns the number into text
// (e.g. inr). Screen readers get the final value, not every frame.
export function Counter({ value, format = (v) => Math.round(v).toLocaleString("en-IN"), duration, className = "" }) {
  const shown = useCountUp(value, duration)
  return (
    <span className={`num ${className}`.trim()}>
      <span aria-hidden="true">{format(shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  )
}
