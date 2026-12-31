import { Suspense, lazy, useState, useEffect, useRef } from "react"
import axios from "axios"
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router"
import { Toaster, toast } from "sonner"
import { Moon, Sun } from "lucide-react"
import { AppShell } from "./components/layout/AppShell"
import { CommandPalette } from "./components/layout/CommandPalette"
import { PublicShell } from "./components/layout/PublicShell"
import { buildStockContext } from "./features/chat/chatUtils"
import { useChat } from "./features/chat/useChat"
import { OnboardingModal } from "./features/onboarding/OnboardingModal"
import { API, errorText, getToken, getUser, logout, setUser, userId } from "./lib/api"
import { EMPTY_LIST } from "./lib/format"
import { clearLegacyPrefs, isOnboardingSkipped, legacyPatch, readLegacyPrefs, skipOnboarding } from "./lib/prefs"
import { AuthScreen } from "./pages/Auth"
import { HomePage } from "./pages/Home"
import { useTheme } from "./theme/theme"

// Pages other than Home load on first visit, so the first screen downloads less.
const page = (load, name) => lazy(() => load().then(m => ({ default: m[name] })))
const CalendarPage = page(() => import("./pages/Calendar"), "CalendarPage")
const ChatPage     = page(() => import("./pages/Chat"), "ChatPage")
const ComparePage  = page(() => import("./pages/Compare"), "ComparePage")
const LearnPage    = page(() => import("./pages/Learn"), "LearnPage")
const LessonPage   = page(() => import("./pages/Learn"), "LessonPage")
const NewsPage     = page(() => import("./pages/News"), "NewsPage")
const PaperPage    = page(() => import("./pages/Paper"), "PaperPage")
const ProfilePage  = page(() => import("./pages/Profile"), "ProfilePage")
const ScreenerPage = page(() => import("./pages/Screener"), "ScreenerPage")
const SipPage      = page(() => import("./pages/Sip"), "SipPage")
const StocksPage   = page(() => import("./pages/Stocks"), "StocksPage")
const TaxPage      = page(() => import("./pages/Tax"), "TaxPage")

function PageSkeleton() {
  return (
    <div className="page" role="status" aria-label="Loading page">
      {[120, 80, 200, 160].map((h, i) => <div key={i} className="sk" style={{ height: h, marginBottom: 12 }} />)}
    </div>
  )
}

// ─── ROUTES ───────────────────────────────────────────────────────
// Each page has its own URL, so refresh, the back button and shared links keep you on it.

// /stocks/:symbol — when the URL's symbol changes (link, refresh, back button), open that
// analysis unless it is already the one shown. `ready` is false until the account's settings
// have loaded: the report must use the saved report style.
function StockRoute({ ready, analyzeStock, stockData, children }) {
  const { symbol } = useParams()
  const handled = useRef(null)
  useEffect(() => {
    if (!ready || !symbol || handled.current === symbol) return
    handled.current = symbol
    const wanted = symbol.toUpperCase()
    const shown = [stockData?.symbol, stockData?.searched].map(v => (v || "").toUpperCase())
    if (!shown.includes(wanted)) analyzeStock(symbol)
  }, [ready, symbol, stockData, analyzeStock])
  return children
}

// /learn/:lessonId: a fresh page (quiz answers and all) for each lesson.
function LessonRoute(props) {
  const { lessonId } = useParams()
  return <LessonPage key={lessonId} lessonId={lessonId} {...props} />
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
  const [profileTried, setProfileTried] = useState(false)   // loaded, or failed to load
  const [showSetup, setShowSetup] = useState(false)
  const [profileKey, setProfileKey] = useState(0)   // remounts the Profile page after the wizard saves
  const riskProfile  = profile?.risk_profile ?? "moderate"
  const tradingStyle = profile?.trading_style ?? "swing"
  const watchlist    = profile?.watchlist ?? EMPTY_LIST

  // Nav: the page comes from the URL
  const navigate = useNavigate()
  const location = useLocation()
  // Lessons work logged out; "Sign in" there shows the sign-in form on the same address,
  // so signing in lands back on the lesson.
  const onLearn = /^\/learn(\/|$)/.test(location.pathname)
  const [signingIn, setSigningIn] = useState(false)
  const signIn = () => { setSigningIn(true); window.scrollTo(0, 0) }
  const pathRef = useRef(location.pathname)
  useEffect(() => { pathRef.current = location.pathname }, [location.pathname])

  // Chats: the list, each chat's messages and sending (features/chat/useChat.js)
  const chat = useChat(uid)
  const { loadList: loadChats } = chat
  const [input, setInput] = useState("")
  const chatInputRef = useRef(null)
  useEffect(() => { if (uid !== undefined) loadChats() }, [uid, loadChats])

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

  // Load the account profile whenever a user is signed in.
  useEffect(() => {
    if (uid === undefined) return
    let cancelled = false
    axios.get(`${API}/auth/me`).then(r => {
      if (cancelled) return
      const p = r.data.profile
      setProfile(p)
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
      .finally(() => { if (!cancelled) setProfileTried(true) })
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

  const addToWatchlist = (symbol, name) => {
    if (!profile) return
    if (watchlist.some(w => w.symbol === symbol)) { toast(`${symbol} is already on your watchlist`); return }
    setWatchlist(prev => prev.some(w => w.symbol === symbol) ? prev : [...prev, { symbol, name }])
    toast.success("Added to watchlist", { description: name ? `${name} (${symbol})` : symbol })
  }
  const isWatched = (symbol) => watchlist.some(w => w.symbol === symbol)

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
    } catch (err) {
      setStockError(err.response?.status === 404 ? "Stock not found. Check the name or symbol and try again."
        : errorText(err, "The analysis didn't finish. Please try again in a minute."))
    }
    finally { setStockLoading(false) }
  }

  const calculateTax = async () => {
    setTaxLoading(true); setTaxResult(null)
    try {
      const inputs = { annual_salary: parseInt(taxForm.annual_salary) || 0, investments_80c: parseInt(taxForm.investments_80c) || 0, insurance_80d: parseInt(taxForm.insurance_80d) || 0, hra: parseInt(taxForm.hra) || 0 }
      const r = await axios.post(`${API}/tax`, inputs)
      setTaxResult({ ...r.data.result, inputs })   // the PDF lists what was entered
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
          <div style={{ width: 48, height: 48, margin: "0 auto 14px", borderRadius: 14, background: "var(--grad)", color: "var(--on-grad)", display: "grid", placeItems: "center", fontSize: 22, fontWeight: 800 }} aria-hidden="true">₹</div>
          <div style={{ fontSize: 14, color: "var(--sub)" }}>Loading FinMate AI…</div>
        </div>
      </div>
    )
  }

  // Not logged in: lessons are open to everyone, everything else needs an account
  if (!authUser && onLearn && !signingIn) {
    return (
      <>
        {backdrop}
        <PublicShell theme={theme} onToggleTheme={toggleTheme} onSignIn={signIn}>
          <Suspense fallback={<PageSkeleton />}>
            <Routes>
              <Route path="/learn" element={<LearnPage loggedIn={false} onSignIn={signIn} />} />
              <Route path="/learn/:lessonId" element={<LessonRoute loggedIn={false} onSignIn={signIn} />} />
            </Routes>
          </Suspense>
        </PublicShell>
        {toaster}
      </>
    )
  }
  if (!authUser) {
    return (
      <div style={{ minHeight: "100vh" }}>
        {backdrop}
        <button onClick={toggleTheme} className="icon-btn" aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          style={{ position: "fixed", top: 16, right: 16, zIndex: 20 }}>
          {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
        </button>
        <AuthScreen onAuth={handleAuth} aside={onLearn
          ? <button type="button" className="btn-ghost" onClick={() => setSigningIn(false)}>← Back to the lessons</button>
          : <Link to="/learn" className="btn-ghost">📚 Browse free lessons, no account needed</Link>} />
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

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} onNavigate={(to, options) => navigate(to, options)}
        conversations={chat.list.items}
        theme={theme} onToggleTheme={toggleTheme} onSignOut={logout}
        currentStock={onStockPage && stockData ? { symbol: stockData.symbol, name: stockData.name } : null}
        isWatched={isWatched} onAddToWatchlist={addToWatchlist} />

      <AppShell user={authUser} theme={theme} onToggleTheme={toggleTheme} onOpenPalette={() => setPaletteOpen(true)} onSignOut={logout}>
      {/* ── PAGES ── */}
      <Suspense fallback={<PageSkeleton />}>
      <Routes>
        <Route path="/" element={<HomePage profile={profile} chats={chat.list.items} setInput={setInput} chatInputRef={chatInputRef} watchlist={watchlist} setWatchlist={setWatchlist} />} />
        <Route path="/chat/:conversationId?" element={<ChatPage chat={chat} input={input} setInput={setInput} chatInputRef={chatInputRef} lastStockData={stockData} extraContext={buildStockContext(stockData, stockReport)} riskProfile={riskProfile} />} />
        <Route path="/stocks" element={<StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading} stockError={stockError} analyzeStock={analyzeStock} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />} />
        <Route path="/stocks/:symbol" element={
          <StockRoute ready={profileTried} analyzeStock={analyzeStock} stockData={stockData}>
            <StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading || !profileTried} stockError={stockError} analyzeStock={analyzeStock} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />
          </StockRoute>} />
        <Route path="/tax" element={<TaxPage taxForm={taxForm} setTaxForm={setTaxForm} taxResult={taxResult} taxLoading={taxLoading} calculateTax={calculateTax} />} />
        <Route path="/sip" element={<SipPage sipMode={sipMode} setSipMode={setSipMode} sipForm={sipForm} setSipForm={setSipForm} sipResult={sipResult} sipLoading={sipLoading} calculateSip={calculateSip} />} />
        <Route path="/news" element={<NewsPage />} />
        <Route path="/calendar" element={<CalendarPage watchlist={watchlist} />} />
        <Route path="/paper" element={<PaperPage />} />
        <Route path="/compare" element={<ComparePage />} />
        <Route path="/screener" element={<ScreenerPage />} />
        <Route path="/learn" element={<LearnPage loggedIn />} />
        <Route path="/learn/:lessonId" element={<LessonRoute loggedIn />} />
        <Route path="/profile" element={(profile
        ? <ProfilePage key={profileKey} authUser={authUser} profile={profile} onSaveProfile={updateProfile} onGoalsChange={setGoals} onRerunSetup={() => setShowSetup(true)} chatCount={chat.list.items.length} watchlist={watchlist} />
        : <PageSkeleton />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>

      </AppShell>
      {toaster}
    </>
  )
}
