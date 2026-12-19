import { useState } from "react"
import { toast } from "sonner"
import { ConfirmDialog } from "../components/ui/ConfirmDialog"
import { Btn, ThinkDots } from "../components/ui/primitives"

// ─── CHAT PAGE — CA + BROKER LEVEL ───────────────────────────────
export function ChatPage({ messages, input, setInput, loading, sendMessage, onClearChat, chatEndRef, chatInputRef, lastStockData, riskProfile, T }) {
  const [rows, setRows] = useState(1)
  const [clearing, setClearing] = useState(false)
  const hasHistory = messages.length > 1

  // Ask in a confirmation dialog first; clearing can't be undone.
  const [confirmClear, setConfirmClear] = useState(false)
  const clearChat = () => setConfirmClear(true)
  const doClear = async () => {
    setClearing(true)
    try { await onClearChat(); setConfirmClear(false); toast.success("Chat cleared") }
    catch { toast.error("Couldn't clear the chat. Please try again.") }
    finally { setClearing(false) }
  }

  // Context chips based on last analyzed stock
  const stockCtxChips = lastStockData ? [
    `Should I buy ${lastStockData.name?.split(" ")[0]}?`,
    `What's the target price for ${lastStockData.symbol}?`,
    `Where should I put my stop loss?`,
  ] : []

  const generalChips = ["Am I saving enough for my goals?", "Compare tax regimes for me", "How to rebalance portfolio?", "How much emergency fund do I need?"]
  const chips = [...stockCtxChips, ...generalChips].slice(0, 5)

  const handleKey = e => {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage() }
  }

  return (
    <div className="fade-in" style={{ maxWidth: 780, margin: "0 auto", padding: "18px 20px 0", height: "calc(100vh - 130px)", display: "flex", flexDirection: "column" }}>

      {/* Header */}
      <div style={{ marginBottom: 12, paddingBottom: 12, borderBottom: `1px solid ${T.border}`, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 38, height: 38, borderRadius: "50%", background: T.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 20 }}>🤖</div>
          <div>
            <div style={{ fontSize: 14, fontWeight: 500, color: T.text }}>FinMate AI — CA + Broker</div>
            <div style={{ fontSize: 11, color: T.green, display: "flex", alignItems: "center", gap: 4 }}>
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: T.green, display: "inline-block", animation: "pulse 2s infinite" }} />
              Online · Risk: <strong style={{ textTransform: "capitalize", marginLeft: 3 }}>{riskProfile}</strong>
            </div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {lastStockData && (
            <div style={{ fontSize: 11, color: T.textSub, background: T.bgSub, border: `1px solid ${T.border}`, borderRadius: 8, padding: "5px 10px", display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ color: T.accent }}>📊</span>
              Context: <strong style={{ color: T.text, marginLeft: 3 }}>{lastStockData.symbol}</strong>
            </div>
          )}
          {hasHistory && (
            <button onClick={clearChat} disabled={clearing || loading} title="Delete this conversation"
              style={{ fontSize: 11, color: T.textSub, background: T.bg, border: `1px solid ${T.border}`, borderRadius: 8, padding: "5px 10px", cursor: "pointer" }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = T.redBd; e.currentTarget.style.color = T.red }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
              {clearing ? "Clearing…" : "🗑 Clear chat"}
            </button>
          )}
        </div>
      </div>

      {/* Chips */}
      <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
        {chips.map((q, i) => (
          <button key={i} onClick={() => setInput(q)}
            style={{ padding: "5px 12px", border: `1px solid ${T.border}`, borderRadius: 16, fontSize: 11, color: T.textSub, background: T.bg, transition: "all 0.15s" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
            {i < stockCtxChips.length ? "📊 " : ""}{q}
          </button>
        ))}
      </div>

      {/* Messages */}
      <div style={{ flex: 1, overflowY: "auto", paddingRight: 4, paddingBottom: 8 }}>
        {messages.map((msg, i) => (
          <div key={i} className="fade-up" style={{ display: "flex", justifyContent: msg.role === "user" ? "flex-end" : "flex-start", marginBottom: 14, alignItems: "flex-end", gap: 8 }}>
            {msg.role === "bot" && (
              <div style={{ width: 28, height: 28, borderRadius: "50%", background: T.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, flexShrink: 0 }}>🤖</div>
            )}
            <div style={{
              maxWidth: "74%", padding: "11px 15px", borderRadius: 12, fontSize: 13, lineHeight: 1.8, whiteSpace: "pre-wrap",
              background: msg.role === "user" ? T.accent : T.bg,
              color: msg.role === "user" ? "#fff" : T.text,
              border: msg.role === "user" ? "none" : `1px solid ${T.border}`,
              borderBottomLeftRadius: msg.role === "bot" ? 4 : 12,
              borderBottomRightRadius: msg.role === "user" ? 4 : 12,
            }}>
              {msg.text}
            </div>
          </div>
        ))}

        {loading && (
          <div style={{ display: "flex", alignItems: "flex-end", gap: 8, marginBottom: 14 }}>
            <div style={{ width: 28, height: 28, borderRadius: "50%", background: T.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13 }}>🤖</div>
            <div style={{ padding: "11px 16px", border: `1px solid ${T.border}`, borderRadius: "12px 12px 12px 4px", background: T.bg }}>
              <ThinkDots label="Analyzing" />
            </div>
          </div>
        )}
        <div ref={chatEndRef} />
      </div>

      {/* Input */}
      <div style={{ paddingTop: 10, paddingBottom: 14, borderTop: `1px solid ${T.border}` }}>
        <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
          <textarea ref={chatInputRef} value={input}
            onChange={e => { setInput(e.target.value); setRows(Math.min(4, e.target.value.split("\n").length)) }}
            onKeyDown={handleKey}
            placeholder="Ask anything in English or Hindi — stock levels, tax saving, SIP, portfolio review..."
            rows={rows}
            style={{
              flex: 1, padding: "11px 16px", fontSize: 13, resize: "none",
              border: `1px solid ${T.borderEm}`, borderRadius: 10,
              background: T.bg, color: T.text, outline: "none",
              transition: "border-color 0.15s, box-shadow 0.15s", lineHeight: 1.6
            }}
            onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${T.accent} 13%, transparent)` }}
            onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
          />
          <Btn onClick={sendMessage} loading={loading} T={T} style={{ padding: "11px 18px", borderRadius: 10, flexShrink: 0, alignSelf: "flex-end" }}>
            Send →
          </Btn>
        </div>
        <div style={{ fontSize: 10, color: T.textTer, marginTop: 6 }}>Enter to send · Shift+Enter for new line</div>
      </div>

      <ConfirmDialog open={confirmClear} title="Clear this conversation?" confirmLabel="Clear chat" cancelLabel="Keep it" danger
        busy={clearing} onConfirm={doClear} onCancel={() => setConfirmClear(false)}>
        Every message in this chat will be deleted, and FinMate will forget it. This can't be undone.
      </ConfirmDialog>
    </div>
  )
}
