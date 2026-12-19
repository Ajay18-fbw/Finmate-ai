import styles from "./Coin3D.module.css"

// Spinning 3D rupee coin with two floating glass cards (the demo's hero stage).
// cards: [{ label, value, tone: "up" | "down" | undefined }]
export function Coin3D({ cards = [] }) {
  return (
    <div className={styles.stage}>
      <div className={styles.coin} aria-hidden="true">
        <div className={styles.edge} />
        <div className={`${styles.face} ${styles.front}`}>₹</div>
        <div className={`${styles.face} ${styles.back}`}>₹</div>
      </div>
      {cards.slice(0, 2).map((c, i) => (
        <div key={i} className={`fm-card ${styles.float} ${i ? styles.fc2 : styles.fc1}`}>
          {c.label}
          <b className={`num ${c.tone === "up" ? styles.up : c.tone === "down" ? styles.down : ""}`}>{c.value}</b>
        </div>
      ))}
    </div>
  )
}
