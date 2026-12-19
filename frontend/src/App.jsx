import { useState, useEffect, useRef } from "react"
import axios from "axios"
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router"
import { Toaster, toast } from "sonner"
import { Moon, Sun } from "lucide-react"
import { AppShell } from "./components/layout/AppShell"
import { CommandPalette } from "./components/layout/CommandPalette"
import { Skeleton } from "./components/ui/primitives"
import { WELCOME_MESSAGE, chatErrorText, historyToMessages } from "./features/chat/chatUtils"
import { OnboardingModal } from "./features/onboarding/OnboardingModal"
import { API, getToken, getUser, logout, setUser, userId } from "./lib/api"
import { EMPTY_LIST } from "./lib/format"
import { clearLegacyPrefs, isOnboardingSkipped, legacyPatch, readLegacyPrefs, skipOnboarding } from "./lib/prefs"
import { AuthScreen } from "./pages/Auth"
import { ChatPage } from "./pages/Chat"
import { ComparePage } from "./pages/Compare"
import { HomePage } from "./pages/Home"
import { NewsPage } from "./pages/News"
import { ProfilePage } from "./pages/Profile"
import { ScreenerPage } from "./pages/Screener"
import { SipPage } from "./pages/Sip"
import { StocksPage } from "./pages/Stocks"
import { TaxPage } from "./pages/Tax"
import { T } from "./theme/themes"
import { useTheme } from "./theme/theme"

// ─── ROUTES ───────────────────────────────────────────────────────
// Each page has its own URL, so refresh, the back button and shared links keep you on it.
const PAGE_PATHS = {
  home: "/", chat: "/chat", stocks: "/stocks", screener: "/screener", news: "/news",
  compare: "/compare", tax: "/tax", sip: "/sip", profile: "/profile",
}
const pageFromPath = (pathname) => {
  const first = pathname.split("/")[1] || "home"
  return PAGE_PATHS[first] ? first : "home"
}

// /stocks/:symbol — when the URL's symbol changes (link, refresh, back button), open that
// analysis unless it is already the one shown.
function StockRoute({ analyzeStock, stockData, children }) {
  const { symbol } = useParams()
  const handled = useRef(null)
  useEffect(() => {
    if (!symbol || handled.current === symbol) return
    handled.current = symbol
    const wanted = symbol.toUpperCase()
    const shown = [stockData?.symbol, stockData?.searched].map(v => (v || "").toUpperCase())
    if (!shown.includes(wanted)) analyzeStock(symbol)
  }, [symbol, stockData, analyzeStock])
  return children
}

// ─── ROOT APP ─────────────────────────────────────────────────────
export default function App() {
  // ── Auth state ──
  const [authUser, setAuthUser] = useState(() => getUser())
  const [authChecked, setAuthChecked] = useState(() => !getToken())   // nothing to verify without a token

  // Verify token on mount
  useEffect(() => {
    if (!getToken()) return
    axios.get(`${API}/auth/me`)
      .then(r => {
        const u = { id: userId(r.data.user), name: r.data.user.name, email: r.data.user.email }
        setAuthUser(u); setUser(u); setAuthChecked(true)
      })
      // A rejected token (401) is handled by the interceptor. Any other failure
      // (backend asleep, network down) keeps the saved session instead of logging out.
      .catch(() => setAuthChecked(true))
  }, [])

  const handleAuth = (user) => { setAuthUser(user) }
  const uid = userId(authUser)

  // Light / dark theme (tokens in theme/tokens.css; T maps to them)
  const { theme, toggleTheme } = useTheme(uid)

  // Command palette: Ctrl+K / ⌘K anywhere
  const [paletteOpen, setPaletteOpen] = useState(false)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPaletteOpen(o => !o) }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  // Account profile from the server: the one source for salary, expenses, goals,
  // risk profile, trading style and watchlist. null until loaded.
  const [profile, setProfile] = useState(null)
  const [showSetup, setShowSetup] = useState(false)
  const [profileKey, setProfileKey] = useState(0)   // remounts the Profile page after the wizard saves
  const riskProfile  = profile?.risk_profile ?? "moderate"
  const tradingStyle = profile?.trading_style ?? "swing"
  const watchlist    = profile?.watchlist ?? EMPTY_LIST

  // Nav: the page comes from the URL
  const navigate = useNavigate()
  const location = useLocation()
  const setTab = (key) => { if (pageFromPath(location.pathname) !== key) navigate(PAGE_PATHS[key] || "/") }
  const pathRef = useRef(location.pathname)
  useEffect(() => { pathRef.current = location.pathname }, [location.pathname])

  // Chat state
  const [messages, setMessages] = useState([WELCOME_MESSAGE])
  const [input, setInput] = useState("")
  const [chatLoading, setChatLoading] = useState(false)
  const chatEndRef = useRef(null)
  const chatInputRef = useRef(null)

  // Stock state
  const [symbol, setSymbol] = useState("")
  const [suggestions, setSuggestions] = useState([])
  const [stockData, setStockData] = useState(null)
  const [stockReport, setStockReport] = useState("")
  const [stockLoading, setStockLoading] = useState(false)
  const [stockError, setStockError] = useState("")

  // Tax
  const [taxForm, setTaxForm] = useState({ annual_salary: "", investments_80c: "", insurance_80d: "", hra: "" })
  const [taxResult, setTaxResult] = useState(null)
  const [taxLoading, setTaxLoading] = useState(false)

  // SIP
  const [sipMode, setSipMode] = useState("calculate")
  const [sipForm, setSipForm] = useState({ monthly_investment: "5000", annual_return: "12", years: "10", target_amount: "1000000", goal_return: "12", goal_years: "10" })
  const [sipResult, setSipResult] = useState(null)
  const [sipLoading, setSipLoading] = useState(false)

  // Load the account profile and saved chat whenever a user is signed in.
  useEffect(() => {
    if (uid === undefined) return
    let cancelled = false
    axios.get(`${API}/auth/me`).then(r => {
      if (cancelled) return
      const p = r.data.profile
      setProfile(p)
      setMessages(historyToMessages(p.conversation))
      if (!p.salary && !isOnboardingSkipped(uid)) setShowSetup(true)
      // Move settings that older versions kept only in this browser onto the account.
      const local = readLegacyPrefs(uid)
      const patch = legacyPatch(local, p)
      const localList = Array.isArray(local.watchlist) ? local.watchlist.filter(w => w && w.symbol) : []
      const uploads = []
      if (Object.keys(patch).length) {
        uploads.push(axios.post(`${API}/auth/update-profile`, patch).then(r2 => {
          if (!cancelled) setProfile(prev => prev && { ...prev, risk_profile: r2.data.profile.risk_profile, trading_style: r2.data.profile.trading_style })
        }))
      }
      if (localList.length && !p.watchlist.length) {
        uploads.push(axios.put(`${API}/watchlist`, { watchlist: localList }).then(r3 => {
          if (!cancelled) setProfile(prev => prev && { ...prev, watchlist: r3.data.watchlist })
        }))
      }
      Promise.all(uploads).then(() => clearLegacyPrefs(uid)).catch(() => {})   // on failure, try again next load
    }).catch(() => {})   // a 401 is handled by the interceptor; otherwise retry on next load
    return () => { cancelled = true }
  }, [uid])

  // Save profile fields (any subset) to the account, then keep the server's copy.
  const updateProfile = async (patch) => {
    const r = await axios.post(`${API}/auth/update-profile`, patch)
    const saved = r.data.profile
    // p && : before the profile has loaded, never create a partial one (its empty
    // watchlist could then be saved over the real one); the load brings the saved copy.
    setProfile(p => p && ({ ...p, salary: saved.salary, expenses: saved.expenses, risk_profile: saved.risk_profile, trading_style: saved.trading_style, goals: saved.goals }))
    return saved
  }
  const setGoals = (goals) => setProfile(p => p && { ...p, goals })

  const saveTradingStyle = (s) => {
    setProfile(p => p && { ...p, trading_style: s })   // instant; the server copy follows
    updateProfile({ trading_style: s }).catch(() => {})
  }

  // Setup wizard
  const finishSetup = async (patch, goal) => {
    await updateProfile(patch)
    if (goal) { const r = await axios.post(`${API}/goals`, goal); setGoals(r.data.goals) }
    setShowSetup(false); setProfileKey(k => k + 1)
  }
  const skipSetup = () => { skipOnboarding(uid); setShowSetup(false) }

  // Watchlist: changed here, saved to the account (so it follows you to other devices).
  const watchlistDirty = useRef(false)
  const setWatchlist = (update) => {
    if (!profile) return                                  // not loaded yet: never overwrite the saved list
    watchlistDirty.current = true
    setProfile(p => p && { ...p, watchlist: typeof update === "function" ? update(p.watchlist || []) : update })
  }
  useEffect(() => {
    if (!watchlistDirty.current) return
    watchlistDirty.current = false
    axios.put(`${API}/watchlist`, { watchlist }).catch(() => {})
  }, [watchlist])

  const clearChat = async () => {
    await axios.delete(`${API}/chat/history`)
    setMessages([WELCOME_MESSAGE])
  }

  const addToWatchlist = (symbol, name) => {
    if (!profile) return
    if (watchlist.some(w => w.symbol === symbol)) { toast(`${symbol} is already on your watchlist`); return }
    setWatchlist(prev => prev.some(w => w.symbol === symbol) ? prev : [...prev, { symbol, name }])
    toast.success("Added to watchlist", { description: name ? `${name} (${symbol})` : symbol })
  }
  const isWatched = (symbol) => watchlist.some(w => w.symbol === symbol)

  // Once a reply has been revealed word by word, show it plainly from then on.
  const markRevealed = (i) => setMessages(p => p[i]?.fresh ? p.map((m, j) => j === i ? { ...m, fresh: false } : m) : p)

  // Autocomplete (skipped once when analyzeStock fills the box itself)
  const skipSuggestRef = useRef(false)
  useEffect(() => {
    if (skipSuggestRef.current) { skipSuggestRef.current = false; return }
    const short = symbol.length < 2
    const t = setTimeout(async () => {
      if (short) { setSuggestions([]); return }
      try { const r = await axios.get(`${API}/search/${encodeURIComponent(symbol)}`); setSuggestions(r.data.results) } catch { setSuggestions([]) }
    }, short ? 0 : 300)
    return () => clearTimeout(t)
  }, [symbol])

  // ── UPGRADED sendMessage — CA + Broker AI ──
  const sendMessage = async () => {
    if (!input.trim()) return
    const userMsg = input; setInput("")
    setMessages(p => [...p, { role: "user", text: userMsg }])
    setChatLoading(true)

    // Build stock context string if a stock was analyzed
    const stockContext = stockData ? `
LAST ANALYZED STOCK (use this data to answer stock-related questions):
Symbol: ${stockData.symbol}
Company: ${stockData.name}
Current Price: ${stockData.currency} ${stockData.current_price}
Sector: ${stockData.sector}
Change 1D: ${stockData.price_change_1d}%  | 1M: ${stockData.price_change_1m}%  | 1Y: ${stockData.price_change_1y}%
RSI: ${stockData.rsi} (${stockData.rsi_signal})
MACD: ${stockData.macd_signal}
MA50: ${stockData.ma50} | MA200: ${stockData.ma200}
Support: ${stockData.support} | Resistance: ${stockData.resistance}
Trend: ${stockData.trend}
P/E: ${stockData.pe_ratio} | EPS: ${stockData.eps}
Market Cap: ${stockData.market_cap}
AI Report Summary: ${stockReport ? stockReport.substring(0, 500) + "..." : "N/A"}
` : ""

    try {
      const r = await axios.post(`${API}/chat`, {
        message       : userMsg,
        extra_context : stockContext,
      })
      setMessages(p => [...p, { role: "bot", text: r.data.reply, fresh: true }])   // fresh: shown word by word once
    } catch (err) {
      setMessages(p => [...p, { role: "bot", text: chatErrorText(err), error: true }])
    } finally { setChatLoading(false) }
  }

  const analyzeStock = async (sym, styleOverride) => {
    const s = sym || symbol; if (!s.trim()) return
    const style = styleOverride || tradingStyle
    if (s !== symbol) skipSuggestRef.current = true
    setSymbol(s); setSuggestions([]); setStockLoading(true)
    setStockData(null); setStockReport(""); setStockError("")
    try {
      const r = await axios.get(`${API}/analyze/${encodeURIComponent(s.trim())}`, { params: { trading_style: style } })
      setStockData({ ...r.data.data, market_status: r.data.market_status, verdict: r.data.verdict, resolved: r.data.resolved, searched: r.data.searched, fetched_at: new Date(), trading_style: style })
      setStockReport(r.data.report)
      // On the Stocks page, put the analysed symbol in the URL (/stocks/RELIANCE.NS).
      const target = `/stocks/${encodeURIComponent(r.data.symbol)}`
      const here = pathRef.current
      if (here.startsWith("/stocks") && here !== target) {
        // Replace (not add) history when this refines the same request, e.g. /stocks/hdfc%20life
        const asked = decodeURIComponent(here.slice("/stocks/".length)).toUpperCase()
        navigate(target, { replace: here === "/stocks" || asked === s.trim().toUpperCase() })
      }
    } catch { setStockError("Stock not found. Check the name or symbol and try again.") }
    finally { setStockLoading(false) }
  }

  const calculateTax = async () => {
    setTaxLoading(true); setTaxResult(null)
    try {
      const r = await axios.post(`${API}/tax`, { annual_salary: parseInt(taxForm.annual_salary) || 0, investments_80c: parseInt(taxForm.investments_80c) || 0, insurance_80d: parseInt(taxForm.insurance_80d) || 0, hra: parseInt(taxForm.hra) || 0 })
      setTaxResult(r.data.result)
    } catch { toast.error("Couldn't calculate tax right now. Please try again.") }
    finally { setTaxLoading(false) }
  }

  const calculateSip = async () => {
    setSipLoading(true); setSipResult(null)
    try {
      const payload = sipMode === "calculate"
        ? { mode: "calculate", monthly_investment: parseInt(sipForm.monthly_investment) || 0, annual_return: parseFloat(sipForm.annual_return) || 12, years: parseInt(sipForm.years) || 10 }
        : { mode: "goal", target_amount: parseInt(sipForm.target_amount) || 0, annual_return: parseFloat(sipForm.goal_return) || 12, years: parseInt(sipForm.goal_years) || 10 }
      const r = await axios.post(`${API}/sip`, payload)
      setSipResult(r.data)
    } catch { toast.error("Couldn't calculate the SIP right now. Please try again.") }
    finally { setSipLoading(false) }
  }

  const toaster = <Toaster theme={theme} position="bottom-right" closeButton mobileOffset={{ bottom: 80 }} />
  const backdrop = <div className="fm-backdrop" aria-hidden="true"><i /><i /><i /></div>

  // Loading check
  if (!authChecked) {
    return (
      <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {backdrop}
        <div style={{ textAlign: "center" }} role="status">
          <div style={{ width: 48, height: 48, margin: "0 auto 14px", borderRadius: 14, background: "var(--grad)", color: "#fff", display: "grid", placeItems: "center", fontSize: 22, fontWeight: 800 }} aria-hidden="true">₹</div>
          <div style={{ fontSize: 14, color: T.textSub }}>Loading FinMate AI…</div>
        </div>
      </div>
    )
  }

  // Not logged in — show auth screen
  if (!authUser) {
    return (
      <div style={{ minHeight: "100vh" }}>
        {backdrop}
        <button onClick={toggleTheme} className="icon-btn" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          style={{ position: "fixed", top: 16, right: 16, zIndex: 20 }}>
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <AuthScreen onAuth={handleAuth} />
        {toaster}
      </div>
    )
  }

  const onStockPage = location.pathname.startsWith("/stocks")
  return (
    <>
      {backdrop}

      {/* First-login setup wizard */}
      {showSetup && profile && <OnboardingModal name={authUser?.name?.split(" ")[0]} initial={profile} onFinish={finishSetup} onSkip={skipSetup} />}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onNavigate={(to) => navigate(to)}
        theme={theme} onToggleTheme={toggleTheme} onSignOut={logout}
        currentStock={onStockPage && stockData ? { symbol: stockData.symbol, name: stockData.name } : null}
        isWatched={isWatched} onAddToWatchlist={addToWatchlist} />

      <AppShell user={authUser} theme={theme} onToggleTheme={toggleTheme} onOpenPalette={() => setPaletteOpen(true)} onSignOut={logout}>
      {/* ── PAGES ── */}
      <Routes>
        <Route path="/" element={<HomePage profile={profile} messageCount={messages.length - 1} setInput={setInput} chatInputRef={chatInputRef} watchlist={watchlist} setWatchlist={setWatchlist} />} />
        <Route path="/chat" element={<ChatPage messages={messages} input={input} setInput={setInput} loading={chatLoading} sendMessage={sendMessage} onClearChat={clearChat} chatEndRef={chatEndRef} chatInputRef={chatInputRef} lastStockData={stockData} riskProfile={riskProfile} onRevealed={markRevealed} />} />
        <Route path="/stocks" element={<StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading} stockError={stockError} analyzeStock={analyzeStock} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />} />
        <Route path="/stocks/:symbol" element={
          <StockRoute analyzeStock={analyzeStock} stockData={stockData}>
            <StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading} stockError={stockError} analyzeStock={analyzeStock} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />
          </StockRoute>} />
        <Route path="/tax" element={<TaxPage taxForm={taxForm} setTaxForm={setTaxForm} taxResult={taxResult} taxLoading={taxLoading} calculateTax={calculateTax} T={T} />} />
        <Route path="/sip" element={<SipPage sipMode={sipMode} setSipMode={setSipMode} sipForm={sipForm} setSipForm={setSipForm} sipResult={sipResult} sipLoading={sipLoading} calculateSip={calculateSip} T={T} />} />
        <Route path="/news" element={<NewsPage T={T} />} />
        <Route path="/compare" element={<ComparePage T={T} analyzeStock={analyzeStock} setTab={setTab} />} />
        <Route path="/screener" element={<ScreenerPage T={T} analyzeStock={analyzeStock} setTab={setTab} />} />
        <Route path="/profile" element={(profile
        ? <ProfilePage key={profileKey} authUser={authUser} profile={profile} onSaveProfile={updateProfile} onGoalsChange={setGoals} onRerunSetup={() => setShowSetup(true)} messageCount={messages.length - 1} T={T} watchlist={watchlist} analyzeStock={analyzeStock} setTab={setTab} />
        : <div style={{ maxWidth: 720, margin: "0 auto", padding: "20px 20px 80px" }}>
            {[120, 80, 200, 160].map((h, i) => <Skeleton key={i} h={h} T={T} style={{ marginBottom: 12 }} />)}
          </div>)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      </AppShell>
      {toaster}
    </>
  )
}
