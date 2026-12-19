import { useTilt } from "../../hooks/useTilt"
import styles from "./ChoiceCard.module.css"

// A radio option drawn as a 3D tilt card; a real radio input keeps arrow keys
// and screen readers working. `c` is the glow colour when chosen.
export function ChoiceCard({ name, value, checked, onChange, icon, label, desc, c }) {
  const ref = useTilt(8)
  return (
    <label ref={ref} className={`tilt ${styles.choice} ${checked ? styles.checked : ""}`} style={{ "--c": c }}>
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange(value)} className={styles.radio} />
      <span className="shine" aria-hidden="true" />
      <span className={styles.icon} aria-hidden="true">{icon}</span>
      <span>
        <span className={styles.label}>{label}</span>
        <span className={styles.desc}>{desc}</span>
      </span>
    </label>
  )
}
