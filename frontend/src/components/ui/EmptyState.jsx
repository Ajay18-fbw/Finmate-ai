import styles from "./EmptyState.module.css"

// Friendly empty state with a floating illustration (the demo's .empty).
export function EmptyState({ icon = "✨", title, children, action }) {
  return (
    <div className={styles.empty}>
      <div className={styles.ill} aria-hidden="true">{icon}</div>
      <h3 className={styles.title}>{title}</h3>
      {children && <p className={styles.text}>{children}</p>}
      {action}
    </div>
  )
}
