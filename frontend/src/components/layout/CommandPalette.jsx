import { useEffect, useState } from "react"
import { Command } from "cmdk"
import axios from "axios"
import { ArrowRight, ChartLine, LogOut, MessageSquare, Moon, Search, SquarePen, Star, Sun } from "lucide-react"
import { API } from "../../lib/api"
import { NAV, PROFILE } from "./nav"
import styles from "./CommandPalette.module.css"

const PAGES = [...NAV, PROFILE]
const NO_CHATS = []
// A page whose name starts with the query ("tax" → Tax) beats stock results.
const pageNamed = (term) => term && PAGES.find(p => p.label.toLowerCase().startsWith(term.toLowerCase()))
// So does "New chat" ("new c…"); "new" alone still means the News page.
const newChatNamed = (term) => term.length > 3 && "new chat".startsWith(term.toLowerCase())

// ─── Command palette (Ctrl+K / ⌘K) ────────────────────────────────
// Stocks (live search), pages, recent chats and actions, all from the keyboard.
// Mounted only while open, so it starts empty every time.
export function CommandPalette({ open, ...props }) {
  return open ? <Palette {...props} /> : null
}

function Palette({ onClose, onNavigate, conversations = NO_CHATS, theme, onToggleTheme, onSignOut, currentStock, isWatched, onAddToWatchlist }) {
  const [query, setQuery] = useState("")
  const [found, setFound] = useState({ term: "", results: [] })
  const [selected, setSelected] = useState("")   // highlighted item (cmdk value)
  const term = query.trim()

  // Give focus back to whatever had it before the palette opened.
  useEffect(() => {
    const before = document.activeElement
    return () => { if (before && typeof before.focus === "function") before.focus() }
  }, [])

  // Stock search, debounced.
  useEffect(() => {
    if (term.length < 2) return
    let cancelled = false
    const t = setTimeout(async () => {
      try {
        const r = await axios.get(`${API}/search/${encodeURIComponent(term)}`)
        if (cancelled) return
        const results = r.data.results || []
        setFound({ term, results })
        // New results: highlight the best match, so Enter opens it (page, New chat, stock, a chat's title).
        const page = pageNamed(term)
        const chatHit = conversations.find(c => c.title.toLowerCase().includes(term.toLowerCase()))
        setSelected(page ? `page:${page.to}` : newChatNamed(term) ? "action:new-chat"
          : results.length ? `stock:${results[0].symbol}` : chatHit ? `chat:${chatHit.id}` : `analyse:${term}`)
      } catch {
        if (!cancelled) setFound({ term, results: [] })
      }
    }, 220)
    return () => { cancelled = true; clearTimeout(t) }
  }, [term, conversations])

  const lower = term.toLowerCase()
  const matches = (...texts) => !lower || texts.some(x => (x || "").toLowerCase().includes(lower))
  const showStocks = term.length >= 2
  const searching = showStocks && found.term !== term
  const stockHits = showStocks && !searching ? found.results.slice(0, 6) : []

  const pages = PAGES.filter(p => matches(p.label, p.keywords))
  const actions = [
    { id: "new-chat", label: "New chat", icon: SquarePen, keywords: "ask finmate ai chat question conversation", run: () => onNavigate("/chat", { state: { newChat: true } }) },
    currentStock && !isWatched(currentStock.symbol) && {
      id: "watch", label: `Add ${currentStock.symbol} to watchlist`, icon: Star, keywords: "watchlist star save track",
      run: () => onAddToWatchlist(currentStock.symbol, currentStock.name),
    },
    { id: "theme", label: theme === "dark" ? "Switch to light theme" : "Switch to dark theme", icon: theme === "dark" ? Sun : Moon, keywords: "theme dark light mode appearance", run: onToggleTheme },
    { id: "signout", label: "Sign out", icon: LogOut, keywords: "logout log out exit", run: onSignOut },
  ].filter(a => a && matches(a.label, a.keywords))

  // Chats: the 5 most recent, or those whose title matches.
  const chats = (lower ? conversations.filter(c => c.title.toLowerCase().includes(lower)) : conversations).slice(0, lower ? 6 : 5)

  const pick = (run) => { onClose(); run() }
  const openStock = (sym) => pick(() => onNavigate(`/stocks/${encodeURIComponent(sym)}`))

  const stockGroup = showStocks && (
    <Command.Group heading={searching ? "Stocks · searching…" : "Stocks"}>
      {stockHits.map(s => (
        <Command.Item key={s.symbol} value={`stock:${s.symbol}`} className={styles.item} onSelect={() => openStock(s.symbol)}>
          <ChartLine size={17} aria-hidden="true" />
          <span className={styles.itemText}>{s.name}</span>
          <span className={`num ${styles.hint}`}>{s.symbol}</span>
        </Command.Item>
      ))}
      <Command.Item value={`analyse:${term}`} className={styles.item} onSelect={() => openStock(term)}>
        <ArrowRight size={17} aria-hidden="true" />
        <span className={styles.itemText}>Analyse “{term}”</span>
        <span className={styles.hint}>Markets</span>
      </Command.Item>
    </Command.Group>
  )
  const pageGroup = pages.length > 0 && (
    <Command.Group heading="Pages">
      {pages.map(p => {
        const Icon = p.icon
        return (
          <Command.Item key={p.to} value={`page:${p.to}`} className={styles.item} onSelect={() => pick(() => onNavigate(p.to))}>
            <Icon size={17} aria-hidden="true" />
            <span className={styles.itemText}>{p.label}</span>
          </Command.Item>
        )
      })}
    </Command.Group>
  )
  const actionGroup = actions.length > 0 && (
    <Command.Group heading="Actions">
      {actions.map(a => {
        const Icon = a.icon
        return (
          <Command.Item key={a.id} value={`action:${a.id}`} className={styles.item} onSelect={() => pick(a.run)}>
            <Icon size={17} aria-hidden="true" />
            <span className={styles.itemText}>{a.label}</span>
          </Command.Item>
        )
      })}
    </Command.Group>
  )
  const chatGroup = chats.length > 0 && (
    <Command.Group heading={lower ? "Chats" : "Recent chats"}>
      {chats.map(c => (
        <Command.Item key={c.id} value={`chat:${c.id}`} className={styles.item} onSelect={() => pick(() => onNavigate(`/chat/${c.id}`))}>
          <MessageSquare size={17} aria-hidden="true" />
          <span className={styles.itemText}>{c.title}</span>
        </Command.Item>
      ))}
    </Command.Group>
  )
  const pagesFirst = Boolean(pageNamed(term))

  const onKeyDown = (e) => {
    if (e.key === "Escape") { e.preventDefault(); onClose() }
    if (e.key === "Tab") e.preventDefault()   // keep focus inside; arrows move between results
  }

  return (
    <div className={styles.overlay} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={styles.panel} role="dialog" aria-modal="true" aria-label="Search FinMate">
        <Command label="Search stocks, pages, chats and actions" shouldFilter={false} loop onKeyDown={onKeyDown}
          value={selected} onValueChange={setSelected}>
          <div className={styles.inputRow}>
            <Search size={18} aria-hidden="true" />
            <Command.Input autoFocus value={query} onValueChange={setQuery} className={styles.input}
              placeholder="Search stocks, pages, chats and actions…" />
            <kbd className={styles.kbd}>Esc</kbd>
          </div>

          <Command.List className={styles.list}>
            <Command.Empty className={styles.empty}>Nothing matches “{term}”.</Command.Empty>

            {pagesFirst ? pageGroup : stockGroup}
            {pagesFirst ? stockGroup : pageGroup}
            {chatGroup}
            {actionGroup}
          </Command.List>

          <div className={styles.footer} aria-hidden="true">
            <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
            <span><kbd>Enter</kbd> open</span>
            <span><kbd>Esc</kbd> close</span>
          </div>
        </Command>
      </div>
    </div>
  )
}
