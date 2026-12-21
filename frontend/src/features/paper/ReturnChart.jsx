import { useEffect, useMemo, useRef, useState } from "react"
import { ColorType, CrosshairMode, LineSeries, LineStyle, createChart } from "lightweight-charts"
import { shortDay } from "./paperUtils"
import styles from "./ReturnChart.module.css"

// Return since the start (%) for the account and the Nifty 50, one point per trading day.
// Loaded lazily, like the price chart, so the chart library is fetched only when needed.
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const pct = (v) => `${v > 0 ? "+" : ""}${Number(v).toFixed(2)}%`

function themeOptions() {
  const grid = cssVar("--chart-grid")
  return {
    layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: cssVar("--chart-text"), fontFamily: cssVar("--font") },
    grid: { vertLines: { color: grid }, horzLines: { color: grid } },
    crosshair: { mode: CrosshairMode.Magnet, vertLine: { color: cssVar("--border-em") }, horzLine: { color: cssVar("--border-em") } },
  }
}
const colors = () => ({ you: cssVar("--a1"), nifty: cssVar("--sub") })

export default function ReturnChart({ points }) {
  const box = useRef(null)
  const [hover, setHover] = useState(null)
  const you = useMemo(() => points.map(p => ({ time: p.date, value: p.return_pct })), [points])
  const nifty = useMemo(() => points.map(p => ({ time: p.date, value: p.nifty_pct })), [points])

  useEffect(() => {
    const el = box.current
    if (!el) return
    const chart = createChart(el, {
      autoSize: true,
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
      localization: { priceFormatter: pct },
      handleScroll: false, handleScale: false,
      ...themeOptions(),
    })
    const c = colors()
    const niftySeries = chart.addSeries(LineSeries, { color: c.nifty, lineWidth: 2, lineStyle: LineStyle.Dashed, priceLineVisible: false, lastValueVisible: false })
    const youSeries = chart.addSeries(LineSeries, { color: c.you, lineWidth: 3, priceLineVisible: false })
    niftySeries.setData(nifty)
    youSeries.setData(you)
    youSeries.createPriceLine({ price: 0, color: cssVar("--border-em"), lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false })
    chart.timeScale().fitContent()
    chart.subscribeCrosshairMove(p => {
      if (!p.time) { setHover(null); return }
      setHover({ date: p.time, you: p.seriesData.get(youSeries)?.value, nifty: p.seriesData.get(niftySeries)?.value })
    })
    const mo = new MutationObserver(() => {
      const k = colors()
      chart.applyOptions(themeOptions()); youSeries.applyOptions({ color: k.you }); niftySeries.applyOptions({ color: k.nifty })
    })
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
    return () => { mo.disconnect(); chart.remove() }
  }, [you, nifty])

  const last = points[points.length - 1]
  const shown = hover || { date: last.date, you: last.return_pct, nifty: last.nifty_pct }
  const ahead = last.return_pct - last.nifty_pct
  return (
    <div>
      <div className={styles.legend} aria-hidden="true">
        <span className={styles.day}>{shortDay(shown.date)}</span>
        <span><i className={styles.you} /> You <b className="num">{shown.you === undefined ? "—" : pct(shown.you)}</b></span>
        <span><i className={styles.nifty} /> Nifty 50 <b className="num">{shown.nifty === undefined ? "—" : pct(shown.nifty)}</b></span>
      </div>
      <div ref={box} className={styles.chart} />
      <p className="sr-only">
        From {shortDay(points[0].date)} to {shortDay(last.date)}, your account returned {pct(last.return_pct)} and the Nifty 50 {pct(last.nifty_pct)},
        so you are {Math.abs(ahead).toFixed(2)} percentage points {ahead >= 0 ? "ahead of" : "behind"} the index.
      </p>
    </div>
  )
}
