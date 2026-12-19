import { useCallback, useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { AlertCircle, BarChart3, SendHorizontal, Trash2 } from "lucide-react"
import { ConfirmDialog } from "../components/ui/ConfirmDialog"
import { FormattedText } from "../features/chat/FormattedText"
import { RevealText } from "../features/chat/RevealText"
import styles from "./Chat.module.css"

const GENERAL_CHIPS = ["Am I saving enough for my goals?", "Compare tax regimes for me", "How do I rebalance my portfolio?", "How much emergency fund do I need?", "SIP kaise shuru karein?"]

function Avatar() {
  return <span className={styles.avatar} aria-hidden="true">₹</span>
}

// ─── AI CHAT ──────────────────────────────────────────────────────
export function ChatPage({ messages, input, setInput, loading, sendMessage, onClearChat, chatEndRef, chatInputRef, lastStockData, riskProfile, onRevealed }) {
  const [rows, setRows] = useState(1)
  const [clearing, setClearing] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const listRef = useRef(null)
  const hasHistory = messages.length > 1

  const doClear = async () => {
    setClearing(true)
    try { await onClearChat(); setConfirmClear(false); toast.success("Chat cleared") }
    catch { toast.error("Couldn't clear the chat. Please try again.") }
    finally { setClearing(false) }
  }

  // Keep the newest message in view while a reply appears, unless the user scrolled up to read.
  const nearBottom = useRef(true)
  const onScroll = () => {
    const el = listRef.current
    if (el) nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }
  const follow = useCallback(() => {
    const el = listRef.current
    if (el && nearBottom.current) el.scrollTop = el.scrollHeight
  }, [])
  useEffect(() => { nearBottom.current = true; follow() }, [messages.length, loading, follow])

  const stockChips = lastStockData ? [
    `Should I buy ${lastStockData.name?.split(" ")[0]}?`,
    `What's the target price for ${lastStockData.symbol}?`,
    "Where should I put my stop loss?",
  ] : []
  const chips = [...stockChips, ...GENERAL_CHIPS].slice(0, 5)
  const pickChip = (q) => { setInput(q); setRows(1); chatInputRef.current?.focus() }

  const onKey = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage() } }

  return (
    <div className={`fade-in ${styles.page}`}>
      <div className={`fm-card ${styles.card}`}>
        {/* Header */}
        <header className={styles.head}>
          <Avatar />
          <div className={styles.who}>
            <h1 className={styles.name}>FinMate <span className="grad-text">AI</span></h1>
            <div className={styles.status}><span className="live-dot" aria-hidden="true" /> Online · Risk: <b>{riskProfile}</b></div>
          </div>
          <div className={styles.headRight}>
            {lastStockData && (
              <span className={styles.context} title="Your last analysed stock is shared with FinMate">
                <BarChart3 size={14} aria-hidden="true" /> Context: <b>{lastStockData.symbol}</b>
              </span>
            )}
            {hasHistory && (
              <button type="button" className={styles.clear} onClick={() => setConfirmClear(true)} disabled={clearing || loading}>
                <Trash2 size={15} aria-hidden="true" /> {clearing ? "Clearing…" : "Clear chat"}
              </button>
            )}
          </div>
        </header>

        {/* Messages */}
        <div ref={listRef} className={styles.list} onScroll={onScroll} role="log" aria-live="polite" aria-label="Conversation with FinMate">
          {!hasHistory && (
            <div className={styles.intro}>
              <div className={styles.introIll} aria-hidden="true">🤖</div>
              <h2 className={styles.introTitle}>Ask FinMate anything</h2>
              <p className={styles.introText}>Stocks, tax, SIPs or your goals, in English, Hindi or Hinglish. Answers use your real salary, goals and risk profile.</p>
            </div>
          )}
          {messages.map((m, i) => {
            if (i === 0 && !hasHistory) return null          // the intro replaces the welcome note in a new chat
            const me = m.role === "user"
            return (
              <div key={i} className={`${styles.row} ${me ? styles.mine : ""}`}>
                {!me && <Avatar />}
                <div className={`${styles.msg} ${me ? styles.me : `${styles.ai} md`} ${m.error ? styles.err : ""}`}>
                  {me ? <span className={styles.plain}>{m.text}</span>
                    : m.error ? <><AlertCircle size={16} aria-hidden="true" /> <span>{m.text}</span></>
                    : m.fresh ? <RevealText text={m.text} onProgress={follow} onDone={() => onRevealed?.(i)} />
                    : <FormattedText text={m.text} />}
                </div>
              </div>
            )
          })}
          {loading && (
            <div className={styles.row}>
              <Avatar />
              <div className={`${styles.msg} ${styles.ai} ${styles.typing}`} role="status" aria-label="FinMate is typing"><i /><i /><i /></div>
            </div>
          )}
          <div ref={chatEndRef} />
        </div>

        {/* Chips + input */}
        <div className={styles.bottom}>
          <div className={styles.chips}>
            {chips.map((q, i) => (
              <button key={q} type="button" className="chip" onClick={() => pickChip(q)}>
                {i < stockChips.length && <BarChart3 size={13} aria-hidden="true" />}{q}
              </button>
            ))}
          </div>
          <form className={styles.inputRow} onSubmit={e => { e.preventDefault(); sendMessage() }}>
            <label htmlFor="chat-input" className="sr-only">Message FinMate</label>
            <textarea id="chat-input" ref={chatInputRef} value={input} rows={rows} className={`fm-input ${styles.input}`}
              onChange={e => { setInput(e.target.value); setRows(Math.min(5, e.target.value.split("\n").length)) }}
              onKeyDown={onKey} maxLength={2000} style={{ overflowY: rows > 1 ? "auto" : "hidden" }}
              placeholder="Ask about stocks, tax, SIPs or goals…" />
            <button type="submit" className={`fm-btn ${styles.send}`} disabled={loading || !input.trim()} aria-label="Send message">
              <SendHorizontal size={18} aria-hidden="true" /><span className={styles.sendText}>Send</span>
            </button>
          </form>
          <div className={styles.hint}>Enter to send · Shift+Enter for a new line · For education only, not SEBI-registered advice.</div>
        </div>
      </div>

      <ConfirmDialog open={confirmClear} title="Clear this conversation?" confirmLabel="Clear chat" cancelLabel="Keep it" danger
        busy={clearing} onConfirm={doClear} onCancel={() => setConfirmClear(false)}>
        Every message in this chat will be deleted, and FinMate will forget it. This can't be undone.
      </ConfirmDialog>
    </div>
  )
}
