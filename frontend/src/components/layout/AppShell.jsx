import { useCallback, useEffect, useRef, useState } from "react"
import { Link, NavLink, useLocation } from "react-router"
import { ChevronDown, LayoutGrid, LogOut, Moon, Search, Sun, UserRound, X } from "lucide-react"
import { MOBILE_TABS, NAV, PROFILE, TOOLS, pageTitle } from "./nav"
import { MarketTicker } from "./MarketTicker"
import { useTicker } from "./useTicker"
import styles from "./AppShell.module.css"

const cx = (...c) => c.filter(Boolean).join(" ")
const initial = (user) => user?.name?.trim()?.charAt(0)?.toUpperCase() || "U"

function Logo({ className }) {
  return (
    <Link to="/" className={cx(styles.logo, className)} aria-label="FinMate AI, home">
      <span className={styles.logoMark} aria-hidden="true">₹</span>
      <span className={styles.logoText} aria-hidden="true">FinMate <span className={styles.gradText}>AI</span></span>
    </Link>
  )
}

function RailLink({ item }) {
  const Icon = item.icon
  return (
    <NavLink to={item.to} end={item.end} aria-label={item.label} className={({ isActive }) => cx(styles.navItem, isActive && styles.active)}>
      <Icon size={20} strokeWidth={1.9} aria-hidden="true" />
      <span className={styles.navLabel}>{item.label}</span>
    </NavLink>
  )
}

function MarketPill({ market }) {
  const name = (market.market || "NSE").split("/")[0]
  return (
    <span className={cx(styles.pill, market.is_open ? styles.open : styles.closed)} title={market.note}>
      <i className={styles.dot} aria-hidden="true" />
      <span>{name} {market.is_open ? "open" : "closed"}</span>
    </span>
  )
}

// Closes a popup on Escape or a click outside `ref`.
function useDismiss(open, close, ref) {
  useEffect(() => {
    if (!open) return
    const onKey = (e) => { if (e.key === "Escape") close() }
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) close() }
    document.addEventListener("keydown", onKey)
    document.addEventListener("mousedown", onDown)
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("mousedown", onDown) }
  }, [open, close, ref])
}

function AccountMenu({ user, onSignOut }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, ref)
  return (
    <div className={styles.accountWrap} ref={ref}>
      <button className={styles.account} onClick={() => setOpen(o => !o)} aria-expanded={open} aria-haspopup="true" aria-label={`Account: ${user?.name || "you"}`}>
        <span className={styles.avatar} aria-hidden="true">{initial(user)}</span>
        <span className={styles.accountName}>{user?.name?.split(" ")[0]}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div className={styles.menu}>
          <div className={styles.menuHead}>
            <b>{user?.name}</b>
            <span>{user?.email}</span>
          </div>
          <Link to="/profile" className={styles.menuItem} onClick={close}><UserRound size={16} aria-hidden="true" /> Profile and settings</Link>
          <button className={cx(styles.menuItem, styles.danger)} onClick={onSignOut}><LogOut size={16} aria-hidden="true" /> Sign out</button>
        </div>
      )}
    </div>
  )
}

function ToolsSheet({ onClose, theme, onToggleTheme, onSignOut }) {
  const ref = useRef(null)
  useDismiss(true, onClose, ref)
  useEffect(() => { ref.current?.querySelector("a")?.focus() }, [])
  return (
    <div className={styles.sheetBackdrop}>
      <div className={styles.sheet} ref={ref} role="dialog" aria-modal="true" aria-label="Tools">
        <div className={styles.sheetHead}>
          <span>Tools</span>
          <button className={styles.iconBtn} onClick={onClose} aria-label="Close tools"><X size={18} /></button>
        </div>
        <div className={styles.sheetGrid}>
          {TOOLS.map(item => {
            const Icon = item.icon
            return (
              <NavLink key={item.to} to={item.to} onClick={onClose} className={({ isActive }) => cx(styles.sheetItem, isActive && styles.active)}>
                <Icon size={22} strokeWidth={1.8} aria-hidden="true" />{item.label}
              </NavLink>
            )
          })}
        </div>
        <button className={styles.sheetRow} onClick={onToggleTheme}>
          {theme === "dark" ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
          {theme === "dark" ? "Light theme" : "Dark theme"}
        </button>
        <button className={cx(styles.sheetRow, styles.danger)} onClick={onSignOut}><LogOut size={18} aria-hidden="true" /> Sign out</button>
      </div>
    </div>
  )
}

// "Updated 2 min ago", from the last ticker refresh; re-renders every 30 s.
function Updated({ at }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const iv = setInterval(() => setNow(Date.now()), 30000)
    return () => clearInterval(iv)
  }, [])
  if (!at) return null
  const mins = Math.max(0, Math.floor((Math.max(now, at) - at) / 60000))
  return <span>Prices updated {mins < 1 ? "just now" : `${mins} min ago`}</span>
}

// ─── App shell ────────────────────────────────────────────────────
// Desktop: an icon rail on the left that opens on hover/focus, a top bar and the ticker.
// Mobile: the top bar, ticker and a bottom tab bar; less-used pages sit under "Tools".
export function AppShell({ user, theme, onToggleTheme, onOpenPalette, onSignOut, children }) {
  const { pathname } = useLocation()
  const { stocks, market, flash, updatedAt } = useTicker()
  const [toolsOpen, setToolsOpen] = useState(false)
  const closeTools = useCallback(() => setToolsOpen(false), [])
  const onToolPage = TOOLS.some(t => pathname === t.to || pathname.startsWith(t.to + "/"))

  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skip}>Skip to content</a>

      <aside className={styles.rail} aria-label="Main navigation">
        <Logo />
        <nav className={styles.railNav}>
          {NAV.map(item => <RailLink key={item.to} item={item} />)}
        </nav>
        <div className={styles.railBottom}><RailLink item={PROFILE} /></div>
      </aside>

      <div className={styles.main}>
        <header className={styles.topbar}>
          <Logo className={styles.mobileLogo} />
          <div className={styles.pageTitle}>{pageTitle(pathname)}</div>
          <div className={styles.spacer} />
          <button className={styles.searchBtn} onClick={onOpenPalette} aria-label="Search stocks, pages and actions" aria-keyshortcuts="Control+K">
            <Search size={16} aria-hidden="true" />
            <span className={styles.searchText}>Search stocks, pages…</span>
            <kbd className={styles.kbd}>Ctrl K</kbd>
          </button>
          {market && <MarketPill market={market} />}
          <button className={styles.iconBtn} onClick={onToggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <AccountMenu user={user} onSignOut={onSignOut} />
        </header>

        <MarketTicker stocks={stocks} flash={flash} />

        <main id="main" className={styles.content} tabIndex={-1}>{children}</main>

        <footer className={styles.footer}>
          <span>FinMate AI · Built by Ajay Singh | SAU · Data via Yahoo Finance</span>
          <Updated at={updatedAt} />
          <span>For education only — not SEBI-registered investment advice.</span>
        </footer>
      </div>

      <nav className={styles.tabbar} aria-label="Main navigation">
        {NAV.filter(n => MOBILE_TABS.includes(n.to)).map(item => {
          const Icon = item.icon
          return (
            <NavLink key={item.to} to={item.to} end={item.end} onClick={closeTools} className={({ isActive }) => cx(styles.tab, isActive && !toolsOpen && styles.active)}>
              <Icon size={21} strokeWidth={1.9} aria-hidden="true" />{item.label}
            </NavLink>
          )
        })}
        <button className={cx(styles.tab, (toolsOpen || onToolPage) && styles.active)} onClick={() => setToolsOpen(o => !o)} onMouseDown={e => e.stopPropagation()} aria-expanded={toolsOpen} aria-haspopup="dialog">
          <LayoutGrid size={21} strokeWidth={1.9} aria-hidden="true" />Tools
        </button>
        <NavLink to={PROFILE.to} onClick={closeTools} className={({ isActive }) => cx(styles.tab, isActive && !toolsOpen && styles.active)}>
          <UserRound size={21} strokeWidth={1.9} aria-hidden="true" />Profile
        </NavLink>
      </nav>

      {toolsOpen && <ToolsSheet onClose={closeTools} theme={theme} onToggleTheme={onToggleTheme} onSignOut={onSignOut} />}
    </div>
  )
}
