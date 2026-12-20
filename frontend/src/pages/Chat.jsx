import { useCallback, useEffect, useRef, useState } from "react"
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router"
import { toast } from "sonner"
import { AlertCircle, BarChart3, GraduationCap, PanelLeft, Pencil, Search, SendHorizontal, SquarePen, Trash2, X } from "lucide-react"
import { ConfirmDialog } from "../components/ui/ConfirmDialog"
import { FormattedText } from "../features/chat/FormattedText"
import { RevealText } from "../features/chat/RevealText"
import { WELCOME_MESSAGE, groupByDay } from "../features/chat/chatUtils"
import { NEW, useNarrow, useToday } from "../features/chat/useChat"
import styles from "./Chat.module.css"

const GENERAL_CHIPS = ["Am I saving enough for my goals?", "Compare tax regimes for me", "How do I rebalance my portfolio?", "How much emergency fund do I need?", "SIP kaise shuru karein?"]
const LESSON_CHIPS = ["Explain this in simple words", "Give me another example in ₹", "How does this apply to me?", "Hindi mein samjhao"]
// "Ask FinMate about this" on a lesson opens /chat with {newChat: true, lesson: {id, title}}.
const lessonFrom = (state) => {
  const l = state?.lesson
  return l && typeof l.id === "string" && typeof l.title === "string" ? { id: l.id, title: l.title } : null
}
const cx = (...names) => names.filter(Boolean).join(" ")

// The chat a URL shows: NEW on /chat, the id on /chat/12, null if the address isn't a chat.
const chatKey = (param) => (param === undefined ? NEW : /^[1-9]\d{0,9}$/.test(param) ? Number(param) : null)

function Avatar() {
  return <span className={styles.avatar} aria-hidden="true">₹</span>
}

// Inline rename: Enter or leaving the field saves, Escape cancels.
function RenameField({ title, onSave, onCancel }) {
  const [value, setValue] = useState(title)
  const done = useRef(false)
  const finish = (save) => {
    if (done.current) return
    done.current = true
    const name = value.trim().replace(/\s+/g, " ")
    if (save && name && name !== title) onSave(name)
    else onCancel()
  }
  return (
    <input className={`fm-input ${styles.renameInput}`} value={value} maxLength={80} aria-label="Chat name" autoFocus
      onFocus={e => e.target.select()} onChange={e => setValue(e.target.value)} onBlur={() => finish(true)}
      onKeyDown={e => {
        if (e.key === "Enter") { e.preventDefault(); finish(true) }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false) }
      }} />
  )
}

function ChatItem({ chat, active, editing, onPick, onRename, onSaveName, onCancelName, onDelete }) {
  if (editing) {
    return <li className={styles.item}><RenameField title={chat.title} onSave={onSaveName} onCancel={onCancelName} /></li>
  }
  return (
    <li className={cx(styles.item, active && styles.itemActive)}>
      <Link to={`/chat/${chat.id}`} data-chat={chat.id} className={styles.itemLink} title={chat.title}
        aria-current={active ? "page" : undefined} onClick={onPick}>
        <span className={styles.itemTitle}>{chat.title}</span>
      </Link>
      <span className={styles.itemActions}>
        <button type="button" className={styles.itemBtn} onClick={onRename} title="Rename" aria-label={`Rename chat “${chat.title}”`}>
          <Pencil size={14} aria-hidden="true" />
        </button>
        <button type="button" className={cx(styles.itemBtn, styles.itemDel)} onClick={onDelete} title="Delete" aria-label={`Delete chat “${chat.title}”`}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </span>
    </li>
  )
}

function Notice({ icon, title, children }) {
  return (
    <div className={styles.intro}>
      <div className={styles.introIll} aria-hidden="true">{icon}</div>
      <h2 className={styles.introTitle}>{title}</h2>
      <div className={styles.introText}>{children}</div>
    </div>
  )
}

// ─── AI CHAT ──────────────────────────────────────────────────────
// /chat is a new chat; /chat/:conversationId is a saved one. The list of chats sits on the
// left (a drawer on narrow screens). Each chat has its own history, which is all the AI sees.
export function ChatPage({ chat, input, setInput, chatInputRef, lastStockData, extraContext, riskProfile }) {
  const { conversationId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const narrow = useNarrow()
  const today = useToday()

  // The chat on screen follows the URL, but a click here switches it at once. The router applies
  // navigations as transitions, which typing can hold back, and a message must go to the chat
  // the user picked. fresh: opened with "New chat", so /chat doesn't return to the last chat.
  const [seenParam, setSeenParam] = useState(conversationId)
  const [shown, setShown] = useState(() => ({ param: conversationId, fresh: Boolean(location.state?.newChat), lesson: lessonFrom(location.state) }))
  if (seenParam !== conversationId) {                // the URL changed: back button, palette, a link
    setSeenParam(conversationId)
    setShown({ param: conversationId, fresh: Boolean(location.state?.newChat), lesson: lessonFrom(location.state) })
  }
  const show = (id, options = {}) => {
    setShown({ param: id === NEW ? undefined : String(id), fresh: id === NEW })
    navigate(id === NEW ? "/chat" : `/chat/${id}`, { ...options, state: id === NEW ? { newChat: true } : undefined })
  }
  const key = chatKey(shown.param)
  const { list, threads, pending, ensureThread, remember, markRevealed, lastOpened } = chat
  // A chat opened from a lesson sends it along as context until the user removes it.
  const lesson = key === NEW ? shown.lesson : chat.lessons[key] || null
  const dropLesson = () => {
    if (key === NEW) setShown(s => ({ ...s, lesson: null }))
    else chat.forgetLesson(key)
    chatInputRef.current?.focus()
  }

  // Going back to /chat (nav, tab bar) returns to the chat last open in this tab, once the list
  // shows it still exists; "New chat" sets fresh so it always starts afresh.
  const last = key === NEW && !shown.fresh && !threads[NEW] ? lastOpened() : null
  const awaitingList = Boolean(last) && list.status === "loading"

  const thread = key === null ? { status: "missing", messages: [WELCOME_MESSAGE] }
    : awaitingList ? { status: "loading", messages: [WELCOME_MESSAGE] }
    : threads[key] || (key === NEW ? { status: "ready", messages: [WELCOME_MESSAGE] } : { status: "loading", messages: [WELCOME_MESSAGE] })
  const { messages } = thread
  const ready = thread.status === "ready"
  const hasHistory = messages.length > 1
  const busy = pending !== null                      // one reply at a time
  const loading = busy && pending === key            // this chat is waiting for its reply
  const current = typeof key === "number" ? list.items.find(c => c.id === key) : null
  const title = key === NEW && !awaitingList ? "New chat" : current?.title || (thread.status === "loading" ? "Loading chat…" : "Chat")

  const [rows, setRows] = useState(1)
  const [query, setQuery] = useState("")
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [editing, setEditing] = useState(null)       // id of the chat being renamed
  const [toDelete, setToDelete] = useState(null)     // chat waiting for the delete confirmation
  const [deleting, setDeleting] = useState(false)
  const showDrawer = narrow && drawerOpen

  const listRef = useRef(null)
  const sideRef = useRef(null)
  const toggleRef = useRef(null)
  const newBtnRef = useRef(null)
  const refocus = useRef(false)

  // Load a saved chat's messages when it is opened; remember it for the next visit to /chat.
  useEffect(() => { if (typeof key === "number") ensureThread(key) }, [key, ensureThread])
  useEffect(() => { if (typeof key === "number" && thread.status === "ready") remember(key) }, [key, thread.status, remember])

  // After the first reply, a new chat moves to its own address, if the user is still on it.
  const viewRef = useRef(key)
  useEffect(() => { viewRef.current = key }, [key])
  const mounted = useRef(false)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])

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
  useEffect(() => { nearBottom.current = true; follow() }, [key, messages.length, loading, follow])

  // Drawer: focus moves into it when it opens.
  useEffect(() => { if (showDrawer) newBtnRef.current?.focus() }, [showDrawer])
  // After a delete, focus goes somewhere sensible (the button that opened the dialog is gone).
  useEffect(() => {
    if (toDelete || !refocus.current) return
    refocus.current = false
    ;(narrow ? toggleRef : newBtnRef).current?.focus()
  }, [toDelete, narrow])

  const closeDrawer = () => {
    if (!showDrawer) return
    setDrawerOpen(false)
    toggleRef.current?.focus()
  }
  const onSideKey = (e) => {
    if (!showDrawer) return
    if (e.key === "Escape") { e.preventDefault(); closeDrawer() }
    if (e.key === "Tab") {                            // keep focus inside the open drawer
      const items = [...sideRef.current.querySelectorAll("a[href], button:not(:disabled), input")]
      const first = items[0], last = items[items.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
  }

  const startNew = () => {
    chat.resetDraft()
    show(NEW, { replace: key === NEW })
    if (showDrawer) closeDrawer()
    else chatInputRef.current?.focus()
  }

  const submit = async () => {
    const text = input.trim()
    if (!text || busy || !ready || key === null) return
    setInput(""); setRows(1)
    const result = await chat.send(key, text, lesson ? "" : extraContext, lesson)
    if (result?.created && mounted.current && viewRef.current === NEW) show(result.id, { replace: true })
  }
  const onKey = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit() } }

  const focusItem = (id) => requestAnimationFrame(() => sideRef.current?.querySelector(`[data-chat="${id}"]`)?.focus())
  const saveName = (c, name) => {
    setEditing(null); focusItem(c.id)
    chat.rename(c.id, name, c.title).catch(() => toast.error("Couldn't rename the chat. Please try again."))
  }
  const cancelName = (c) => { setEditing(null); focusItem(c.id) }

  const confirmDelete = async () => {
    const c = toDelete
    setDeleting(true)
    try {
      await chat.remove(c.id)
      refocus.current = true
      setToDelete(null)
      toast.success("Chat deleted")
      if (c.id === key) show(NEW, { replace: true })
    } catch {
      toast.error("Couldn't delete the chat. Please try again.")
    } finally { setDeleting(false) }
  }

  const stockChips = lastStockData ? [
    `Should I buy ${lastStockData.name?.split(" ")[0]}?`,
    `What's the target price for ${lastStockData.symbol}?`,
    "Where should I put my stop loss?",
  ] : []
  const chips = lesson ? LESSON_CHIPS : [...stockChips, ...GENERAL_CHIPS].slice(0, 5)
  const pickChip = (q) => { setInput(q); setRows(1); chatInputRef.current?.focus() }

  const q = query.trim().toLowerCase()
  const matching = q ? list.items.filter(c => c.title.toLowerCase().includes(q)) : list.items
  const groups = groupByDay(matching, today)

  if (last && list.status === "ready" && list.items.some(c => c.id === last)) return <Navigate to={`/chat/${last}`} replace />

  return (
    // fade-in sits on the cards, not the page: its animation would make the page a stacking
    // context and trap the drawer under the top bar.
    <div className={styles.page}>
      {/* ── Chat list ── */}
      {showDrawer && <div className={styles.backdrop} onClick={closeDrawer} aria-hidden="true" />}
      <aside id="chat-list" ref={sideRef} className={cx("fm-card fade-in", styles.side, showDrawer && styles.open)} aria-label="Your chats"
        role={showDrawer ? "dialog" : undefined} aria-modal={showDrawer ? true : undefined} inert={narrow && !drawerOpen}
        onKeyDown={onSideKey}>
        <div className={styles.sideHead}>
          <button ref={newBtnRef} type="button" className={`fm-btn ${styles.newBtn}`} onClick={startNew}>
            <SquarePen size={16} aria-hidden="true" /> New chat
          </button>
          {narrow && (
            <button type="button" className="icon-btn" onClick={closeDrawer} aria-label="Close the chat list">
              <X size={18} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className={styles.search}>
          <Search size={15} aria-hidden="true" />
          <label htmlFor="chat-search" className="sr-only">Search chats by title</label>
          <input id="chat-search" type="search" className={`fm-input ${styles.searchInput}`} placeholder="Search chats"
            value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" />
        </div>
        <nav className={styles.groups} aria-label="Chats">
          {list.status === "loading" && !list.items.length && (
            <div role="status" aria-label="Loading your chats">{[0, 1, 2, 3].map(i => <div key={i} className={`sk ${styles.skRow}`} />)}</div>
          )}
          {list.status === "error" && (
            <p className={styles.sideNote}>
              Couldn't load your chats. <button type="button" className={styles.textBtn} onClick={chat.retryList}>Try again</button>
            </p>
          )}
          {list.status === "ready" && !list.items.length && (
            <p className={styles.sideNote}>No chats yet. Each conversation you start is saved here.</p>
          )}
          {q && list.items.length > 0 && !matching.length && <p className={styles.sideNote}>No chats match “{query.trim()}”.</p>}
          {groups.map(g => (
            <section key={g.label} aria-labelledby={`chat-group-${g.label}`}>
              <h2 id={`chat-group-${g.label}`} className={styles.groupLabel}>{g.label}</h2>
              <ul className={styles.items}>
                {g.items.map(c => (
                  <ChatItem key={c.id} chat={c} active={c.id === key} editing={editing === c.id}
                    onPick={() => { setShown({ param: String(c.id), fresh: false }); closeDrawer() }} onRename={() => setEditing(c.id)} onDelete={() => setToDelete(c)}
                    onSaveName={(name) => saveName(c, name)} onCancelName={() => cancelName(c)} />
                ))}
              </ul>
            </section>
          ))}
        </nav>
      </aside>

      {/* ── Conversation ── */}
      <div className={`fm-card fade-in ${styles.card}`}>
        <header className={styles.head}>
          {narrow && (
            <button ref={toggleRef} type="button" className="icon-btn" onClick={() => setDrawerOpen(true)}
              aria-label="Show your chats" aria-expanded={showDrawer} aria-controls="chat-list">
              <PanelLeft size={18} aria-hidden="true" />
            </button>
          )}
          <Avatar />
          <div className={styles.who}>
            <h1 className={styles.name} title={title}>{title}</h1>
            <div className={styles.status}><span className="live-dot" aria-hidden="true" /> FinMate AI · Risk: <b>{riskProfile}</b></div>
          </div>
          <div className={styles.headRight}>
            {lastStockData && !lesson && (
              <span className={styles.context} title="Your last analysed stock is shared with FinMate">
                <BarChart3 size={14} aria-hidden="true" /> Context: <b>{lastStockData.symbol}</b>
              </span>
            )}
            {current && ready && (
              <button type="button" className={styles.clear} onClick={() => setToDelete(current)} disabled={loading} aria-label="Delete this chat">
                <Trash2 size={15} aria-hidden="true" /><span className={styles.clearText}>Delete chat</span>
              </button>
            )}
          </div>
        </header>

        <div ref={listRef} className={styles.list} onScroll={onScroll} role="log" aria-live="polite" aria-label={`Conversation: ${title}`}>
          {thread.status === "loading" && (
            <div className={styles.loadingMsgs} role="status" aria-label="Loading messages">
              {[["62%", 64], ["44%", 44], ["70%", 96]].map(([w, h], i) => (
                <div key={i} className={`sk ${i % 2 ? styles.skMine : ""}`} style={{ width: w, height: h, borderRadius: 16 }} />
              ))}
            </div>
          )}
          {thread.status === "missing" && (
            <Notice icon="🔍" title="Chat not found">
              <p>This chat may have been deleted, or the link is wrong.</p>
              <button type="button" className={`fm-btn ${styles.noticeBtn}`} onClick={startNew}>Start a new chat</button>
            </Notice>
          )}
          {thread.status === "error" && (
            <Notice icon="📡" title="Couldn't load this chat">
              <p>Check your connection and try again.</p>
              <button type="button" className={`fm-btn ${styles.noticeBtn}`} onClick={() => chat.retryThread(key)}>Try again</button>
            </Notice>
          )}
          {ready && !hasHistory && (
            <div className={styles.intro}>
              <div className={styles.introIll} aria-hidden="true">🤖</div>
              {lesson ? <>
                <h2 className={styles.introTitle}>Ask about “{lesson.title}”</h2>
                <p className={styles.introText}>FinMate has this lesson open. Ask it to explain any part, give another example in ₹, or explain it in Hindi or Hinglish.</p>
              </> : <>
                <h2 className={styles.introTitle}>Ask FinMate anything</h2>
                <p className={styles.introText}>Stocks, tax, SIPs or your goals, in English, Hindi or Hinglish. Answers use your real salary, goals and risk profile.</p>
              </>}
            </div>
          )}
          {ready && messages.map((m, i) => {
            if (i === 0 && !hasHistory) return null          // the intro replaces the welcome note in a new chat
            const me = m.role === "user"
            return (
              <div key={i} className={`${styles.row} ${me ? styles.mine : ""}`}>
                {!me && <Avatar />}
                <div className={`${styles.msg} ${me ? styles.me : `${styles.ai} md`} ${m.error ? styles.err : ""}`}>
                  {me ? <span className={styles.plain}>{m.text}</span>
                    : m.error ? <><AlertCircle size={16} aria-hidden="true" /> <span>{m.text}</span></>
                    : m.fresh ? <RevealText text={m.text} onProgress={follow} onDone={() => markRevealed(key, i)} />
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
        </div>

        <div className={styles.bottom}>
          {lesson && (
            <div className={styles.lessonBar}>
              <GraduationCap size={14} aria-hidden="true" />
              <span className={styles.lessonBarText}>Using the lesson <Link to={`/learn/${lesson.id}`} className={styles.contextLink} title="Back to the lesson">{lesson.title}</Link></span>
              <button type="button" className={styles.contextX} onClick={dropLesson} aria-label={`Stop using the lesson “${lesson.title}” as context`}>
                <X size={13} aria-hidden="true" />
              </button>
            </div>
          )}
          <div className={styles.chips}>
            {chips.map((c, i) => (
              <button key={c} type="button" className="chip" onClick={() => pickChip(c)} disabled={!ready}>
                {!lesson && i < stockChips.length && <BarChart3 size={13} aria-hidden="true" />}{c}
              </button>
            ))}
          </div>
          <form className={styles.inputRow} onSubmit={e => { e.preventDefault(); submit() }}>
            <label htmlFor="chat-input" className="sr-only">Message FinMate</label>
            <textarea id="chat-input" ref={chatInputRef} value={input} rows={rows} className={`fm-input ${styles.input}`}
              onChange={e => { setInput(e.target.value); setRows(Math.min(5, e.target.value.split("\n").length)) }}
              onKeyDown={onKey} maxLength={2000} disabled={!ready} style={{ overflowY: rows > 1 ? "auto" : "hidden" }}
              placeholder="Ask about stocks, tax, SIPs or goals…" />
            <button type="submit" className={`fm-btn ${styles.send}`} disabled={busy || !ready || !input.trim()} aria-label="Send message">
              <SendHorizontal size={18} aria-hidden="true" /><span className={styles.sendText}>Send</span>
            </button>
          </form>
          <div className={styles.hint}>Enter to send · Shift+Enter for a new line · For education only, not SEBI-registered advice.</div>
        </div>
      </div>

      <ConfirmDialog open={Boolean(toDelete)} title="Delete this chat?" confirmLabel="Delete chat" cancelLabel="Keep it" danger
        busy={deleting} onConfirm={confirmDelete} onCancel={() => setToDelete(null)}>
        Every message in “{toDelete?.title}” will be deleted, and FinMate will forget it. This can't be undone.
      </ConfirmDialog>
    </div>
  )
}
