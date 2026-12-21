import { useEffect, useId, useRef, useState } from "react"
import axios from "axios"
import { toast } from "sonner"
import { Minus, Plus, Search, ShieldCheck } from "lucide-react"
import { API } from "../../lib/api"
import { ConfirmDialog } from "../../components/ui/ConfirmDialog"
import { SymbolCombobox } from "../../components/ui/SymbolCombobox"
import { TYPE_TAG, VIRTUAL_NOTE, dateTime, errorText, money, pctChange, qtyNumber, quantity, tone, unitPrice } from "./paperUtils"
import styles from "./OrderPanel.module.css"

const QUOTE_DELAY = 300
const QTY_PATTERN = /^\d+(\.\d+)?$/

// Search suggestions: anything tradable (indices and options left out), labelled by kind.
// A symbol filled by a pick isn't searched again.
function useSuggestions(value, picked) {
  const [list, setList] = useState([])
  useEffect(() => {
    if (value === picked.current) return
    const tooShort = value.trim().length < 2
    const t = setTimeout(async () => {
      if (tooShort) { setList([]); return }
      try {
        const r = await axios.get(`${API}/search/${encodeURIComponent(value.trim())}`)
        setList(r.data.results
          .filter(s => !s.symbol.startsWith("^") && s.type !== "INDEX" && s.type !== "OPTION")
          .slice(0, 6)
          .map(s => ({ ...s, exchange: TYPE_TAG[s.type] || s.exchange })))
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

// Keeps what is typed in the quantity box a plain number: digits, one point, at most `decimals` places.
function tidyQty(text, decimals) {
  const [whole, ...rest] = text.replace(/[^\d.]/g, "").split(".")
  if (!rest.length || decimals === 0) return whole.slice(0, 10)
  return `${whole.slice(0, 10)}.${rest.join("").slice(0, decimals)}`
}

// A quantity as the input shows it: 0.0015, never 1.5e-3.
const plainQty = (n) => Number(n).toFixed(8).replace(/\.?0+$/, "")

// Buy/Sell panel. `ticket` ({symbol, side, qty, n}) is the starting symbol, side and quantity: the
// holdings table's Buy and Sell buttons set it, and the page remounts the panel (key={ticket.n}).
export function OrderPanel({ ticket, onPlaced }) {
  const qtyId = useId(), reasonId = useId()
  const [side, setSide] = useState(ticket.side)
  const [query, setQuery] = useState(ticket.symbol)
  const [symbol, setSymbol] = useState(ticket.symbol)
  const [qtyText, setQtyText] = useState(() => (ticket.qty > 0 ? plainQty(ticket.qty) : "1"))
  const [version, setVersion] = useState(0)
  const [confirming, setConfirming] = useState(false)
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState("")
  const picked = useRef(ticket.symbol)
  const qtyRef = useRef(null)
  const [suggestions, setSuggestions] = useSuggestions(query, picked)

  // A Buy or Sell button in the holdings table opens a fresh panel (the page changes its key)
  // and moves focus to the quantity.
  useEffect(() => {
    if (ticket.n > 0) qtyRef.current?.focus()
  }, [ticket.n])

  const qty = QTY_PATTERN.test(qtyText) ? Number(qtyText) : 0
  const quote = useQuote(symbol, side, qty, version)
  const q = quote.data
  const decimals = q?.symbol === symbol ? q.decimals : 8
  const unit = q?.unit ?? "share"

  const pick = (s) => { picked.current = s.symbol; setQuery(s.symbol); setSymbol(s.symbol); setSuggestions([]); setError("") }
  const onSearch = (e) => {
    e.preventDefault()
    const typed = query.trim().toUpperCase()
    // A word ("gold") means the top suggestion, even when it is also a ticker; a full symbol
    // (BTC-USD, ITC.NS, GC=F) is taken as typed, and the server checks it.
    if (!typed) setError("Type a name or a symbol to search, for example ITC, Apple or Bitcoin.")
    else if (/[.=^-]/.test(typed)) pick(suggestions.find(s => s.symbol === typed) ?? { symbol: typed })
    else if (suggestions[0]) pick(suggestions[0])
    else pick({ symbol: typed })
  }
  const step = (d) => setQtyText(String(Number((qty + d).toFixed(8))))

  const reason = !symbol ? "Pick something to trade to see its price and charges."
    : !qty ? "Enter a quantity more than 0."
    : quote.status === "error" ? quote.error
    : q?.problem ? q.problem
    : ""
  const ready = quote.status === "ready" && !reason
  const afterHours = q && !q.status.open

  async function place() {
    setPlacing(true)
    try {
      const r = await axios.post(`${API}/paper/order`, { symbol, side, qty: qtyText })
      const o = r.data.order
      toast.success(`${o.side === "BUY" ? "Bought" : "Sold"} ${quantity(o.qty, o.unit)} of ${o.symbol} at ${unitPrice(o.price, o.currency)}${o.after_hours ? " (after hours)" : ""}`)
      setConfirming(false)
      // Back to 1, or to what's left when a sell leaves less than one (0.006 BTC).
      const left = side === "SELL" ? Number(((q?.held ?? 0) - qty).toFixed(8)) : 0
      setQtyText(left > 0 && left < 1 ? plainQty(left) : "1")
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
  const foreign = q && q.currency !== "INR"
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
        <SymbolCombobox id="paper-symbol" label="Share, crypto, forex or commodity" className={styles.search} value={query}
          onChange={v => { setQuery(v); if (v.trim().toUpperCase() !== symbol) setSymbol("") }}
          suggestions={suggestions} onPick={pick} inputClassName={styles.searchInput}
          placeholder="Search, e.g. ITC, Apple, Bitcoin, gold" icon={<Search size={16} className={styles.searchIcon} aria-hidden="true" />} />
      </form>

      {symbol && (
        <div className={styles.quote} aria-live="polite">
          {q ? (
            <>
              <div className={styles.quoteName}>
                <b>{q.name}</b>
                <span className={styles.tags}><span className="fm-tag">{q.symbol}</span><span className="fm-tag ex">{q.tag}</span></span>
              </div>
              <div className={styles.quotePrice}>
                <span className="num">{unitPrice(q.native_price, q.currency)}</span>
                {q.change_pct !== null && <span className={`num ${tone(q.change_pct)}`}>{pctChange(q.change_pct)}</span>}
              </div>
              {foreign && <div className={`num ${styles.quoteInr}`}>≈ {unitPrice(q.price)} per {unit}</div>}
              {q.at && <div className={styles.quoteAt}>Price at {dateTime(q.at)} IST, from Yahoo Finance</div>}
              <p className={styles.status}>
                <span className={q.status.open ? "live-dot" : "live-dot off"} aria-hidden="true" />
                <span>{q.status.message}</span>
              </p>
              <details className={styles.about}>
                <summary>About this market</summary>
                <p>{q.about}</p>
              </details>
            </>
          ) : quote.status === "error" ? null : (
            <div className={styles.quoteLoading}><span className="sk" style={{ width: "60%", height: 16 }} /><span className="sk" style={{ width: "35%", height: 22 }} /></div>
          )}
        </div>
      )}

      <div className={styles.qtyRow}>
        <label htmlFor={qtyId} className={styles.qtyLabel}>Quantity</label>
        <div className={styles.qtyBox}>
          <button type="button" className="icon-btn" onClick={() => step(-1)} disabled={qty <= 1} aria-label="1 fewer"><Minus size={16} /></button>
          <input id={qtyId} ref={qtyRef} className={`fm-input num ${styles.qty}`} inputMode={decimals ? "decimal" : "numeric"} autoComplete="off"
            value={qtyText} onChange={e => setQtyText(tidyQty(e.target.value, decimals))}
            aria-invalid={!qty} aria-describedby={reasonId} />
          <button type="button" className="icon-btn" onClick={() => step(1)} aria-label="1 more"><Plus size={16} /></button>
        </div>
        {q && q.max_qty > 0 && (
          <button type="button" className={styles.max} onClick={() => setQtyText(String(q.max_qty))}>
            {side === "BUY" ? `Max ${qtyNumber(q.max_qty)}` : `All ${qtyNumber(q.max_qty)}`}
          </button>
        )}
      </div>
      {q && decimals > 0 && <p className={styles.qtyHint}>You can {side === "BUY" ? "buy" : "sell"} part of one here, up to {decimals} decimal places.</p>}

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
          {foreign && <div className={styles.small}><dt>Exchange rate</dt><dd className="num">1 {q.currency} = {unitPrice(q.fx_rate)}</dd></div>}
          <div className={styles.small}><dt>Cash available</dt><dd className="num">{money(q.cash)}</dd></div>
          {side === "SELL" && <div className={styles.small}><dt>You own</dt><dd className="num">{quantity(q.held, unit)}</dd></div>}
        </dl>
      )}

      {error && <div className="fm-alert" role="alert">{error}</div>}
      <p id={reasonId} className={reason && symbol ? `fm-alert warn ${styles.reason}` : "sr-only"}>{reason}</p>

      <button type="button" className={`fm-btn ${styles.review}`} disabled={!ready} onClick={() => { setError(""); setConfirming(true) }}>
        Review {verb.toLowerCase()} order
      </button>
      <p className={styles.virtual}><ShieldCheck size={14} aria-hidden="true" /> {VIRTUAL_NOTE}</p>

      <ConfirmDialog open={confirming} busy={placing} title={q ? `${verb} ${quantity(qty, unit)} of ${q.symbol}?` : ""}
        confirmLabel={placing ? "Placing…" : `Place ${verb.toLowerCase()} order`} onConfirm={place} onCancel={() => setConfirming(false)}>
        {q && (
          <>
            <dl className={styles.confirmSums}>
              <div><dt>Price now</dt><dd className="num">{unitPrice(q.native_price, q.currency)}{foreign ? ` (${unitPrice(q.price)})` : ""}</dd></div>
              <div><dt>Order value</dt><dd className="num">{money(q.value)}</dd></div>
              <div><dt>Charges (estimate)</dt><dd className="num">{money(q.charges.total)}</dd></div>
              <div><dt>{side === "BUY" ? "You pay" : "You get"}</dt><dd className="num">{money(q.total)}</dd></div>
            </dl>
            {afterHours
              ? <p className={`fm-alert warn ${styles.confirmWarn}`}>After hours: {q.status.message}</p>
              : <p>This is a market order: it fills at the price when you confirm, which may differ slightly from the price above.</p>}
            <p className={styles.confirmNote}><ShieldCheck size={14} aria-hidden="true" /> {VIRTUAL_NOTE}</p>
          </>
        )}
      </ConfirmDialog>
    </section>
  )
}
