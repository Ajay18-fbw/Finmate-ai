import { useState, useRef } from "react"
import { clrVal } from "../../lib/format"

// ─── ENHANCED Candlestick Chart ───────────────────────────────────
export function CandlestickChart({ chartData, T }) {
  const { labels = [], open = [], high = [], low = [], close = [] } = chartData || {}
  const [hoverIdx, setHoverIdx] = useState(null)
  const svgRef = useRef(null)

  if (!close || close.length < 2) return (
    <div style={{ padding: 24, textAlign: "center", color: T.textTer, fontSize: 12 }}>Chart data unavailable</div>
  )

  const W = 560, H = 160, padT = 16, padB = 24, padL = 52, padR = 12
  const allVals = [...high, ...low]
  const minV = Math.min(...allVals), maxV = Math.max(...allVals), range = maxV - minV || 1
  const n = close.length
  const slot = (W - padL - padR) / n
  const cw = Math.min(slot * 0.55, 18)
  const y = v => padT + ((maxV - v) / range) * (H - padT - padB)
  const x = i => padL + i * slot + slot / 2

  // Y axis labels
  const yTicks = 4
  const yLabels = Array.from({ length: yTicks + 1 }, (_, i) => {
    const val = minV + (range * i) / yTicks
    return { val: val.toFixed(val > 1000 ? 0 : 2), y: y(val) }
  })

  const handleMouseMove = (e) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const mouseX = (e.clientX - rect.left) * (W / rect.width)
    const idx = Math.round((mouseX - padL) / slot)
    if (idx >= 0 && idx < n) setHoverIdx(idx)
    else setHoverIdx(null)
  }

  const hi = hoverIdx !== null ? hoverIdx : null

  return (
    <div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 160, cursor: "crosshair" }}
        preserveAspectRatio="none"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}>

        {/* Grid lines */}
        {yLabels.map((l, i) => (
          <line key={i} x1={padL} y1={l.y} x2={W - padR} y2={l.y} stroke={T.chartGrid} strokeWidth="1" />
        ))}

        {/* Y axis labels */}
        {yLabels.map((l, i) => (
          <text key={i} x={padL - 6} y={l.y + 4} textAnchor="end" fontSize={9} fill={T.chartText} fontFamily={T.mono}>{l.val}</text>
        ))}

        {/* Candles */}
        {close.map((_, i) => {
          const isUp = close[i] >= open[i]
          const color = isUp ? T.green : T.red
          const cx = x(i)
          const bT = y(Math.max(open[i], close[i]))
          const bB = y(Math.min(open[i], close[i]))
          const isHov = hi === i
          return (
            <g key={i} opacity={hi !== null && !isHov ? 0.4 : 1} style={{ transition: "opacity 0.1s" }}>
              <line x1={cx} y1={y(high[i])} x2={cx} y2={y(low[i])} stroke={color} strokeWidth={isHov ? 2 : 1.5} />
              <rect x={cx - cw / 2} y={bT} width={cw} height={Math.max(bB - bT, 1.5)}
                fill={isUp ? color : color} stroke={color} strokeWidth="0.5"
                rx="1" opacity={isHov ? 1 : 0.85}
              />
              {isHov && <line x1={cx} y1={padT} x2={cx} y2={H - padB} stroke={T.accent} strokeWidth="1" strokeDasharray="3 3" />}
            </g>
          )
        })}

        {/* X axis labels */}
        {[0, Math.floor(n / 2), n - 1].map(i => (
          <text key={i} x={x(i)} y={H - 4} textAnchor="middle" fontSize={9} fill={T.chartText} fontFamily={T.mono}>{labels[i]}</text>
        ))}
      </svg>

      {/* Hover tooltip */}
      {hi !== null && (
        <div className="fade-in" style={{
          background: T.bgSub, border: `1px solid ${T.borderEm}`, borderRadius: 8,
          padding: "8px 12px", marginTop: 6, display: "flex", gap: 16, flexWrap: "wrap"
        }}>
          <span style={{ fontSize: 11, color: T.textSub }}>🕐 {labels[hi]}</span>
          {[["O", open[hi]], ["H", high[hi]], ["L", low[hi]], ["C", close[hi]]].map(([k, v]) => (
            <span key={k} style={{ fontSize: 11, fontFamily: T.mono }}>
              <span style={{ color: T.textTer }}>{k}: </span>
              <span style={{ color: k === "C" ? clrVal(close[hi] - open[hi], T) : T.text, fontWeight: 500 }}>{v?.toFixed(2)}</span>
            </span>
          ))}
          <span style={{ fontSize: 11, color: close[hi] >= open[hi] ? T.green : T.red, fontWeight: 600 }}>
            {close[hi] >= open[hi] ? "▲" : "▼"} {Math.abs(((close[hi] - open[hi]) / open[hi]) * 100).toFixed(2)}%
          </span>
        </div>
      )}

      <div style={{ display: "flex", gap: 14, justifyContent: "center", marginTop: 8 }}>
        {[["Bullish", T.green], ["Bearish", T.red]].map(([l, c]) => (
          <span key={l} style={{ fontSize: 10, color: c, display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ width: 8, height: 8, background: c, borderRadius: 1, display: "inline-block" }} /> {l}
          </span>
        ))}
      </div>
    </div>
  )
}
