import { useEffect, useMemo, useRef, useState } from "react"
import { CandlestickSeries, ColorType, CrosshairMode, createChart } from "lightweight-charts"
import { currencySymbol, fmtPrice as price } from "../../lib/format"
import styles from "./PriceChart.module.css"

// TradingView Lightweight Charts candlestick chart (drag, zoom, crosshair).
// Loaded lazily (React.lazy) so the library is only fetched with a chart.
// Colours come from the theme tokens and follow theme changes.

const BASE = 946684800                      // 2000-01-01 UTC; only HH:MM is shown
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const hhmm = (t) => { const d = new Date(t * 1000); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` }
// The smallest step on the price scale: 0.01, or finer for a small price (about 5 digits of it).
const priceStep = (v) => {
  const precision = v >= 10 || !(v > 0) ? 2 : Math.max(4, 4 - Math.floor(Math.log10(v)))
  return { type: "price", precision, minMove: Number((10 ** -precision).toFixed(precision)) }
}

// The backend sends "HH:MM" labels; turn them into rising timestamps (rolling over midnight).
function toCandles({ labels = [], open = [], high = [], low = [], close = [] }) {
  let day = 0, prev = -1
  const out = []
  close.forEach((c, i) => {
    if (![open[i], high[i], low[i], c].every(Number.isFinite)) return
    const [h, m] = String(labels[i] || "").split(":").map(Number)
    let t = ((h || 0) * 60 + (m || 0)) * 60 + day
    if (t <= prev) { day += 86400; t += 86400 }
    prev = t
    out.push({ time: BASE + t, open: open[i], high: high[i], low: low[i], close: c })
  })
  return out
}

function themeOptions() {
  const grid = cssVar("--chart-grid")
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: cssVar("--chart-text"), fontFamily: cssVar("--font") },
    grid: { vertLines: { color: grid }, horzLines: { color: grid } },
    crosshair: { mode: CrosshairMode.Normal, vertLine: { color: cssVar("--border-em") }, horzLine: { color: cssVar("--border-em") } },
  }
}
const seriesColors = () => {
  const up = cssVar("--up"), down = cssVar("--down")
  return { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false }
}

export default function PriceChart({ data, currency }) {
  const box = useRef(null)
  const candles = useMemo(() => toCandles(data || {}), [data])
  const [hover, setHover] = useState(null)              // candle under the crosshair

  useEffect(() => {
    const el = box.current
    if (!el || candles.length < 2) return
    const chart = createChart(el, {
      autoSize: true,
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, tickMarkFormatter: hhmm },
      localization: { timeFormatter: hhmm, priceFormatter: price },
      ...themeOptions(),
    })
    const series = chart.addSeries(CandlestickSeries, { ...seriesColors(), priceFormat: priceStep(candles.at(-1).close) })
    series.setData(candles)
    chart.timeScale().fitContent()
    chart.subscribeCrosshairMove(p => {
      const d = p.time ? p.seriesData.get(series) : null
      setHover(d ? { ...d, time: p.time } : null)
    })
    // Follow light/dark changes.
    const mo = new MutationObserver(() => { chart.applyOptions(themeOptions()); series.applyOptions(seriesColors()) })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
    // Few candles: keep them spread across the full width when the box resizes.
    let raf = 0
    const ro = new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => chart.timeScale().fitContent()) })
    ro.observe(el)
    return () => { cancelAnimationFrame(raf); ro.disconnect(); mo.disconnect(); chart.remove() }
  }, [candles])

  if (candles.length < 2) return <p className={styles.empty}>Chart data isn't available for this asset right now.</p>

  const first = candles[0], last = candles[candles.length - 1]
  const c = hover || last
  const chg = ((c.close - c.open) / c.open) * 100
  const cur = currencySymbol(currency)
  const hi = Math.max(...candles.map(k => k.high)), lo = Math.min(...candles.map(k => k.low))
  const move = ((last.close - first.open) / first.open) * 100

  return (
    <div>
      <div className={styles.legend} aria-hidden="true">
        <span className={styles.time}>{hhmm(c.time)}</span>
        {[["O", c.open], ["H", c.high], ["L", c.low], ["C", c.close]].map(([k, v]) => (
          <span key={k}><span className={styles.k}>{k}</span> <span className="num">{price(v)}</span></span>
        ))}
        <span className={`num ${chg >= 0 ? styles.up : styles.down}`}>{chg >= 0 ? "▲" : "▼"} {Math.abs(chg).toFixed(2)}%</span>
      </div>
      <div ref={box} className={styles.chart} />
      <p className="sr-only">
        Price over the last hour in {candles.length} five-minute candles, from {hhmm(first.time)} to {hhmm(last.time)}:
        opened at {cur}{price(first.open)}, high {cur}{price(hi)}, low {cur}{price(lo)}, latest {cur}{price(last.close)},
        {move >= 0 ? " up " : " down "}{Math.abs(move).toFixed(2)}%.
      </p>
    </div>
  )
}
