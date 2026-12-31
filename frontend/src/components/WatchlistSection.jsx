import { useNavigate } from "react-router"
import { toast } from "sonner"
import { X } from "lucide-react"
import { EmptyState } from "./ui/EmptyState"
import { TYPES, shortDate } from "../features/calendar/calendarUtils"
import { fmtPrice } from "../lib/format"
import styles from "./WatchlistSection.module.css"

// ─── WATCHLIST (Home) ─────────────────────────────────────────────
// prices/loading come from useWatchlistPrices, shared with the Home stat cards.
// nextEvents: {symbol: the stock's next calendar event}, shown under its name.
export function WatchlistSection({ watchlist, setWatchlist, prices, loading, nextEvents = {} }) {
  const navigate = useNavigate()

  const remove = (w) => {
    setWatchlist(prev => prev.filter(x => x.symbol !== w.symbol))
    toast(`Removed ${w.symbol} from your watchlist`, {
      action: { label: "Undo", onClick: () => setWatchlist(prev => prev.some(x => x.symbol === w.symbol) ? prev : [...prev, w]) },
    })
  }

  if (!watchlist.length) {
    return (
      <div className="fm-card">
        <EmptyState icon="⭐" title="Start your watchlist"
          action={<button className="fm-btn" onClick={() => navigate("/stocks")}>Find a stock</button>}>
          Track the stocks you care about. Tap ☆ on any stock report to add it here.
        </EmptyState>
      </div>
    )
  }

  return (
    <div className="fm-card">
      <div className={styles.head}>
        <h3 className={styles.title}>Watchlist</h3>
        <span className={styles.meta}>{watchlist.length} {watchlist.length === 1 ? "stock" : "stocks"} · refreshes every minute</span>
      </div>
      <ul className={styles.list}>
        {watchlist.map(w => {
          const p = prices[w.symbol]
          const up = p && p.change >= 0
          const next = nextEvents[w.symbol]
          const nextText = next && `${next.type === "results" ? "Results" : next.type === "dividend" ? "Ex-dividend" : TYPES[next.type].label} ${shortDate(next.date)}`
          return (
            <li key={w.symbol} className={styles.row}>
              <button type="button" className={styles.main} onClick={() => navigate(`/stocks/${encodeURIComponent(w.symbol)}`)}
                aria-label={`Analyse ${w.name || w.symbol}${nextText ? `. Next: ${nextText}` : ""}`}>
                <span className={styles.avatar} aria-hidden="true">{(w.name || w.symbol).charAt(0)}</span>
                <span className={styles.names}>
                  <span className={styles.name}>{w.name || w.symbol}</span>
                  <span className={styles.sym}>{w.symbol}
                    {nextText && <span className={styles.next} style={{ "--c": TYPES[next.type].color }}>{nextText}</span>}
                  </span>
                </span>
              </button>
              <span className={styles.price}>
                {p?.price != null ? (
                  <>
                    <span className="num">{p.currency === "USD" ? "$" : "₹"}{fmtPrice(p.price)}</span>
                    <span className={`num ${up ? styles.up : styles.down}`}>{up ? "▲" : "▼"} {Math.abs(p.change).toFixed(2)}%</span>
                  </>
                ) : loading ? <span className={`sk ${styles.sk}`} aria-label="Loading price" /> : <span className={styles.sym}>No price</span>}
              </span>
              <button type="button" className={styles.remove} onClick={() => remove(w)} aria-label={`Remove ${w.symbol} from watchlist`} title="Remove">
                <X size={16} />
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
