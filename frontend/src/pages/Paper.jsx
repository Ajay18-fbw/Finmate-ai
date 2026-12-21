import { Suspense, lazy, useEffect, useState } from "react"
import { useSearchParams } from "react-router"
import { toast } from "sonner"
import axios from "axios"
import { RotateCcw, ShieldCheck } from "lucide-react"
import { API } from "../lib/api"
import { Counter } from "../components/ui/Counter"
import { ConfirmDialog } from "../components/ui/ConfirmDialog"
import { EmptyState } from "../components/ui/EmptyState"
import { CoachCard } from "../features/paper/CoachCard"
import { OrderPanel } from "../features/paper/OrderPanel"
import { Holdings, OrderHistory } from "../features/paper/PaperTables"
import { usePaper } from "../features/paper/usePaper"
import { TRADABLE, VIRTUAL_NOTE, change, errorText, longDay, money, pctChange, shortDay, todayIst, tone } from "../features/paper/paperUtils"
import styles from "./Paper.module.css"

const ReturnChart = lazy(() => import("../features/paper/ReturnChart"))

function MarketLine({ market }) {
  if (!market) return null
  return (
    <p className={styles.market}>
      <span className={market.open ? "live-dot" : "live-dot off"} aria-hidden="true" />
      {market.message}
      {!market.open && <span className={styles.marketHint}> You can still trade: when a market is closed, orders fill at its last price.</span>}
    </p>
  )
}

// The day's change covers each market's latest session: "today", "on Fri, 18 Dec", or, when the
// markets held last traded on different days, "since each market's last close".
function dayLabel(a) {
  const days = [...new Set(a.holdings.map(h => h.session_date).filter(Boolean))]
  if (days.length > 1) return "since each market's last close"
  const day = days[0] ?? a.session_date
  return day === todayIst() ? "today" : `on ${shortDay(day)}`
}

function ValueCard({ a, onReset }) {
  return (
    <section className={`fm-card ${styles.value}`} aria-labelledby="value-title">
      <div className={styles.valueHead}>
        <h2 id="value-title" className={styles.cardLabel}>Portfolio value</h2>
        <button type="button" className={`btn-ghost ${styles.reset}`} onClick={onReset}><RotateCcw size={14} aria-hidden="true" /> Start over</button>
      </div>
      <Counter value={a.total_value} format={money} className={styles.total} />
      <p className={`num ${styles.day} ${tone(a.day_change)}`}>
        {change(a.day_change, a.day_change_pct)} <span className={styles.dayLabel}>{dayLabel(a)}</span>
      </p>
      <dl className={styles.stats}>
        <div><dt>Cash available</dt><dd className="num">{money(a.cash)}</dd></div>
        <div><dt>Invested</dt><dd className="num">{money(a.invested)}</dd></div>
        <div>
          <dt>Total P&amp;L</dt>
          <dd className={`num ${tone(a.total_pnl)}`}>{change(a.total_pnl)}<small>{pctChange(a.return_pct)} since start</small></dd>
        </div>
        <div><dt>Charges paid</dt><dd className="num">{money(a.charges_paid)}</dd></div>
      </dl>
      <p className={styles.started}>Started {longDay(a.started_at)} with {money(a.starting_cash)} of virtual money.</p>
    </section>
  )
}

function Performance({ perf }) {
  const p = perf.data
  let body
  if (perf.status === "loading") body = <div className="sk" style={{ height: 240 }} />
  else if (perf.status === "error" || p?.status === "unavailable") {
    body = <p className={styles.muted}>The comparison with the Nifty 50 isn't available right now. Please try again later.</p>
  } else if (p.points.length < 2) {
    body = <p className={styles.muted}>Your chart starts after your first trading day. It compares your return with the Nifty 50 from the day you started.</p>
  } else {
    body = (
      <Suspense fallback={<div className="sk" style={{ height: 240 }} />}>
        <ReturnChart points={p.points} />
      </Suspense>
    )
  }
  return (
    <section className={`fm-card ${styles.chartCard}`} aria-labelledby="perf-title">
      <h2 id="perf-title" className={styles.cardTitle}>You vs the Nifty 50</h2>
      <p className={styles.cardSub}>Return since you started, at each day's closing prices.{p?.partial ? " Some closing prices were missing, so those days use the last price you paid." : ""}</p>
      {body}
    </section>
  )
}

export function PaperPage() {
  const [params] = useSearchParams()
  const start = (params.get("symbol") || "").toUpperCase()
  const { account, orders, perf, refresh, retry, setAccountData } = usePaper()
  const [ticket, setTicket] = useState({ symbol: TRADABLE.test(start) ? start : "", side: "BUY", n: 0 })
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)

  useEffect(() => { window.scrollTo(0, 0) }, [])

  const trade = (symbol, side, qty) => setTicket(t => ({ symbol, side, qty, n: t.n + 1 }))

  async function reset() {
    setResetting(true)
    try {
      const r = await axios.post(`${API}/paper/reset`)
      setAccountData(r.data)
      refresh()
      toast.success("Started over with ₹10,00,000 of virtual money")
      setResetOpen(false)
    } catch (err) {
      toast.error(errorText(err, "Couldn't start over. Please try again."))
    } finally {
      setResetting(false)
    }
  }

  const a = account.data
  return (
    <div className="page">
      <div className="label">Practice</div>
      <h1 className="h2">Paper trading</h1>
      <p className="lead">Practise with ₹10 lakh of virtual money: Indian and world shares, crypto, forex and commodities, at real prices and at any time. See how orders, charges, currencies and profit and loss work before you risk anything.</p>
      <p className={styles.virtual} role="note"><ShieldCheck size={15} aria-hidden="true" /> {VIRTUAL_NOTE}</p>

      {account.status === "error" && !a ? (
        <EmptyState icon="📉" title="Your practice account didn't load"
          action={<button type="button" className="fm-btn" onClick={retry}>Try again</button>}>
          {errorText(account.error, "Please try again in a moment.")}
        </EmptyState>
      ) : (
        <>
          <MarketLine market={a?.market} />
          <div className={styles.layout}>
            <div className={styles.main}>
              <div className={styles.valueSlot}>
                {a ? <ValueCard a={a} onReset={() => setResetOpen(true)} /> : <div className={`sk ${styles.valueSk}`} />}
              </div>
              <section className={`fm-card ${styles.holdings}`} aria-labelledby="holdings-title">
                <h2 id="holdings-title" className={styles.cardTitle}>Holdings</h2>
                {a ? <Holdings holdings={a.holdings} onTrade={trade} /> : <div className="sk" style={{ height: 120 }} />}
                {a && !a.prices_ok && <p className={styles.muted}>Some live prices couldn't be updated.</p>}
              </section>
              <div className={styles.perfSlot}><Performance perf={perf} /></div>
              <section className={`fm-card ${styles.orders}`} aria-labelledby="orders-title">
                <h2 id="orders-title" className={styles.cardTitle}>Order history</h2>
                {orders.status === "loading" ? <div className="sk" style={{ height: 80 }} />
                  : orders.status === "error" ? <p className={styles.muted}>Your orders couldn't be loaded. Refresh the page to try again.</p>
                  : <OrderHistory orders={orders.data} />}
              </section>
              <div className={styles.coachSlot}><CoachCard key={a?.started_at} orderCount={a?.order_count ?? 0} /></div>
            </div>
            <aside className={styles.side} aria-label="Order panel">
              <OrderPanel key={ticket.n} ticket={ticket} onPlaced={refresh} />
            </aside>
          </div>

          <p className={styles.foot}>
            How it works: every order is a market order at Yahoo Finance's latest price, and you can place one at any time.
            When a market is closed, the order fills at its last price and is marked "after hours"; a real order would wait
            for the market to open. Prices in other currencies are converted to rupees at the live exchange rate. Charges are
            rough estimates for each kind of asset, shown in the order panel: for Indian shares, brokerage of 0.1% up to ₹20,
            STT, exchange and SEBI fees, stamp duty on buys, a ₹20 DP charge on sells and GST; for world shares, brokerage and
            about 1% for currency conversion; for crypto, an exchange fee; for forex, the spread. Real charges differ. {VIRTUAL_NOTE}
          </p>
        </>
      )}

      <ConfirmDialog open={resetOpen} danger busy={resetting} title="Start over with ₹10,00,000?"
        confirmLabel={resetting ? "Starting over…" : "Start over"} onConfirm={reset} onCancel={() => setResetOpen(false)}>
        This deletes your {a?.order_count ? `${a.order_count} ${a.order_count === 1 ? "order" : "orders"} and ` : ""}holdings and puts your
        virtual cash back to ₹10,00,000. Your performance chart starts again from today. This can't be undone.
      </ConfirmDialog>
    </div>
  )
}
