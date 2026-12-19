// The FinMate mark and wordmark, for screens outside the app shell (sign-in).
export function LogoLockup({ size = 44 }) {
  return (
    <div style={{ display: "inline-flex", alignItems: "center", gap: 12 }}>
      <span aria-hidden="true" style={{
        width: size, height: size, borderRadius: size * 0.3, display: "grid", placeItems: "center",
        background: "var(--grad)", color: "var(--on-grad)", fontWeight: 800, fontSize: size * 0.45,
        boxShadow: "0 8px 24px -6px var(--a2)",
      }}>₹</span>
      <span style={{ fontWeight: 800, fontSize: size * 0.5, letterSpacing: "-0.02em", color: "var(--text)" }}>
        FinMate <span className="grad-text">AI</span>
      </span>
    </div>
  )
}
