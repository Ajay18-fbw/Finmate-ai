import { RefreshCw, Sparkles } from "lucide-react"
import { Heatmap } from "../../components/charts/Heatmap"
import { useMarketSummary } from "./useMarketSummary"
import styles from "./MarketSummary.module.css"

const TIME_IST = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })
const SESSION_DAY = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })

const price = (v) => v.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const arrow = (v) => (v >= 0 ? "▲" : "▼")
const pctText = (v) => `${arrow(v)} ${Math.abs(v).toFixed(2)}%`
const ticker = (s) => s.replace(/\.(NS|BO)$/, "")
const updatedAt = (iso) => (iso ? `${TIME_IST.format(new Date(iso))} IST` : "")
const sessionDay = (d) => (d ? SESSION_DAY.format(new Date(`${d}T00:00:00Z`)) : "")

// Five-day line for an index card, drawn from the closes the server sends.
function Spark({ values, up }) {
  if (!values || values.length < 2) return null
  const min = Math.min(...values), span = Math.max(...values) - min || 1
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${34 - ((v - min) / span) * 30}`).join(" ")
  return (
    <svg className={styles.spark} viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={`var(${up ? "--up" : "--down"})`} strokeWidth="2"
        vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

function IndexCard({ ix, onOpen }) {
  const up = ix.change_pct >= 0
  return (
    <button type="button" className={`fm-card is-clickable ${styles.index} ${up ? "glow-up" : "glow-down"}`} onClick={() => onOpen(ix.symbol)}
      aria-label={`${ix.name} at ${price(ix.price)}, ${up ? "up" : "down"} ${Math.abs(ix.change_pct).toFixed(2)}%. Analyse`}>
      <span className={styles.ixName}>{ix.name}</span>
      <b className={`num ${styles.ixPrice}`}>{price(ix.price)}</b>
      <span className={`num ${styles.ixChange} ${up ? "up" : "down"}`}>{arrow(ix.change)} {price(Math.abs(ix.change))} ({Math.abs(ix.change_pct).toFixed(2)}%)</span>
      <Spark values={ix.spark} up={up} />
    </button>
  )
}

function Movers({ title, rows, empty, onOpen }) {
  return (
    <div className={`fm-card ${styles.movers}`}>
      <h3 className={styles.cardTitle}>{title}</h3>
      {rows.length ? (
        <ol className={styles.moverList}>
          {rows.map(r => {
            const up = r.change_pct >= 0
            return (
              <li key={r.symbol}>
                <button type="button" className={styles.mover} onClick={() => onOpen(r.symbol)}
                  aria-label={`${r.name}, ${up ? "up" : "down"} ${Math.abs(r.change_pct).toFixed(2)}%. Analyse`}>
                  <span className={styles.who}><b>{r.name}</b><small className="num">{ticker(r.symbol)}</small></span>
                  <span className={styles.px}>
                    <b className="num">₹{price(r.price)}</b>
                    <small className={`num ${up ? "up" : "down"}`}>{pctText(r.change_pct)}</small>
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      ) : <p className={styles.muted}>{empty}</p>}
    </div>
  )
}

function Skeleton() {
  return (
    <div aria-hidden="true">
      <div className={styles.indices}>{[1, 2, 3].map(i => <div key={i} className={`sk ${styles.skIndex}`} />)}</div>
      <div className={`g2 ${styles.row}`}>
        <div className="fm-card">
          <div className="sk" style={{ height: 18, width: "40%", marginBottom: 16 }} />
          {["100%", "94%", "70%"].map(w => <div key={w} className="sk" style={{ height: 12, width: w, marginBottom: 10 }} />)}
        </div>
        <div className="fm-card"><div className={styles.skTiles}>{Array.from({ length: 7 }, (_, i) => <span key={i} className="sk" />)}</div></div>
      </div>
      <div className={`g2 ${styles.row}`}>
        {[1, 2].map(i => <div key={i} className="fm-card">{[1, 2, 3, 4, 5].map(j => <div key={j} className="sk" style={{ height: 34, marginBottom: 8 }} />)}</div>)}
      </div>
    </div>
  )
}

// Home's "Market today": index cards, AI note, sector heatmap, top gainers and losers.
export function MarketSummary({ onOpen }) {
  const [{ state, data }, retry] = useMarketSummary()
  const open = data?.market?.is_open
  const breadth = data?.breadth

  return (
    <>
      <div className={styles.head}>
        <h2 className="h2">{state === "ok" ? (open ? "Live on NSE today" : `Last session · ${sessionDay(data.as_of)}`) : "Indian markets today"}</h2>
        {state === "ok" && (
          <span className={styles.meta}>
            <span className={open ? "live-dot" : "live-dot off"} aria-hidden="true" />
            {open ? "NSE open" : "NSE closed"}
            {breadth?.total > 0 && <span>· Nifty 50: <span className="up">{breadth.up} up</span>, <span className="down">{breadth.down} down</span></span>}
          </span>
        )}
      </div>

      {state === "loading" && <><span className="sr-only" role="status">Loading the market summary</span><Skeleton /></>}

      {state === "error" && (
        <div className={`fm-card ${styles.error}`} role="status">
          <p>The market summary isn't available right now. The rest of FinMate works as usual.</p>
          <button type="button" className="btn-ghost" onClick={retry}><RefreshCw size={14} aria-hidden="true" /> Try again</button>
        </div>
      )}

      {state === "ok" && (
        <div className="fade-up">
          {data.indices.length > 0 && (
            <div className={styles.indices}>{data.indices.map(ix => <IndexCard key={ix.symbol} ix={ix} onOpen={onOpen} />)}</div>
          )}

          <div className={`g2 ${styles.row}`}>
            <div className={`fm-card ${styles.ai}`}>
              <div className={styles.aiHead}>
                <span className={styles.aiIc} aria-hidden="true"><Sparkles size={16} /></span>
                <h3 className={styles.cardTitle}>AI market note</h3>
                <span className={styles.updated}>Updated {updatedAt(data.updated_at)}</span>
              </div>
              {data.summary
                ? <p className={styles.aiText}>{data.summary.text}</p>
                : data.summary_pending
                  ? <p className={styles.muted} role="status">Writing a short note about the day…</p>
                  : <p className={styles.muted}>{data.summary_error || "The AI note isn't available right now."} The numbers on this page are still current.</p>}
              <p className={styles.note}>Written by AI from the numbers on this page. For education only, not SEBI-registered investment advice.</p>
            </div>

            <div className="fm-card">
              <h3 className={styles.cardTitle}>Sectors</h3>
              {data.sectors.length
                ? <Heatmap even items={data.sectors.map(s => ({ symbol: s.symbol, name: s.name, change: s.change_pct }))} onPick={onOpen} />
                : <p className={styles.muted}>Sector data isn't available right now.</p>}
            </div>
          </div>

          <div className={`g2 ${styles.row}`}>
            <Movers title="Top gainers · Nifty 50" rows={data.gainers} empty="No Nifty 50 stock rose in this session." onOpen={onOpen} />
            <Movers title="Top losers · Nifty 50" rows={data.losers} empty="No Nifty 50 stock fell in this session." onOpen={onOpen} />
          </div>
        </div>
      )}
    </>
  )
}
