import { useState, useEffect, useRef } from "react"
import axios from "axios"
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router"
import { MarketTicker } from "./components/layout/MarketTicker"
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
import { THEMES } from "./theme/themes"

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

  // Dark mode
  const [darkMode, setDarkMode] = useState(() => {
    try { return localStorage.getItem("fm-dark") === "true" } catch { return false }
  })
  const T = THEMES[darkMode ? "dark" : "light"]

  useEffect(() => {
    document.body.style.background = T.bgSub
    document.body.style.color = T.text
    try { localStorage.setItem("fm-dark", darkMode) } catch { /* best effort: ignore */ }
  }, [darkMode, T])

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
  const tab = pageFromPath(location.pathname)
  const setTab = (key) => { if (pageFromPath(location.pathname) !== key) navigate(PAGE_PATHS[key] || "/") }
  const pathRef = useRef(location.pathname)
  useEffect(() => { pathRef.current = location.pathname }, [location.pathname])
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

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
    setWatchlist(prev => {
      if (prev.find(w => w.symbol === symbol)) return prev
      return [...prev, { symbol, name }]
    })
  }
  const isWatched = (symbol) => watchlist.some(w => w.symbol === symbol)

  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: "smooth" }) }, [messages])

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
      setMessages(p => [...p, { role: "bot", text: r.data.reply }])
    } catch (err) {
      setMessages(p => [...p, { role: "bot", text: `⚠️ ${chatErrorText(err)}` }])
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
      setStockData({ ...r.data.data, market_status: r.data.market_status, verdict: r.data.verdict, resolved: r.data.resolved, searched: r.data.searched, fetched_at: new Date() })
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
    } catch { alert("Couldn't calculate tax right now. Please try again.") }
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
    } catch { alert("Couldn't calculate the SIP right now. Please try again.") }
    finally { setSipLoading(false) }
  }

  const tabs = [{ key: "home", label: "Home", icon: "🏠" }, { key: "chat", label: "AI Chat", icon: "💬" }, { key: "stocks", label: "Stocks", icon: "📊" }, { key: "screener", label: "Screener", icon: "🔍" }, { key: "news", label: "News", icon: "📰" }, { key: "compare", label: "Compare", icon: "⚖️" }, { key: "tax", label: "Tax", icon: "🧾" }, { key: "sip", label: "SIP", icon: "📈" }, { key: "profile", label: "Profile", icon: "👤" }]

  // Loading check
  if (!authChecked) {
    return (
      <div style={{ minHeight: "100vh", background: T.bgSub, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>💰</div>
          <div style={{ fontSize: 14, color: T.textSub }}>Loading FinMate AI...</div>
        </div>
      </div>
    )
  }

  // Not logged in — show auth screen
  if (!authUser) {
    return (
      <div style={{ background: T.bgSub, minHeight: "100vh", transition: "background 0.25s" }}>
        <div style={{ position: "fixed", top: 16, right: 16, zIndex: 999 }}>
          <button onClick={() => setDarkMode(!darkMode)}
            style={{ width: 36, height: 20, borderRadius: 12, background: darkMode ? T.accent : T.bgTer, border: `1px solid ${T.borderEm}`, position: "relative", transition: "background 0.25s", cursor: "pointer" }}>
            <span style={{ position: "absolute", top: 2, left: darkMode ? 17 : 2, width: 14, height: 14, borderRadius: "50%", background: darkMode ? "#fff" : T.textSub, transition: "left 0.2s", fontSize: 8, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {darkMode ? "🌙" : "☀️"}
            </span>
          </button>
        </div>
        <AuthScreen onAuth={handleAuth} T={T} />
      </div>
    )
  }

  return (
    <div style={{ background: T.bgSub, minHeight: "100vh", color: T.text, transition: "background 0.25s, color 0.25s" }}>

      {/* First-login setup wizard */}
      {showSetup && profile && <OnboardingModal name={authUser?.name?.split(" ")[0]} initial={profile} onFinish={finishSetup} onSkip={skipSetup} T={T} />}

      {/* ── TOPBAR ── */}
      <div style={{ position: "sticky", top: 0, zIndex: 300, background: T.navBg, backdropFilter: "blur(12px)", borderBottom: `1px solid ${T.border}`, padding: "0 20px", height: 52, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, transition: "background 0.25s, border-color 0.25s" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <span style={{ fontSize: 20 }}>💰</span>
          <span style={{ fontSize: 15, fontWeight: 600, color: T.text }}>FinMate</span>
          <span style={{ fontSize: 15, fontWeight: 600, color: T.accent }}>AI</span>
          <span className="desktop-only" style={{ fontSize: 10, color: T.accent, background: T.accentBg, padding: "2px 8px", borderRadius: 20, fontWeight: 600, marginLeft: 2 }}>BETA</span>
        </div>

        <nav className="desktop-only" style={{ gap: 2 }}>
          {tabs.map(tab_ => (
            <button key={tab_.key} onClick={() => setTab(tab_.key)} style={{ padding: "6px 14px", borderRadius: 7, fontSize: 13, fontWeight: 500, background: tab === tab_.key ? T.bgTer : "transparent", color: tab === tab_.key ? T.text : T.textSub, border: `1px solid ${tab === tab_.key ? T.border : "transparent"}`, transition: "all 0.15s" }}>
              {tab_.icon} {tab_.label}
            </button>
          ))}
        </nav>

        {/* Right controls */}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>

          {/* Dark mode toggle */}
          <button onClick={() => setDarkMode(!darkMode)}
            title={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            style={{ width: 36, height: 20, borderRadius: 12, background: darkMode ? T.accent : T.bgTer, border: `1px solid ${T.borderEm}`, position: "relative", transition: "background 0.25s", flexShrink: 0, cursor: "pointer" }}>
            <span style={{ position: "absolute", top: 2, left: darkMode ? 17 : 2, width: 14, height: 14, borderRadius: "50%", background: darkMode ? "#fff" : T.textSub, transition: "left 0.2s", fontSize: 8, display: "flex", alignItems: "center", justifyContent: "center" }}>
              {darkMode ? "🌙" : "☀️"}
            </span>
          </button>

          {/* User pill — avatar + name, click → profile */}
          <button className="desktop-only" onClick={() => setTab("profile")}
            style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 12px 5px 6px", borderRadius: 20, border: `1px solid ${T.border}`, background: T.bgSub, cursor: "pointer", transition: "all 0.15s" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.background = T.accentBg }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.background = T.bgSub }}>
            <div style={{ width: 24, height: 24, borderRadius: "50%", background: T.accent, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, color: "#fff", flexShrink: 0 }}>
              {authUser?.name?.charAt(0)?.toUpperCase() || "U"}
            </div>
            <span style={{ fontSize: 12, fontWeight: 500, color: T.text }}>{authUser?.name?.split(" ")[0]}</span>
          </button>

          {/* Sign out (desktop; mobile has it in the menu) */}
          <button className="desktop-only" onClick={logout} title="Sign out"
            style={{ alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: 20, border: `1px solid ${T.border}`, background: T.bgSub, fontSize: 12, color: T.textSub, cursor: "pointer", transition: "all 0.15s" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.redBd; e.currentTarget.style.color = T.red }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
            🚪 Sign out
          </button>

          {/* Mobile hamburger */}
          <button className="mobile-only" onClick={() => setMobileMenuOpen(!mobileMenuOpen)} style={{ fontSize: 20, padding: 4, color: T.textSub }}>
            {mobileMenuOpen ? "✕" : "☰"}
          </button>
        </div>
      </div>

      {/* Mobile menu */}
      {mobileMenuOpen && (
        <div className="mobile-only fade-in" style={{ position: "fixed", top: 52, left: 0, right: 0, bottom: 0, background: T.bg, zIndex: 250, flexDirection: "column", padding: 16, gap: 4 }}>
          {tabs.map(tab_ => (
            <button key={tab_.key} onClick={() => { setTab(tab_.key); setMobileMenuOpen(false) }}
              style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 16px", borderRadius: 10, fontSize: 14, fontWeight: 500, background: tab === tab_.key ? T.accentBg : "transparent", color: tab === tab_.key ? T.accent : T.text, width: "100%", transition: "all 0.15s" }}>
              <span style={{ fontSize: 20 }}>{tab_.icon}</span> {tab_.label}
            </button>
          ))}
          <div style={{ marginTop: "auto", padding: "12px 0" }}>
            <button onClick={() => { setDarkMode(!darkMode); setMobileMenuOpen(false) }} style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", borderRadius: 10, fontSize: 14, color: T.text, width: "100%" }}>
              <span style={{ fontSize: 20 }}>{darkMode ? "☀️" : "🌙"}</span> {darkMode ? "Light mode" : "Dark mode"}
            </button>
            <button onClick={logout}
              style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", borderRadius: 10, fontSize: 14, color: T.red, width: "100%", border: `1px solid ${T.redBd}`, background: T.redBg, marginTop: 4 }}>
              <span style={{ fontSize: 20 }}>🚪</span> Sign out
            </button>
            <button onClick={() => { setTab("profile"); setMobileMenuOpen(false) }} style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 16px", borderRadius: 10, fontSize: 14, color: T.text, width: "100%" }}>
              <span style={{ fontSize: 20 }}>👤</span> My Profile
            </button>
          </div>
        </div>
      )}

      {/* ── TICKER ── */}
      <div style={{ background: T.bg, borderBottom: `1px solid ${T.border}`, padding: "8px 20px", overflow: "hidden", transition: "background 0.25s" }}>
        <MarketTicker T={T} />
      </div>

      {/* ── PAGES ── */}
      <Routes>
        <Route path="/" element={<HomePage setTab={setTab} setInput={setInput} chatInputRef={chatInputRef} T={T} watchlist={watchlist} setWatchlist={setWatchlist} analyzeStock={analyzeStock} />} />
        <Route path="/chat" element={<ChatPage messages={messages} input={input} setInput={setInput} loading={chatLoading} sendMessage={sendMessage} onClearChat={clearChat} chatEndRef={chatEndRef} chatInputRef={chatInputRef} lastStockData={stockData} riskProfile={riskProfile} T={T} />} />
        <Route path="/stocks" element={<StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading} stockError={stockError} analyzeStock={analyzeStock} T={T} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />} />
        <Route path="/stocks/:symbol" element={
          <StockRoute analyzeStock={analyzeStock} stockData={stockData}>
            <StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading} stockError={stockError} analyzeStock={analyzeStock} T={T} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />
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

      {/* ── BOTTOM NAV (mobile) ── */}
      <div className="mobile-only" style={{ position: "fixed", bottom: 0, left: 0, right: 0, background: T.navBg, backdropFilter: "blur(10px)", borderTop: `1px solid ${T.border}`, zIndex: 200 }}>
        {tabs.map(tab_ => (
          <button key={tab_.key} onClick={() => setTab(tab_.key)}
            style={{ flex: 1, padding: "10px 4px", display: "flex", flexDirection: "column", alignItems: "center", gap: 3, fontSize: 10, fontWeight: 500, color: tab === tab_.key ? T.accent : T.textTer, transition: "color 0.15s", minWidth: 0 }}>
            <span style={{ fontSize: 18 }}>{tab_.icon}</span>
            {tab_.label}
          </button>
        ))}
      </div>

      {/* ── FOOTER ── */}
      <div style={{ borderTop: `1px solid ${T.border}`, padding: "14px 20px", textAlign: "center", background: T.bg, marginBottom: 60, transition: "background 0.25s" }}>
        <p style={{ fontSize: 11, color: T.textTer, lineHeight: 1.8 }}>
          💰 FinMate AI · Built by Ajay Singh | SAU · Data sourced via Yahoo Finance
        </p>
      </div>
    </div>
  )
}
