// ─── SIP PAGE ─────────────────────────────────────────────────────
export function DonutChart({ invested, returns, T }) {
  const total = (invested || 0) + (returns || 0); if (!total) return null
  const r = 46, cx = 58, cy = 58, circ = 2 * Math.PI * r
  const dash = circ * (invested / total)
  return (
    <svg width={116} height={116} viewBox="0 0 116 116">
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.bgTer} strokeWidth={13} />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.green} strokeWidth={13}
        strokeDasharray={`${circ - dash} ${dash}`} strokeLinecap="butt"
        transform={`rotate(-90 ${cx} ${cy})`} />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.accent} strokeWidth={13}
        strokeDasharray={`${dash} ${circ - dash}`} strokeLinecap="butt"
        transform={`rotate(-90 ${cx} ${cy})`} />
      <text x={cx} y={cy - 5} textAnchor="middle" fontSize={9} fill={T.textTer} fontFamily="Inter,sans-serif">returns</text>
      <text x={cx} y={cy + 10} textAnchor="middle" fontSize={13} fontWeight={600} fill={T.green} fontFamily="JetBrains Mono,monospace">
        {Math.round((returns / total) * 100)}%
      </text>
    </svg>
  )
}
