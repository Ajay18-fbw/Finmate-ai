import { useEffect, useId, useRef } from "react"
import { AlertTriangle } from "lucide-react"
import styles from "./ConfirmDialog.module.css"

// Glass confirmation dialog in place of window.confirm().
// Uses the native <dialog> so focus stays inside, Escape cancels, and focus
// returns to the button that opened it.
export function ConfirmDialog({ open, title, children, confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false, busy = false, onConfirm, onCancel }) {
  const ref = useRef(null)
  const titleId = useId()
  const bodyId = useId()

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={ref} className={styles.dialog} role="alertdialog" aria-labelledby={titleId} aria-describedby={bodyId}
      onCancel={e => { e.preventDefault(); if (!busy) onCancel() }}
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) onCancel() }}>
      <div className={styles.panel}>
        <div className={danger ? `${styles.icon} ${styles.danger}` : styles.icon} aria-hidden="true"><AlertTriangle size={20} /></div>
        <h2 id={titleId} className={styles.title}>{title}</h2>
        <div id={bodyId} className={styles.body}>{children}</div>
        <div className={styles.actions}>
          {/* Cancel first and focused by default: the safe choice. */}
          <button type="button" className={styles.cancel} onClick={onCancel} disabled={busy} autoFocus>{cancelLabel}</button>
          <button type="button" className={danger ? `${styles.confirm} ${styles.confirmDanger}` : styles.confirm} onClick={onConfirm} disabled={busy} aria-busy={busy}>
            {busy ? "Working…" : confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
