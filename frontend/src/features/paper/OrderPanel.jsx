import { useEffect, useId, useRef, useState } from "react"
import axios from "axios"
import { toast } from "sonner"
import { Minus, Plus, Search, ShieldCheck } from "lucide-react"
import { API } from "../../lib/api"
import { ConfirmDialog } from "../../components/ui/ConfirmDialog"
import { SymbolCombobox } from "../../components/ui/SymbolCombobox"
import { INDIAN_SHARE, VIRTUAL_NOTE, dateTime, errorText, money, pctChange, shares, tone } from "./paperUtils"
import styles from "./OrderPanel.module.css"

const QUOTE_DELAY = 300

// Search suggestions, NSE and BSE shares only. A symbol filled by a pick isn't searched again.
function useShareSuggestions(value, picked) {
  const [list, setList] = useState([])
  useEffect(() => {
    if (value === picked.current) return
    const tooShort = value.trim().length < 2
    const t = setTimeout(async () => {
      if (tooShort) { setList([]); return }
      try {
        const r = await axios.get(`${API}/search/${encodeURIComponent(value.trim())}`)
        setList(r.data.results.filter(s => INDIAN_SHARE.test(s.symbol)).slice(0, 6))
      } catch { /* best effort */ }
    }, tooShort ? 0 : 300)
    return () => clearTimeout(t)
  }, [value, picked])
  return [list, setList]
}

// The estimate for one order (GET /paper/quote): price, charges, total and anything blocking it.
function useQuote(symbol, side, qty, version) {
  const key = symbol && qty > 0 ? `${symbol}|${side}|${qty}|${version}` : ""
  const [state, setState] = useState({ key: "", status: "idle", data: null, error: "" })
  useEffect(() => {
    if (!key) return
    let cancelled = false
    const t = setTimeout(() => {
      axios.get(`${API}/paper/quote`, { params: { symbol, side, qty } })
        .then(r => { if (!cancelled) setState({ key, status: "ready", data: r.data, error: "" }) })
        .catch(err => { if (!cancelled) setState({ key, status: "error", data: null, error: errorText(err, "Couldn't get a price. Please try again.") }) })
    }, QUOTE_DELAY)
    return () => { cancelled = true; clearTimeout(t) }
  }, [key, symbol, side, qty])
  if (!key) return { status: "idle", data: null, error: "" }
  return state.key === key ? state : { status: "loading", data: state.data?.symbol === symbol ? state.data : null, error: "" }
}

// Buy/Sell panel. `ticket` ({symbol, side, n}) is the starting share and side: the holdings table's
// Buy and Sell buttons set it, and the page remounts the panel (key={ticket.n}).
export function OrderPanel({ ticket, market, onPlaced }) {
  const qtyId = useId(), reasonId = useId()
  const [side, setSide] = useState(ticket.side)
  const [query, setQuery] = useState(ticket.symbol)
  const [symbol, setSymbol] = useState(ticket.symbol)
  const [qtyText, setQtyText] = useState("1")
  const [version, setVersion] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState("")
  const picked = useRef(ticket.symbol)
  const qtyRef = useRef(null)
  const [suggestions, setSuggestions] = useShareSuggestions(query, picked)

  // A Buy or Sell button in the holdings table opens a fresh panel (the page changes its key)
  // and moves focus to the quantity.
  useEffect(() => {
    if (ticket.n > 0) qtyRef.current?.focus()
  }, [ticket.n])

  const qty = /^\d+$/.test(qtyText) ? Number(qtyText) : 0
  const quote = useQuote(symbol, side, qty, version)
  const q = quote.data

  const pick = (s) => { picked.current = s.symbol; setQuery(s.symbol); setSymbol(s.symbol); setSuggestions([]); setError("") }
  const onSearch = (e) => {
    e.preventDefault()
    const typed = query.trim().toUpperCase()
    if (INDIAN_SHARE.test(typed)) pick({ symbol: typed })
    else if (suggestions[0]) pick(suggestions[0])
    else setError("Pick a share from the list, or type an NSE or BSE symbol such as RELIANCE.NS.")
  }
  const step = (d) => setQtyText(String(Math.max(1, qty + d)))

  const marketClosed = market && !market.open
  const reason = !symbol ? "Pick a share to see its price and charges."
    : !qty ? "Enter a quantity of 1 share or more."
    : quote.status === "error" ? quote.error
    : q?.problem ? q.problem
    : marketClosed ? market.message
    : ""
  const ready = quote.status === "ready" && !reason

  async function place() {
    setPlacing(true)
    try {
      const r = await axios.post(`${API}/paper/order`, { symbol, side, qty })
      const o = r.data.order
      toast.success(`${o.side === "BUY" ? "Bought" : "Sold"} ${shares(o.qty)} of ${o.symbol} at ${money(o.price)}`)
      setConfirming(false)
      setQtyText("1")
      setVersion(v => v + 1)
      onPlaced()
    } catch (err) {
      const text = errorText(err, "The order didn't go through. Please try again.")
      setConfirming(false)
      setError(text)
      setVersion(v => v + 1)
      toast.error(text)
    } finally {
      setPlacing(false)
    }
  }

  const verb = side === "BUY" ? "Buy" : "Sell"
  return (
    <section className={`fm-card ${styles.panel}`} aria-labelledby="order-title">
      <div className={styles.head}>
        <h2 id="order-title" className={styles.title}>Place an order</h2>
        <div className={`seg ${styles.sides}`} role="group" aria-label="Order side">
          {["BUY", "SELL"].map(s => (
            <button key={s} type="button" aria-pressed={side === s} className={side === s ? styles[s.toLowerCase()] : ""}
              onClick={() => { setSide(s); setError("") }}>{s === "BUY" ? "Buy" : "Sell"}</button>
          ))}
        </div>
      </div>

      <form role="search" onSubmit={onSearch}>
        <SymbolCombobox id="paper-symbol" label="Share to trade (NSE or BSE)" className={styles.search} value={query}
          onChange={v => { setQuery(v); if (v.trim().toUpperCase() !== symbol) setSymbol("") }}
          suggestions={suggestions} onPick={pick} inputClassName={styles.searchInput}
          placeholder="Search a share, e.g. ITC or TCS.NS" icon={<Search size={16} className={styles.searchIcon} aria-hidden="true" />} />
      </form>

      {symbol && (
        <div className={styles.quote} aria-live="polite">
          {q ? (
            <>
              <div className={styles.quoteName}><b>{q.name}</b><span className="fm-tag">{q.symbol}</span></div>
              <div className={styles.quotePrice}>
                <span className="num">{money(q.price)}</span>
                {q.change_pct !== null && <span className={`num ${tone(q.change_pct)}`}>{pctChange(q.change_pct)}</span>}
              </div>
              {q.at && <div className={styles.quoteAt}>Price at {dateTime(q.at)} IST, from Yahoo Finance</div>}
            </>
          ) : quote.status === "error" ? null : (
            <div className={styles.quoteLoading}><span className="sk" style={{ width: "60%", height: 16 }} /><span className="sk" style={{ width: "35%", height: 22 }} /></div>
          )}
        </div>
      )}

      <div className={styles.qtyRow}>
        <label htmlFor={qtyId} className={styles.qtyLabel}>Quantity</label>
        <div className={styles.qtyBox}>
          <button type="button" className="icon-btn" onClick={() => step(-1)} disabled={qty <= 1} aria-label="One share fewer"><Minus size={16} /></button>
          <input id={qtyId} ref={qtyRef} className={`fm-input num ${styles.qty}`} inputMode="numeric" autoComplete="off"
            value={qtyText} onChange={e => setQtyText(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
            aria-invalid={!qty} aria-describedby={reasonId} />
          <button type="button" className="icon-btn" onClick={() => step(1)} aria-label="One share more"><Plus size={16} /></button>
        </div>
        {q && q.max_qty > 0 && (
          <button type="button" className={styles.max} onClick={() => setQtyText(String(q.max_qty))}>
            {side === "BUY" ? `Max ${q.max_qty.toLocaleString("en-IN")}` : `All ${q.max_qty.toLocaleString("en-IN")}`}
          </button>
        )}
      </div>

      {q && qty > 0 && (
        <dl className={styles.sums}>
          <div><dt>Order value</dt><dd className="num">{money(q.value)}</dd></div>
          <div>
            <dt>
              <details className={styles.charges}>
                <summary>Charges (estimate)</summary>
                <ul>
                  {q.charges.items.map(i => (
                    <li key={i.key}><span>{i.label}<small>{i.rule}</small></span><span className="num">{money(i.amount)}</span></li>
                  ))}
                </ul>
              </details>
            </dt>
            <dd className="num">{money(q.charges.total)}</dd>
          </div>
          <div className={styles.total}><dt>{side === "BUY" ? "You pay" : "You get"}</dt><dd className="num">{money(q.total)}</dd></div>
          <div className={styles.small}><dt>Cash available</dt><dd className="num">{money(q.cash)}</dd></div>
          {side === "SELL" && <div className={styles.small}><dt>You own</dt><dd className="num">{shares(q.held)}</dd></div>}
        </dl>
      )}

      {error && <div className="fm-alert" role="alert">{error}</div>}
      <p id={reasonId} className={reason && symbol ? `fm-alert warn ${styles.reason}` : "sr-only"}>{reason}</p>

      <button type="button" className={`fm-btn ${styles.review}`} disabled={!ready} onClick={() => { setError(""); setConfirming(true) }}>
        Review {verb.toLowerCase()} order
      </button>
      <p className={styles.virtual}><ShieldCheck size={14} aria-hidden="true" /> {VIRTUAL_NOTE}</p>

      <ConfirmDialog open={confirming} busy={placing} title={q ? `${verb} ${shares(qty)} of ${q.symbol}?` : ""}
        confirmLabel={placing ? "Placing…" : `Place ${verb.toLowerCase()} order`} onConfirm={place} onCancel={() => setConfirming(false)}>
        {q && (
          <>
            <dl className={styles.confirmSums}>
              <div><dt>Price now</dt><dd className="num">{money(q.price)}</dd></div>
              <div><dt>Order value</dt><dd className="num">{money(q.value)}</dd></div>
              <div><dt>Charges (estimate)</dt><dd className="num">{money(q.charges.total)}</dd></div>
              <div><dt>{side === "BUY" ? "You pay" : "You get"}</dt><dd className="num">{money(q.total)}</dd></div>
            </dl>
            <p>This is a market order: it fills at the price when you confirm, which may differ slightly from the price above.</p>
            <p className={styles.confirmNote}><ShieldCheck size={14} aria-hidden="true" /> {VIRTUAL_NOTE}</p>
          </>
        )}
      </ConfirmDialog>
    </section>
  )
}
