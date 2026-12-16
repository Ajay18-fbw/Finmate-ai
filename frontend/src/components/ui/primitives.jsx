import { useState } from "react"

// ─── Shared primitives ───────────────────────────────────────────
export function Card({ children, style, onClick, className = "" }) {
  // Glass surface; colours, radius and hover live in theme/base.css (.fm-card).
  return (
    <div onClick={onClick} className={`fm-card${onClick ? " is-clickable" : ""} ${className}`.trim()} style={style}>
      {children}
    </div>
  )
}

export function SLabel({ children, T }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 10 }}>{children}</div>
}

export function Badge({ children, color, bg, border, T }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20,
      color: color || T.textSub, background: bg || T.bgSub,
      border: `1px solid ${border || T.border}`
    }}>{children}</span>
  )
}

export function Btn({ children, onClick, loading, full, style, type = "button" }) {
  // Gradient primary button (theme/base.css .fm-btn); `style` can still override.
  return (
    <button type={type} onClick={onClick} disabled={loading} aria-busy={loading || undefined}
      className="fm-btn" style={{ width: full ? "100%" : undefined, ...style }}>
      {loading ? <ThinkDots /> : children}
    </button>
  )
}

export function ThinkDots({ label }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      {label && <span style={{ fontSize: 12 }}>{label}</span>}
      {[0, 0.15, 0.3].map((d, i) => (
        <span key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: "#fff", display: "inline-block", animation: `bounce3 1s ${d}s ease infinite` }} />
      ))}
    </span>
  )
}

export function FInput({ value, onChange, onKeyDown, placeholder, type = "text", T, style }) {
  const [foc, setFoc] = useState(false)
  return (
    <input type={type} value={value} onChange={onChange} onKeyDown={onKeyDown} placeholder={placeholder}
      onFocus={() => setFoc(true)} onBlur={() => setFoc(false)}
      style={{
        width: "100%", padding: "10px 14px", fontSize: 13,
        border: `1px solid ${foc ? T.accent : T.borderEm}`,
        boxShadow: foc ? "var(--ring)" : "none",
        borderRadius: 10, background: T.bg, color: T.text, outline: "none",
        transition: "border-color 0.15s, box-shadow 0.15s",
        ...style
      }}
    />
  )
}

export function DataRow({ label, value, color, T }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: `1px solid ${T.border}` }}>
      <span style={{ fontSize: 12, color: T.textSub }}>{label}</span>
      <span style={{ fontSize: 12, fontWeight: 500, color: color || T.text, fontFamily: T.mono }}>{value || "—"}</span>
    </div>
  )
}

export function Skeleton({ h, T, style }) {
  return (
    <div style={{
      height: h || 20, borderRadius: 8,
      background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`,
      backgroundSize: "600px 100%",
      animation: "shimmer 1.4s ease infinite",
      ...style
    }} />
  )
}
