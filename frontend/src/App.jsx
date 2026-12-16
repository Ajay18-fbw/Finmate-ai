import { useState, useEffect, useRef } from "react"
import axios from "axios"

// Backend address: set VITE_API_URL (see frontend/.env.example); falls back to local dev.
const API = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "")

// Tax rules year shown in the UI; keep in step with DEFAULT_FY in tax_calculator.py.
const TAX_YEAR_LABEL = "Tax year 2026-27"

// ─── Auth helpers ─────────────────────────────────────────────────
const getToken  = ()    => { try { return localStorage.getItem("fm-token") }  catch { return null } }
const setToken  = (t)   => { try { localStorage.setItem("fm-token", t) }      catch { /* best effort: ignore */ } }
const clearAuth = ()    => { try { localStorage.removeItem("fm-token"); localStorage.removeItem("fm-user") } catch { /* best effort: ignore */ } }
const getUser   = ()    => { try { return JSON.parse(localStorage.getItem("fm-user") || "null") } catch { return null } }
const setUser   = (u)   => { try { localStorage.setItem("fm-user", JSON.stringify(u)) } catch { /* best effort: ignore */ } }
// /auth/login returns {id}, /auth/me returns {user_id}
const userId    = (u)   => (u ? (u.id ?? u.user_id) : undefined)

// Sign out everywhere: drop the session and reload so no in-memory state
// (chat, last stock, watchlist) carries over to the next person.
const logout = () => { clearAuth(); window.location.reload() }

// The account (server) is the one source for watchlist, risk profile and trading
// style. Older versions kept them in this browser as "<key>:<userId>" (or plain
// "<key>"); readLegacyPrefs reads those so they can be moved to the account once.
const prefKey = (base, uid) => `${base}:${uid}`
const parsePref = (raw) => { try { return JSON.parse(raw) } catch { return raw } } // old values were plain strings
const LEGACY_PREFS = { watchlist: "fm-watchlist", risk_profile: "fm-risk", trading_style: "fm-trading-style" }
const readLegacyPrefs = (uid) => {
  const found = {}
  try {
    for (const [field, base] of Object.entries(LEGACY_PREFS)) {
      const raw = localStorage.getItem(prefKey(base, uid)) ?? localStorage.getItem(base)
      if (raw !== null) found[field] = parsePref(raw)
    }
  } catch { /* best effort: ignore */ }
  return found
}
// Called only once the account has them, so a failed upload loses nothing.
const clearLegacyPrefs = (uid) => {
  try { for (const base of Object.values(LEGACY_PREFS)) { localStorage.removeItem(prefKey(base, uid)); localStorage.removeItem(base) } } catch { /* best effort: ignore */ }
}
// What to copy to the account: only where the account still has its default.
const legacyPatch = (local, profile) => {
  const patch = {}
  if (["conservative", "aggressive"].includes(local.risk_profile) && profile.risk_profile === "moderate") patch.risk_profile = local.risk_profile
  if (["intraday", "positional", "longterm"].includes(local.trading_style) && profile.trading_style === "swing") patch.trading_style = local.trading_style
  return patch
}

// "Skip for now" on the setup wizard is remembered per user in this browser.
const onboardingKey = (uid) => `fm-onboarding-skipped:${uid}`
const isOnboardingSkipped = (uid) => { try { return localStorage.getItem(onboardingKey(uid)) === "1" } catch { return false } }
const skipOnboarding = (uid) => { try { localStorage.setItem(onboardingKey(uid), "1") } catch { /* best effort: ignore */ } }

const EMPTY_LIST = []
// Chat errors are always shown in plain English, whatever language the chat is in.
function chatErrorText(err) {
  if (!err.response) return "Couldn't reach the FinMate server. Check your internet connection and try again."
  const { status, data } = err.response
  if (status === 422) return "That message couldn't be sent. Please keep it under 2,000 characters."
  if (status === 429) return "Too many messages at once. Please wait a moment and try again."
  if (typeof data?.detail === "string") return data.detail
  return "Something went wrong. Please try again."
}

const WELCOME_MESSAGE = {
  role: "bot",
  text: "Hello! 💰 I'm FinMate AI — your personal CA, broker and financial advisor.\n\nAsk me about:\n• Analysing a stock\n• Tax planning\n• SIPs and investing\n\nI give advice with specific numbers, not just theory. Write in English or Hindi, and I'll reply in the same language."
}
// Saved conversation ({role: user|assistant, content}) -> chat bubbles
const historyToMessages = (conversation) => [
  WELCOME_MESSAGE,
  ...(conversation || []).map(m => ({ role: m.role === "assistant" ? "bot" : "user", text: m.content })),
]
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`

// Axios auth interceptor — auto-attach token to every request
axios.interceptors.request.use(cfg => {
  const token = getToken()
  if (token) cfg.headers["Authorization"] = `Bearer ${token}`
  return cfg
})
// Log out only when a stored session is rejected. A 401 from the login or
// register form just means wrong credentials and must reach the form's error message.
const AUTH_FORM_PATHS = ["/auth/login", "/auth/register"]
axios.interceptors.response.use(
  r => r,
  err => {
    const h = err.config?.headers
    const sentToken = !!(h && (typeof h.get === "function" ? h.get("Authorization") : h.Authorization))
    const isAuthForm = AUTH_FORM_PATHS.some(p => (err.config?.url || "").includes(p))
    if (err.response?.status === 401 && sentToken && !isAuthForm) logout()
    return Promise.reject(err)
  }
)

// ─── Fonts + Base Styles ─────────────────────────────────────────
if (typeof document !== "undefined" && !document.getElementById("fm-styles")) {
  const link = document.createElement("link")
  link.rel = "stylesheet"
  link.href = "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;600&display=swap"
  document.head.appendChild(link)

  const s = document.createElement("style")
  s.id = "fm-styles"
  s.innerHTML = `
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { font-size: 14px; }
    body { font-family: 'Inter', -apple-system, sans-serif; transition: background 0.25s, color 0.25s; }

    @keyframes fadeUp    { from{opacity:0;transform:translateY(10px)} to{opacity:1;transform:translateY(0)} }
    @keyframes fadeIn    { from{opacity:0} to{opacity:1} }
    @keyframes shimmer   { 0%{background-position:-600px 0} 100%{background-position:600px 0} }
    @keyframes ticker    { 0%{transform:translateX(0)} 100%{transform:translateX(-50%)} }
    @keyframes pulse     { 0%,100%{opacity:1} 50%{opacity:0.35} }
    @keyframes bounce3   { 0%,80%,100%{transform:translateY(0)} 40%{transform:translateY(-7px)} }
    @keyframes slideDown { from{opacity:0;transform:translateY(-8px)} to{opacity:1;transform:translateY(0)} }
    @keyframes scaleIn   { from{opacity:0;transform:scale(0.96)} to{opacity:1;transform:scale(1)} }

    .fade-up   { animation: fadeUp  0.3s ease both; }
    .fade-in   { animation: fadeIn  0.2s ease both; }
    .scale-in  { animation: scaleIn 0.2s ease both; }

    ::-webkit-scrollbar { width:4px; height:4px; }
    ::-webkit-scrollbar-track { background:transparent; }
    ::-webkit-scrollbar-thumb { background:#d1d5db; border-radius:4px; }

    input,textarea,button,select { font-family:inherit; }
    button { cursor:pointer; border:none; background:none; }
    input[type=range] { cursor:pointer; }

    .desktop-only { display:flex !important; }
    .mobile-only  { display:none  !important; }
    @media(max-width:768px){
      .desktop-only { display:none  !important; }
      .mobile-only  { display:flex  !important; }
      .two-col   { grid-template-columns:1fr !important; }
      .three-col { grid-template-columns:1fr 1fr !important; }
      .four-col  { grid-template-columns:1fr 1fr !important; }
      .six-col   { grid-template-columns:repeat(3,1fr) !important; }
    }
    @media(max-width:480px){
      .three-col { grid-template-columns:1fr !important; }
      .six-col   { grid-template-columns:repeat(2,1fr) !important; }
    }
  `
  document.head.appendChild(s)
}

// ─── Theme tokens ────────────────────────────────────────────────
const THEMES = {
  light: {
    bg:        "#ffffff",
    bgSub:     "#f7f7f8",
    bgTer:     "#f0f0f2",
    text:      "#0a0a0a",
    textSub:   "#6b7280",
    textTer:   "#9ca3af",
    accent:    "#2563eb",
    accentBg:  "#eff6ff",
    accentHov: "#1d4ed8",
    green:     "#16a34a",
    greenBg:   "#f0fdf4",
    greenBd:   "#bbf7d0",
    red:       "#dc2626",
    redBg:     "#fef2f2",
    redBd:     "#fecaca",
    amber:     "#d97706",
    amberBg:   "#fffbeb",
    amberBd:   "#fde68a",
    border:    "rgba(0,0,0,0.08)",
    borderEm:  "rgba(0,0,0,0.15)",
    shadow:    "0 2px 12px rgba(0,0,0,0.07)",
    mono:      "'JetBrains Mono', monospace",
    chartGrid: "rgba(0,0,0,0.05)",
    chartText: "#9ca3af",
    navBg:     "rgba(255,255,255,0.95)",
    skeletonA: "#f0f0f0",
    skeletonB: "#e0e0e0",
  },
  dark: {
    bg:        "#111111",
    bgSub:     "#1a1a1a",
    bgTer:     "#222222",
    text:      "#f1f1f1",
    textSub:   "#9ca3af",
    textTer:   "#6b7280",
    accent:    "#3b82f6",
    accentBg:  "#1e3a5f",
    accentHov: "#2563eb",
    green:     "#22c55e",
    greenBg:   "#052e16",
    greenBd:   "#166534",
    red:       "#ef4444",
    redBg:     "#2d0a0a",
    redBd:     "#7f1d1d",
    amber:     "#f59e0b",
    amberBg:   "#1c1408",
    amberBd:   "#78350f",
    border:    "rgba(255,255,255,0.08)",
    borderEm:  "rgba(255,255,255,0.14)",
    shadow:    "0 2px 20px rgba(0,0,0,0.4)",
    mono:      "'JetBrains Mono', monospace",
    chartGrid: "rgba(255,255,255,0.05)",
    chartText: "#6b7280",
    navBg:     "rgba(17,17,17,0.96)",
    skeletonA: "#1e1e1e",
    skeletonB: "#2a2a2a",
  }
}

// ─── Helpers ─────────────────────────────────────────────────────
const fmt = v => (!v && v !== 0) || v === "N/A" ? "—" : typeof v === "number" ? v.toLocaleString("en-IN", { maximumFractionDigits: 2 }) : v
const pct = v => { if (!v && v !== 0) return "—"; const n = parseFloat(v); return `${n >= 0 ? "▲" : "▼"} ${Math.abs(n).toFixed(2)}%` }
const clrVal = (v, T) => parseFloat(v) >= 0 ? T.green : T.red

// The backend reads the report's FINAL_VERDICT line (see verdict.py). No verdict -> no badge,
// rather than guessing from words in the text.
const VERDICT_COLOR = { BUY: "green", BULLISH: "green", HOLD: "amber", NEUTRAL: "amber", SELL: "red", AVOID: "red", BEARISH: "red" }
function getVerdict(verdict) {
  const k = VERDICT_COLOR[verdict]
  return k ? { text: verdict, k } : null
}

// ─── Shared primitives ───────────────────────────────────────────
function Card({ children, style, onClick, T }) {
  const [hov, setHov] = useState(false)
  return (
    <div onClick={onClick}
      onMouseEnter={() => onClick && setHov(true)}
      onMouseLeave={() => onClick && setHov(false)}
      style={{
        background: T.bg, border: `1px solid ${hov ? T.borderEm : T.border}`,
        borderRadius: 12, padding: "16px 18px",
        boxShadow: hov ? T.shadow : "none",
        cursor: onClick ? "pointer" : "default",
        transition: "border-color 0.15s, box-shadow 0.15s",
        ...style
      }}>
      {children}
    </div>
  )
}

function SLabel({ children, T }) {
  return <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 10 }}>{children}</div>
}

function Badge({ children, color, bg, border, T }) {
  return (
    <span style={{
      display: "inline-flex", alignItems: "center",
      fontSize: 11, fontWeight: 600, padding: "3px 10px", borderRadius: 20,
      color: color || T.textSub, background: bg || T.bgSub,
      border: `1px solid ${border || T.border}`
    }}>{children}</span>
  )
}

function Btn({ children, onClick, loading, full, style, T }) {
  const [hov, setHov] = useState(false)
  return (
    <button onClick={onClick} disabled={loading}
      onMouseEnter={() => setHov(true)} onMouseLeave={() => setHov(false)}
      style={{
        display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
        padding: "10px 20px", borderRadius: 8, fontSize: 13, fontWeight: 500,
        background: loading ? T.textTer : hov ? T.accentHov : T.accent,
        color: "#fff", width: full ? "100%" : undefined,
        transition: "background 0.15s", ...style
      }}>
      {loading ? <ThinkDots /> : children}
    </button>
  )
}

function ThinkDots({ label }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
      {label && <span style={{ fontSize: 12 }}>{label}</span>}
      {[0, 0.15, 0.3].map((d, i) => (
        <span key={i} style={{ width: 5, height: 5, borderRadius: "50%", background: "#fff", display: "inline-block", animation: `bounce3 1s ${d}s ease infinite` }} />
      ))}
    </span>
  )
}

function FInput({ value, onChange, onKeyDown, placeholder, type = "text", T, style }) {
  const [foc, setFoc] = useState(false)
  return (
    <input type={type} value={value} onChange={onChange} onKeyDown={onKeyDown} placeholder={placeholder}
      onFocus={() => setFoc(true)} onBlur={() => setFoc(false)}
      style={{
        width: "100%", padding: "10px 14px", fontSize: 13,
        border: `1px solid ${foc ? T.accent : T.borderEm}`,
        boxShadow: foc ? `0 0 0 3px ${T.accent}22` : "none",
        borderRadius: 8, background: T.bg, color: T.text, outline: "none",
        transition: "border-color 0.15s, box-shadow 0.15s",
        ...style
      }}
    />
  )
}

function DataRow({ label, value, color, T }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "7px 0", borderBottom: `1px solid ${T.border}` }}>
      <span style={{ fontSize: 12, color: T.textSub }}>{label}</span>
      <span style={{ fontSize: 12, fontWeight: 500, color: color || T.text, fontFamily: T.mono }}>{value || "—"}</span>
    </div>
  )
}

function Skeleton({ h, T, style }) {
  return (
    <div style={{
      height: h || 20, borderRadius: 8,
      background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`,
      backgroundSize: "600px 100%",
      animation: "shimmer 1.4s ease infinite",
      ...style
    }} />
  )
}

// ─── ENHANCED Candlestick Chart ───────────────────────────────────
function CandlestickChart({ chartData, T }) {
  const { labels = [], open = [], high = [], low = [], close = [] } = chartData || {}
  const [hoverIdx, setHoverIdx] = useState(null)
  const svgRef = useRef(null)

  if (!close || close.length < 2) return (
    <div style={{ padding: 24, textAlign: "center", color: T.textTer, fontSize: 12 }}>Chart data unavailable</div>
  )

  const W = 560, H = 160, padT = 16, padB = 24, padL = 52, padR = 12
  const allVals = [...high, ...low]
  const minV = Math.min(...allVals), maxV = Math.max(...allVals), range = maxV - minV || 1
  const n = close.length
  const slot = (W - padL - padR) / n
  const cw = Math.min(slot * 0.55, 18)
  const y = v => padT + ((maxV - v) / range) * (H - padT - padB)
  const x = i => padL + i * slot + slot / 2

  // Y axis labels
  const yTicks = 4
  const yLabels = Array.from({ length: yTicks + 1 }, (_, i) => {
    const val = minV + (range * i) / yTicks
    return { val: val.toFixed(val > 1000 ? 0 : 2), y: y(val) }
  })

  const handleMouseMove = (e) => {
    const rect = svgRef.current?.getBoundingClientRect()
    if (!rect) return
    const mouseX = (e.clientX - rect.left) * (W / rect.width)
    const idx = Math.round((mouseX - padL) / slot)
    if (idx >= 0 && idx < n) setHoverIdx(idx)
    else setHoverIdx(null)
  }

  const hi = hoverIdx !== null ? hoverIdx : null

  return (
    <div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: 160, cursor: "crosshair" }}
        preserveAspectRatio="none"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}>

        {/* Grid lines */}
        {yLabels.map((l, i) => (
          <line key={i} x1={padL} y1={l.y} x2={W - padR} y2={l.y} stroke={T.chartGrid} strokeWidth="1" />
        ))}

        {/* Y axis labels */}
        {yLabels.map((l, i) => (
          <text key={i} x={padL - 6} y={l.y + 4} textAnchor="end" fontSize={9} fill={T.chartText} fontFamily={T.mono}>{l.val}</text>
        ))}

        {/* Candles */}
        {close.map((_, i) => {
          const isUp = close[i] >= open[i]
          const color = isUp ? T.green : T.red
          const cx = x(i)
          const bT = y(Math.max(open[i], close[i]))
          const bB = y(Math.min(open[i], close[i]))
          const isHov = hi === i
          return (
            <g key={i} opacity={hi !== null && !isHov ? 0.4 : 1} style={{ transition: "opacity 0.1s" }}>
              <line x1={cx} y1={y(high[i])} x2={cx} y2={y(low[i])} stroke={color} strokeWidth={isHov ? 2 : 1.5} />
              <rect x={cx - cw / 2} y={bT} width={cw} height={Math.max(bB - bT, 1.5)}
                fill={isUp ? color : color} stroke={color} strokeWidth="0.5"
                rx="1" opacity={isHov ? 1 : 0.85}
              />
              {isHov && <line x1={cx} y1={padT} x2={cx} y2={H - padB} stroke={T.accent} strokeWidth="1" strokeDasharray="3 3" />}
            </g>
          )
        })}

        {/* X axis labels */}
        {[0, Math.floor(n / 2), n - 1].map(i => (
          <text key={i} x={x(i)} y={H - 4} textAnchor="middle" fontSize={9} fill={T.chartText} fontFamily={T.mono}>{labels[i]}</text>
        ))}
      </svg>

      {/* Hover tooltip */}
      {hi !== null && (
        <div className="fade-in" style={{
          background: T.bgSub, border: `1px solid ${T.borderEm}`, borderRadius: 8,
          padding: "8px 12px", marginTop: 6, display: "flex", gap: 16, flexWrap: "wrap"
        }}>
          <span style={{ fontSize: 11, color: T.textSub }}>🕐 {labels[hi]}</span>
          {[["O", open[hi]], ["H", high[hi]], ["L", low[hi]], ["C", close[hi]]].map(([k, v]) => (
            <span key={k} style={{ fontSize: 11, fontFamily: T.mono }}>
              <span style={{ color: T.textTer }}>{k}: </span>
              <span style={{ color: k === "C" ? clrVal(close[hi] - open[hi], T) : T.text, fontWeight: 500 }}>{v?.toFixed(2)}</span>
            </span>
          ))}
          <span style={{ fontSize: 11, color: close[hi] >= open[hi] ? T.green : T.red, fontWeight: 600 }}>
            {close[hi] >= open[hi] ? "▲" : "▼"} {Math.abs(((close[hi] - open[hi]) / open[hi]) * 100).toFixed(2)}%
          </span>
        </div>
      )}

      <div style={{ display: "flex", gap: 14, justifyContent: "center", marginTop: 8 }}>
        {[["Bullish", T.green], ["Bearish", T.red]].map(([l, c]) => (
          <span key={l} style={{ fontSize: 10, color: c, display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ width: 8, height: 8, background: c, borderRadius: 1, display: "inline-block" }} /> {l}
          </span>
        ))}
      </div>
    </div>
  )
}


// ─── AUTH SCREEN ──────────────────────────────────────────────────
function AuthScreen({ onAuth, T }) {
  const [mode, setMode]       = useState("login")   // "login" | "register"
  const [name, setName]       = useState("")
  const [email, setEmail]     = useState("")
  const [password, setPass]   = useState("")
  const [showPass, setShowP]  = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState("")
  const [success, setSuccess] = useState("")

  const submit = async () => {
    setError(""); setSuccess("")
    if (!email.trim() || !password.trim()) { setError("Email and password are required"); return }
    if (mode === "register" && !name.trim()) { setError("Name is required"); return }
    if (password.length < 6) { setError("Password must be at least 6 characters"); return }

    setLoading(true)
    try {
      const endpoint = mode === "login" ? "/auth/login" : "/auth/register"
      const payload  = mode === "login"
        ? { email: email.trim(), password }
        : { name: name.trim(), email: email.trim(), password }

      const r = await axios.post(`${API}${endpoint}`, payload)
      setToken(r.data.token)
      setUser(r.data.user)
      if (mode === "register") setSuccess("Account created! Welcome " + r.data.user.name)
      setTimeout(() => onAuth(r.data.user), 500)
    } catch (err) {
      const raw = err.response?.data?.detail || ""
      if (!raw || raw.includes("truncate") || raw.includes("bcrypt") || raw.includes("72")) {
        setError("Something went wrong. Please try again.")
      } else if (raw.includes("already registered")) {
        setError("This email is already registered. Please sign in.")
      } else if (raw.includes("Invalid email or password")) {
        setError("Incorrect email or password. Please try again.")
      } else {
        setError(raw)
      }
    } finally { setLoading(false) }
  }

  return (
    <div style={{ minHeight: "100vh", background: T.bgSub, display: "flex", alignItems: "center", justifyContent: "center", padding: 20, transition: "background 0.25s" }}>
      <div className="scale-in" style={{ width: "100%", maxWidth: 420 }}>

        {/* Logo */}
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>💰</div>
          <div style={{ fontSize: 22, fontWeight: 600, color: T.text, marginBottom: 4 }}>
            FinMate<span style={{ color: T.accent }}>AI</span>
          </div>
          <div style={{ fontSize: 13, color: T.textSub }}>India's AI-powered CA + Broker — Personal Finance Advisor</div>
        </div>

        {/* Card */}
        <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 16, padding: "28px 28px 24px", boxShadow: T.shadow }}>

          {/* Mode toggle */}
          <div style={{ display: "flex", background: T.bgSub, borderRadius: 10, padding: 3, marginBottom: 24, border: `1px solid ${T.border}` }}>
            {[["login", "Sign In"], ["register", "Create Account"]].map(([m, label]) => (
              <button key={m} onClick={() => { setMode(m); setError(""); setSuccess("") }}
                style={{ flex: 1, padding: "9px", borderRadius: 8, fontSize: 13, fontWeight: 500, border: mode === m ? `1px solid ${T.border}` : "none", background: mode === m ? T.bg : "transparent", color: mode === m ? T.text : T.textSub, transition: "all 0.15s", boxShadow: mode === m ? T.shadow : "none" }}>
                {label}
              </button>
            ))}
          </div>

          {/* Fields */}
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {mode === "register" && (
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Full Name</label>
                <AuthInput value={name} onChange={setName} placeholder="e.g. Ajay Singh" T={T} onEnter={submit} />
              </div>
            )}
            <div>
              <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Email Address</label>
              <AuthInput value={email} onChange={setEmail} placeholder="you@example.com" type="email" T={T} onEnter={submit} />
            </div>
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
                <label style={{ fontSize: 12, fontWeight: 500, color: T.textSub }}>Password</label>
                {mode === "login" && <span style={{ fontSize: 11, color: T.accent, cursor: "pointer" }}>Forgot password?</span>}
              </div>
              <div style={{ position: "relative" }}>
                <AuthInput value={password} onChange={setPass} placeholder="Min 6 characters" type={showPass ? "text" : "password"} T={T} onEnter={submit} />
                <button onClick={() => setShowP(!showPass)} style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", fontSize: 16, color: T.textTer, background: "none", border: "none", cursor: "pointer" }}>
                  {showPass ? "🙈" : "👁️"}
                </button>
              </div>
            </div>
          </div>

          {/* Error / Success */}
          {error && (
            <div className="fade-in" style={{ marginTop: 14, padding: "10px 14px", background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 8, fontSize: 12, color: T.red }}>
              ❌ {error}
            </div>
          )}
          {success && (
            <div className="fade-in" style={{ marginTop: 14, padding: "10px 14px", background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 8, fontSize: 12, color: T.green }}>
              ✅ {success}
            </div>
          )}

          {/* Submit */}
          <button onClick={submit} disabled={loading}
            style={{ width: "100%", marginTop: 20, padding: "12px", background: loading ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 500, border: "none", cursor: loading ? "not-allowed" : "pointer", transition: "background 0.15s", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
            {loading
              ? <><ThinkDots /> {mode === "login" ? "Signing in..." : "Creating account..."}</>
              : mode === "login" ? "Sign In →" : "Create Account →"
            }
          </button>

          {/* Terms */}
          {mode === "register" && (
            <div style={{ fontSize: 11, color: T.textTer, textAlign: "center", marginTop: 12, lineHeight: 1.6 }}>
              By creating an account, you acknowledge this app is a financial tool, not registered investment advice.
            </div>
          )}
        </div>

        <div style={{ textAlign: "center", marginTop: 20 }}>
          <div style={{ fontSize: 12, color: T.textTer }}>
            AI by Groq · Data via Yahoo Finance
          </div>
        </div>
      </div>
    </div>
  )
}

function AuthInput({ value, onChange, placeholder, type = "text", T, onEnter }) {
  const [foc, setFoc] = useState(false)
  return (
    <input type={type} value={value}
      onChange={e => onChange(e.target.value)}
      onKeyDown={e => e.key === "Enter" && onEnter?.()}
      onFocus={() => setFoc(true)} onBlur={() => setFoc(false)}
      placeholder={placeholder}
      style={{ width: "100%", padding: "11px 14px", fontSize: 13, border: `1px solid ${foc ? T.accent : T.borderEm}`, boxShadow: foc ? `0 0 0 3px ${T.accent}22` : "none", borderRadius: 8, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
    />
  )
}

// ─── Market Ticker ────────────────────────────────────────────────
function MarketTicker({ T }) {
  const [stocks, setStocks] = useState([])
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    const go = async () => { try { const r = await axios.get(`${API}/ticker`); setStocks(r.data.data) } catch { /* best effort: ignore */ } }
    go(); const iv = setInterval(go, 60000); return () => clearInterval(iv)
  }, [])
  if (!stocks.length) return <div style={{ fontSize: 11, color: T.textSub }}>Loading market data...</div>
  const items = [...stocks, ...stocks]
  return (
    <div style={{ overflow: "hidden" }} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div style={{ display: "flex", gap: 28, animation: paused ? "none" : "ticker 32s linear infinite", whiteSpace: "nowrap" }}>
        {items.map((s, i) => (
          <span key={i} style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <span style={{ fontWeight: 500, color: T.text }}>{s.name}</span>
            {s.price ? <span style={{ fontSize: 11, fontFamily: T.mono, color: T.textSub }}>₹{s.price.toLocaleString("en-IN")}</span> : null}
            <span style={{ fontSize: 10, fontWeight: 600, padding: "1px 7px", borderRadius: 12, color: s.val >= 0 ? T.green : T.red, background: s.val >= 0 ? T.greenBg : T.redBg }}>
              {s.val >= 0 ? "▲" : "▼"} {Math.abs(s.val).toFixed(2)}%
            </span>
          </span>
        ))}
      </div>
    </div>
  )
}

// ─── SETUP WIZARD (first login) ───────────────────────────────────
// Asks for the numbers the AI needs, so advice uses the user's real income,
// expenses, risk appetite and goals instead of guesses.
const RISK_CHOICES = [
  { key: "conservative", icon: "🛡️", label: "Conservative", desc: "Capital protection first. FD, PPF, debt funds." },
  { key: "moderate",     icon: "⚖️", label: "Moderate",     desc: "Balanced mix of equity and debt." },
  { key: "aggressive",   icon: "🚀", label: "Aggressive",   desc: "Maximum growth. Stocks, small-cap. High risk." },
]
const STYLE_CHOICES = [
  { key: "intraday",   icon: "⚡", label: "Intraday",   desc: "Same day" },
  { key: "swing",      icon: "🔄", label: "Swing",      desc: "2–10 days" },
  { key: "positional", icon: "📅", label: "Positional", desc: "Weeks to months" },
  { key: "longterm",   icon: "🌱", label: "Long-term",  desc: "1+ year" },
]

function ChoiceCard({ selected, onClick, icon, label, desc, T }) {
  return (
    <div onClick={onClick}
      style={{ padding: "12px 14px", borderRadius: 10, cursor: "pointer", border: `2px solid ${selected ? T.accent : T.border}`, background: selected ? T.accentBg : T.bgSub, transition: "all 0.15s", display: "flex", alignItems: "flex-start", gap: 10 }}>
      <span style={{ fontSize: 20 }}>{icon}</span>
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: selected ? T.accent : T.text, marginBottom: 2 }}>{label}</div>
        <div style={{ fontSize: 12, color: T.textSub, lineHeight: 1.5 }}>{desc}</div>
      </div>
    </div>
  )
}

function NumberField({ label, value, onChange, placeholder, T }) {
  return (
    <div>
      <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>{label}</label>
      <input type="number" min="0" inputMode="numeric" value={value} placeholder={placeholder}
        onChange={e => onChange(e.target.value)}
        style={{ width: "100%", padding: "10px 14px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 8, background: T.bg, color: T.text, outline: "none" }} />
    </div>
  )
}

function OnboardingModal({ name, initial, onFinish, onSkip, T }) {
  const [step, setStep]       = useState(0)
  const [salary, setSalary]   = useState(initial.salary ? String(initial.salary) : "")
  const [expenses, setExp]    = useState(initial.expenses ? String(initial.expenses) : "")
  const [risk, setRisk]       = useState(initial.risk_profile || "moderate")
  const [style, setStyle]     = useState(initial.trading_style || "swing")
  const [goalName, setGName]  = useState("")
  const [goalAmt, setGAmt]    = useState("")
  const [goalYear, setGYear]  = useState(String(new Date().getFullYear() + 5))
  const [saving, setSaving]   = useState(false)
  const [error, setError]     = useState("")

  const salaryNum = parseInt(salary) || 0
  const expNum    = parseInt(expenses) || 0
  const titles = ["Your monthly money", "Your risk appetite", "How you invest in stocks", "Your first goal (optional)"]
  const canNext = step !== 0 || salaryNum > 0

  const finish = async (withGoal) => {
    setSaving(true); setError("")
    const goal = withGoal && goalName.trim() && parseFloat(goalAmt) > 0
      ? { name: goalName.trim(), target_amount: parseFloat(goalAmt), target_year: parseInt(goalYear) || null, saved_amount: 0 }
      : null
    try {
      await onFinish({ salary: salaryNum, expenses: expNum, risk_profile: risk, trading_style: style }, goal)
    } catch {
      setError("Couldn't save. Check your connection and try again.")
      setSaving(false)
    }
  }

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <div className="scale-in" style={{ background: T.bg, border: `1px solid ${T.borderEm}`, borderRadius: 16, padding: 26, maxWidth: 500, width: "100%", maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", gap: 6, marginBottom: 18 }}>
          {titles.map((_, i) => <div key={i} style={{ flex: 1, height: 4, borderRadius: 4, background: i <= step ? T.accent : T.bgTer }} />)}
        </div>
        <div style={{ fontSize: 11, color: T.textTer, marginBottom: 4 }}>Step {step + 1} of {titles.length}</div>
        <div style={{ fontSize: 18, fontWeight: 600, color: T.text, marginBottom: 6 }}>{step === 0 ? `Welcome, ${name || "there"} 👋` : titles[step]}</div>

        {step === 0 && (
          <>
            <p style={{ fontSize: 13, color: T.textSub, lineHeight: 1.6, marginBottom: 16 }}>
              FinMate gives advice using your real numbers. This takes under a minute, and you can change anything later on the Profile page.
            </p>
            <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 10 }}>
              <NumberField label="Monthly take-home income (₹)" value={salary} onChange={setSalary} placeholder="e.g. 60000" T={T} />
              <NumberField label="Monthly expenses (₹)" value={expenses} onChange={setExp} placeholder="e.g. 35000" T={T} />
            </div>
            {salaryNum > 0 && (
              <div style={{ fontSize: 12, color: salaryNum >= expNum ? T.green : T.red, marginBottom: 6 }}>
                {salaryNum >= expNum ? `You can save about ${inr(salaryNum - expNum)} a month.` : "Expenses are higher than income — FinMate can help with that."}
              </div>
            )}
          </>
        )}

        {step === 1 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 10 }}>
            {RISK_CHOICES.map(({ key, ...c }) => <ChoiceCard key={key} selected={risk === key} onClick={() => setRisk(key)} {...c} T={T} />)}
          </div>
        )}

        {step === 2 && (
          <>
            <p style={{ fontSize: 13, color: T.textSub, marginBottom: 12 }}>Stock reports are written for this holding period.</p>
            <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              {STYLE_CHOICES.map(({ key, ...c }) => <ChoiceCard key={key} selected={style === key} onClick={() => setStyle(key)} {...c} T={T} />)}
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <p style={{ fontSize: 13, color: T.textSub, marginBottom: 12 }}>A house, a car, an emergency fund, retirement… FinMate will tell you how much to save each month.</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Goal</label>
                <input value={goalName} onChange={e => setGName(e.target.value)} placeholder="e.g. Emergency fund" maxLength={80}
                  style={{ width: "100%", padding: "10px 14px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 8, background: T.bg, color: T.text, outline: "none" }} />
              </div>
              <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <NumberField label="Amount needed (₹)" value={goalAmt} onChange={setGAmt} placeholder="e.g. 300000" T={T} />
                <NumberField label="By year" value={goalYear} onChange={setGYear} placeholder="e.g. 2030" T={T} />
              </div>
            </div>
          </>
        )}

        {error && <div style={{ fontSize: 12, color: T.red, marginTop: 12 }}>{error}</div>}

        <div style={{ display: "flex", gap: 8, marginTop: 20 }}>
          {step > 0 && (
            <button onClick={() => setStep(step - 1)} disabled={saving}
              style={{ padding: "11px 18px", border: `1px solid ${T.borderEm}`, borderRadius: 10, fontSize: 13, color: T.text, background: T.bg }}>
              ← Back
            </button>
          )}
          {step < titles.length - 1 ? (
            <Btn onClick={() => canNext && setStep(step + 1)} full T={T} style={{ padding: 11, borderRadius: 10, opacity: canNext ? 1 : 0.5 }}>
              {canNext ? "Next →" : "Enter your monthly income"}
            </Btn>
          ) : (
            <Btn onClick={() => finish(true)} loading={saving} full T={T} style={{ padding: 11, borderRadius: 10 }}>
              {goalName.trim() ? "Save goal & finish ✓" : "Finish ✓"}
            </Btn>
          )}
        </div>
        <div style={{ textAlign: "center", marginTop: 12 }}>
          <button onClick={onSkip} disabled={saving} style={{ fontSize: 12, color: T.textTer, textDecoration: "underline", background: "none", border: "none", cursor: "pointer" }}>
            Skip for now — set this up later in Profile
          </button>
        </div>
      </div>
    </div>
  )
}

// ─── HOME PAGE ────────────────────────────────────────────────────
function HomePage({ setTab, setInput, chatInputRef, T, watchlist, setWatchlist, analyzeStock }) {
  const features = [
    { icon: "💬", title: "AI Financial Advisor", desc: "CA + Broker level personalized advice", tab: "chat" },
    { icon: "📊", title: "Stock Analysis",        desc: "AI-powered Buy / Hold / Sell reports",  tab: "stocks" },
    { icon: "🧾", title: "Tax Calculator",        desc: `Old vs New regime — ${TAX_YEAR_LABEL}`, tab: "tax" },
    { icon: "📈", title: "SIP Planner",           desc: "Goal planning & returns calculator",    tab: "sip" },
  ]
  const quickAsks = ["How to start a SIP?", "Best 80C investment options?", "What is an emergency fund?", "ELSS vs PPF — which is better?"]
  return (
    <div style={{ maxWidth: 860, margin: "0 auto", padding: "32px 20px 80px" }}>
      <div className="fade-up" style={{ textAlign: "center", marginBottom: 36 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.accent, textTransform: "uppercase", letterSpacing: "2px", marginBottom: 10 }}>
          AI-Powered · CA + Broker Intelligence
        </div>
        <h1 style={{ fontSize: 34, fontWeight: 600, color: T.text, lineHeight: 1.2, marginBottom: 10, letterSpacing: "-0.5px" }}>
          Your Personal CA, Broker<br />& Financial Advisor — in One.
        </h1>
        <p style={{ fontSize: 14, color: T.textSub, marginBottom: 22, lineHeight: 1.7, maxWidth: 480, margin: "0 auto 22px" }}>
          Stock entry/exit levels, tax planning, SIP calculations — ask anything in English or Hindi.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap", marginBottom: 22 }}>
          {quickAsks.map((q, i) => (
            <button key={i} onClick={() => { setInput(q); setTab("chat"); setTimeout(() => chatInputRef.current?.focus(), 100) }}
              style={{ padding: "7px 16px", border: `1px solid ${T.border}`, borderRadius: 20, fontSize: 12, color: T.textSub, background: T.bg, transition: "all 0.15s" }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent; e.currentTarget.style.background = T.accentBg }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub; e.currentTarget.style.background = T.bg }}>
              {q}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <Btn onClick={() => setTab("chat")} T={T} style={{ padding: "11px 24px" }}>Ask FinMate AI →</Btn>
          <button onClick={() => setTab("stocks")}
            style={{ padding: "11px 24px", border: `1px solid ${T.borderEm}`, borderRadius: 8, fontSize: 13, color: T.text, background: T.bg, transition: "background 0.15s" }}
            onMouseEnter={e => e.currentTarget.style.background = T.bgSub}
            onMouseLeave={e => e.currentTarget.style.background = T.bg}>
            Analyze a Stock
          </button>
        </div>
      </div>

      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 20 }}>
        {features.map((f, i) => (
          <Card key={i} onClick={() => setTab(f.tab)} T={T} style={{ padding: "18px 20px", animationDelay: `${i * 0.06}s` }} className="fade-up">
            <div style={{ fontSize: 24, marginBottom: 10 }}>{f.icon}</div>
            <div style={{ fontSize: 14, fontWeight: 500, color: T.text, marginBottom: 4 }}>{f.title}</div>
            <div style={{ fontSize: 12, color: T.textSub, lineHeight: 1.6 }}>{f.desc}</div>
          </Card>
        ))}
      </div>

      <Card T={T} style={{ padding: 0, overflow: "hidden" }}>
        <div className="four-col" style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)" }}>
          {[["60+", "Symbols covered"], ["Groq", "AI engine"], [TAX_YEAR_LABEL.replace("Tax year ", ""), "Tax year"], ["Hi / En", "Languages"]].map(([v, l], i) => (
            <div key={i} style={{ padding: "16px 14px", textAlign: "center", borderRight: i < 3 ? `1px solid ${T.border}` : "none" }}>
              <div style={{ fontSize: 18, fontWeight: 600, color: T.accent, fontFamily: T.mono }}>{v}</div>
              <div style={{ fontSize: 11, color: T.textSub, marginTop: 3 }}>{l}</div>
            </div>
          ))}
        </div>
      </Card>

      <WatchlistSection watchlist={watchlist} setWatchlist={setWatchlist} analyzeStock={analyzeStock} setTab={setTab} T={T} />
    </div>
  )
}

// ─── CHAT PAGE — CA + BROKER LEVEL ───────────────────────────────
function ChatPage({ messages, input, setInput, loading, sendMessage, onClearChat, chatEndRef, chatInputRef, lastStockData, riskProfile, T }) {
  const [rows, setRows] = useState(1)
  const [clearing, setClearing] = useState(false)
  const hasHistory = messages.length > 1

  const clearChat = async () => {
    if (!window.confirm("Clear this conversation? FinMate will also forget it.")) return
    setClearing(true)
    try { await onClearChat() } catch { window.alert("Couldn't clear the chat. Please try again.") }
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
            onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px ${T.accent}22` }}
            onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
          />
          <Btn onClick={sendMessage} loading={loading} T={T} style={{ padding: "11px 18px", borderRadius: 10, flexShrink: 0, alignSelf: "flex-end" }}>
            Send →
          </Btn>
        </div>
        <div style={{ fontSize: 10, color: T.textTer, marginTop: 6 }}>Enter to send · Shift+Enter for new line</div>
      </div>
    </div>
  )
}

// ─── STOCKS PAGE ──────────────────────────────────────────────────
// One click analyses a well-known symbol in each market.
const QUICK_PICKS = {
  India:       [["RELIANCE.NS", "Reliance"], ["TCS.NS", "TCS"], ["HDFCBANK.NS", "HDFC Bank"], ["INFY.NS", "Infosys"], ["SBIN.NS", "SBI"], ["ITC.NS", "ITC"]],
  Indices:     [["^NSEI", "Nifty 50"], ["^BSESN", "Sensex"], ["^GSPC", "S&P 500"], ["^IXIC", "Nasdaq"]],
  US:          [["AAPL", "Apple"], ["MSFT", "Microsoft"], ["NVDA", "NVIDIA"], ["GOOGL", "Alphabet"], ["AMZN", "Amazon"], ["TSLA", "Tesla"]],
  Crypto:      [["BTC-USD", "Bitcoin"], ["ETH-USD", "Ethereum"], ["DOGE-USD", "Dogecoin"]],
  Forex:       [["INR=X", "USD/INR"], ["EURUSD=X", "EUR/USD"], ["GBPUSD=X", "GBP/USD"], ["JPY=X", "USD/JPY"]],
  Commodities: [["GC=F", "Gold"], ["SI=F", "Silver"], ["CL=F", "Crude oil"], ["NG=F", "Natural gas"]],
}
function StocksPage({ symbol, setSymbol, suggestions, stockData, stockReport, stockLoading, stockError, analyzeStock, T, addToWatchlist, isWatched, tradingStyle, setTradingStyle }) {
  const verdict = getVerdict(stockData?.verdict)
  // When the typed text was matched by prefix or Yahoo search, say what we picked.
  const resolvedNote = stockData?.resolved && ["prefix", "search"].includes(stockData.resolved.how)
    && String(stockData.searched || "").trim().toUpperCase() !== stockData.resolved.symbol.toUpperCase()
    ?`Showing ${stockData.resolved.name} (${stockData.resolved.symbol}) for “${stockData.searched}”`
    : null
  const [activeCategory, setActiveCategory] = useState("India")
  const ms = stockData?.market_status

  const styleOptions = [
    { key: "intraday",   icon: "⚡", label: "Intraday",   desc: "Same day" },
    { key: "swing",      icon: "🔄", label: "Swing",      desc: "2-10 days" },
    { key: "positional", icon: "📅", label: "Positional", desc: "Weeks-months" },
    { key: "longterm",   icon: "🌱", label: "Long-term",  desc: "1yr+" },
  ]
  const vColors = verdict ? { color: T[verdict.k], bg: T[`${verdict.k}Bg`], border: T[`${verdict.k}Bd`] } : null

  return (
    <div className="fade-in" style={{ maxWidth: 960, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>Stock Analysis</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Search any stock, crypto, forex, or commodity — AI-powered analysis.</p>
      </div>

      {/* Search */}
      <div style={{ position: "relative", marginBottom: 14 }}>
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 14, top: "50%", transform: "translateY(-50%)", fontSize: 15, color: T.textTer, pointerEvents: "none" }}>🔍</span>
          <input value={symbol} onChange={e => setSymbol(e.target.value)} onKeyDown={e => e.key === "Enter" && analyzeStock()}
            placeholder="Search — Apple, Reliance, TCS, Bitcoin, Gold, USD/INR..."
            style={{ width: "100%", padding: "13px 130px 13px 42px", fontSize: 14, border: `1px solid ${T.borderEm}`, borderRadius: 10, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
            onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px ${T.accent}22` }}
            onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
          />
          <Btn onClick={() => analyzeStock()} loading={stockLoading} T={T} style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", padding: "7px 16px", fontSize: 12, borderRadius: 7 }}>
            {stockLoading ? "..." : "Analyze →"}
          </Btn>
        </div>

        {suggestions.length > 0 && (
          <div className="scale-in" style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: T.bg, border: `1px solid ${T.borderEm}`, borderRadius: 10, boxShadow: T.shadow, zIndex: 200, overflow: "hidden" }}>
            {suggestions.map((s, i) => (
              <div key={i} onClick={() => analyzeStock(s.symbol)}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", cursor: "pointer", borderBottom: i < suggestions.length - 1 ? `1px solid ${T.border}` : "none", transition: "background 0.1s" }}
                onMouseEnter={e => e.currentTarget.style.background = T.bgSub}
                onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                <span style={{ fontSize: 13, fontWeight: 500, color: T.text }}>{s.name}</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <Badge T={T}>{s.symbol}</Badge>
                  <Badge color={T.accent} bg={T.accentBg} border={T.accent} T={T}>{s.exchange}</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Popular picks by market */}
      <div style={{ display: "flex", gap: 6, marginBottom: 8, flexWrap: "wrap" }}>
        {Object.keys(QUICK_PICKS).map(c => (
          <button key={c} onClick={() => setActiveCategory(c)}
            style={{ padding: "5px 14px", borderRadius: 16, fontSize: 12, fontWeight: 500, border: `1px solid ${activeCategory === c ? T.accent : T.border}`, background: activeCategory === c ? T.accentBg : T.bg, color: activeCategory === c ? T.accent : T.textSub, transition: "all 0.15s" }}>
            {c}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", gap: 6, marginBottom: 14, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 11, color: T.textTer }}>Popular:</span>
        {QUICK_PICKS[activeCategory].map(([sym, label]) => (
          <button key={sym} onClick={() => analyzeStock(sym)} disabled={stockLoading} title={sym}
            style={{ padding: "4px 11px", borderRadius: 14, fontSize: 12, border: `1px dashed ${T.borderEm}`, background: T.bg, color: T.text, cursor: "pointer" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.borderEm; e.currentTarget.style.color = T.text }}>
            {label}
          </button>
        ))}
      </div>

      {/* Trading Style Selector */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "12px 16px", marginBottom: 20 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <span style={{ fontSize: 12, fontWeight: 500, color: T.text }}>📋 AI Report Style</span>
            <span style={{ fontSize: 11, color: T.textTer, marginLeft: 8 }}>Report will be optimized for your trading style</span>
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {styleOptions.map(s => (
              <button key={s.key} onClick={() => setTradingStyle(s.key)}
                style={{ display: "flex", alignItems: "center", gap: 5, padding: "5px 12px", borderRadius: 16, fontSize: 12, fontWeight: 500, border: `2px solid ${tradingStyle === s.key ? T.accent : T.border}`, background: tradingStyle === s.key ? T.accentBg : T.bg, color: tradingStyle === s.key ? T.accent : T.textSub, cursor: "pointer", transition: "all 0.15s" }}>
                <span>{s.icon}</span>
                <span>{s.label}</span>
                <span style={{ fontSize: 10, color: tradingStyle === s.key ? T.accent : T.textTer }}>· {s.desc}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {stockError && (
        <div className="fade-in" style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "12px 16px", color: T.red, marginBottom: 16, fontSize: 13 }}>
          ❌ {stockError}
        </div>
      )}

      {stockLoading && (
        <div className="fade-in" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <Skeleton h={110} T={T} />
          <Skeleton h={180} T={T} />
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <Skeleton h={220} T={T} />
            <Skeleton h={220} T={T} />
          </div>
          <Skeleton h={160} T={T} />
          <div style={{ textAlign: "center", fontSize: 12, color: T.textSub, marginTop: 4 }}>Fetching live data + generating AI report (20–30s)...</div>
        </div>
      )}

      {stockData && !stockLoading && (
        <div className="fade-up">
          {/* Price card */}
          <Card T={T} style={{ marginBottom: 12, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "10px 16px", background: T.bgSub, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
              <span style={{ fontSize: 11, color: T.textSub, fontWeight: 500, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                {stockData.symbol} · {stockData.sector && stockData.sector !== "N/A" ? stockData.sector : "Global Market"}
                {ms && (
                  <span title={ms.note} style={{ fontSize: 10, fontWeight: 600, padding: "2px 8px", borderRadius: 12, color: ms.is_open ? T.green : T.amber, background: ms.is_open ? T.greenBg : T.amberBg, border: `1px solid ${ms.is_open ? T.greenBd : T.amberBd}` }}>
                    {ms.is_open ? "● Open" : "○ Closed"} · {ms.market} · {ms.data_note}
                  </span>
                )}
                {stockData.fetched_at && (
                  <span style={{ fontSize: 10, color: T.textTer }}>
                    fetched {stockData.fetched_at.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </span>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <button
                  onClick={() => addToWatchlist(stockData.symbol, stockData.name)}
                  title={isWatched(stockData.symbol) ? "Already in watchlist" : "Add to watchlist"}
                  style={{ fontSize: 16, lineHeight: 1, padding: "2px 6px", borderRadius: 6, border: `1px solid ${T.border}`, background: isWatched(stockData.symbol) ? "#fef9c3" : T.bgSub, cursor: "pointer", transition: "all 0.15s" }}>
                  {isWatched(stockData.symbol) ? "⭐" : "☆"}
                </button>
                {vColors && (
                  <span style={{ fontSize: 12, fontWeight: 600, padding: "3px 14px", borderRadius: 20, color: vColors.color, background: vColors.bg, border: `1px solid ${vColors.border}` }}>
                    {verdict.text}
                  </span>
                )}
              </div>
            </div>
            <div style={{ padding: "16px 18px" }}>
              <div style={{ fontSize: 12, color: T.textSub, marginBottom: 6 }}>{stockData.name}</div>
              {resolvedNote && (
                <div style={{ fontSize: 11, color: T.amber, background: T.amberBg, border: `1px solid ${T.amberBd}`, borderRadius: 6, padding: "4px 8px", marginBottom: 8, display: "inline-block" }}>
                  {resolvedNote} — not what you meant? Search the exact ticker, e.g. HDFCLIFE.NS
                </div>
              )}
              <div style={{ display: "flex", alignItems: "baseline", gap: 14, flexWrap: "wrap" }}>
                <span style={{ fontSize: 30, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{stockData.currency} {fmt(stockData.current_price)}</span>
                <span style={{ fontSize: 14, fontWeight: 500, color: clrVal(stockData.price_change_1d, T) }}>{pct(stockData.price_change_1d)} today</span>
                <span style={{ fontSize: 12, color: T.textSub }}>{stockData.trend}</span>
              </div>
            </div>
            <div className="six-col" style={{ display: "grid", gridTemplateColumns: "repeat(6,1fr)", borderTop: `1px solid ${T.border}` }}>
              {[["1M", pct(stockData.price_change_1m), clrVal(stockData.price_change_1m, T)], ["1Y", pct(stockData.price_change_1y), clrVal(stockData.price_change_1y, T)], ["52W H", fmt(stockData["52w_high"]), T.green], ["52W L", fmt(stockData["52w_low"]), T.red], ["Vol", stockData.volume ? (stockData.volume / 100000).toFixed(1) + "L" : "—", T.text], ["Mkt Cap", stockData.market_cap ? (stockData.market_cap / 1e12).toFixed(2) + "T" : "—", T.text]].map(([l, v, c], i) => (
                <div key={i} style={{ padding: "10px 12px", textAlign: "center", borderRight: i < 5 ? `1px solid ${T.border}` : "none" }}>
                  <div style={{ fontSize: 10, color: T.textTer, textTransform: "uppercase", letterSpacing: "0.5px", marginBottom: 3 }}>{l}</div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: c, fontFamily: T.mono }}>{v}</div>
                </div>
              ))}
            </div>
          </Card>

          {/* Chart */}
          {stockData.chart_1h?.close?.length > 1 && (
            <Card T={T} style={{ marginBottom: 12 }}>
              <SLabel T={T}>Price Chart · Last 1 Hour (hover for OHLC)</SLabel>
              <CandlestickChart chartData={stockData.chart_1h} T={T} />
            </Card>
          )}

          {/* Technical + Fundamental */}
          <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 12 }}>
            <Card T={T}>
              <SLabel T={T}>Technical Analysis</SLabel>
              <DataRow T={T} label="RSI" value={`${fmt(stockData.rsi)} · ${stockData.rsi_signal || "—"}`} color={parseFloat(stockData.rsi) < 30 ? T.green : parseFloat(stockData.rsi) > 70 ? T.red : T.text} />
              <DataRow T={T} label="MACD signal" value={stockData.macd_signal} color={stockData.macd_signal?.includes("Bull") ? T.green : T.red} />
              <DataRow T={T} label="MA 50" value={fmt(stockData.ma50)} />
              <DataRow T={T} label="MA 200" value={fmt(stockData.ma200)} />
              <DataRow T={T} label="Support" value={fmt(stockData.support)} color={T.green} />
              <DataRow T={T} label="Resistance" value={fmt(stockData.resistance)} color={T.red} />
              <DataRow T={T} label="Bollinger upper" value={fmt(stockData.bb_upper)} />
              <DataRow T={T} label="Bollinger lower" value={fmt(stockData.bb_lower)} />
            </Card>
            <Card T={T}>
              <SLabel T={T}>Fundamental Analysis</SLabel>
              <DataRow T={T} label="P/E ratio" value={fmt(stockData.pe_ratio)} />
              <DataRow T={T} label="EPS" value={fmt(stockData.eps)} />
              <DataRow T={T} label="Revenue" value={stockData.revenue && stockData.revenue !== "N/A" ? "₹" + (stockData.revenue / 1e12).toFixed(2) + "T" : "—"} />
              <DataRow T={T} label="Profit margin" value={stockData.profit_margin && stockData.profit_margin !== "N/A" ? (stockData.profit_margin * 100).toFixed(2) + "%" : "—"} />
              <DataRow T={T} label="ROE" value={stockData.roe && stockData.roe !== "N/A" ? (stockData.roe * 100).toFixed(2) + "%" : "—"} />
              <DataRow T={T} label="Debt / equity" value={fmt(stockData.debt_to_equity)} />
              <DataRow T={T} label="Dividend yield" value={stockData.dividend_yield && stockData.dividend_yield !== "N/A" ? stockData.dividend_yield + "%" : "—"} />
              <DataRow T={T} label="Market cap" value={stockData.market_cap ? (stockData.market_cap / 1e12).toFixed(2) + "T" : "—"} />
            </Card>
          </div>

          {/* AI Report */}
          {stockReport && (
            <Card T={T} style={{ padding: 0, overflow: "hidden" }}>
              <div style={{ padding: "10px 16px", background: T.bgSub, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: T.textSub, textTransform: "uppercase", letterSpacing: "1px" }}>🤖 AI Analysis Report</span>
                {vColors && <span style={{ fontSize: 12, fontWeight: 600, padding: "3px 14px", borderRadius: 20, color: vColors.color, background: vColors.bg, border: `1px solid ${vColors.border}` }}>{verdict.text}</span>}
              </div>
              <div style={{ padding: "16px 18px" }}>
                <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.85, color: T.text, fontFamily: "inherit" }}>{stockReport}</pre>
              </div>
            </Card>
          )}
        </div>
      )}

      {!stockData && !stockLoading && !stockError && (
        <div style={{ textAlign: "center", padding: "60px 20px", color: T.textTer }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📊</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Search for any asset above</div>
          <div style={{ fontSize: 12 }}>Stocks · Crypto · Forex · Commodities · Indices</div>
        </div>
      )}
    </div>
  )
}

// ─── TAX PAGE ─────────────────────────────────────────────────────
function TaxPage({ taxForm, setTaxForm, taxResult, taxLoading, calculateTax, T }) {
  const fields = [
    { key: "annual_salary",   label: "Annual Salary",          placeholder: "e.g. 800000", help: "Gross salary per year, before deductions" },
    { key: "investments_80c", label: "80C investments",        placeholder: "e.g. 150000", help: "PPF, ELSS, EPF, LIC — max ₹1,50,000 · old regime only" },
    { key: "insurance_80d",   label: "Health insurance (80D)", placeholder: "e.g. 25000",  help: "Medical premium — max ₹25,000 · old regime only" },
    { key: "hra",             label: "HRA exemption",          placeholder: "e.g. 120000", help: "Exempt HRA amount · old regime only" },
  ]
  return (
    <div className="fade-in" style={{ maxWidth: 680, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>Tax Calculator</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Old vs New regime ({TAX_YEAR_LABEL} rules, salaried, below 60) — find which saves you more money.</p>
      </div>
      <Card T={T} style={{ marginBottom: 16 }}>
        <SLabel T={T}>Your Details</SLabel>
        <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 16 }}>
          {fields.map(f => (
            <div key={f.key}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>{f.label} (₹)</label>
              <FInput T={T} type="number" value={taxForm[f.key]} onChange={e => setTaxForm(p => ({ ...p, [f.key]: e.target.value }))} placeholder={f.placeholder} />
              <div style={{ fontSize: 11, color: T.textTer, marginTop: 4 }}>{f.help}</div>
            </div>
          ))}
        </div>
        <Btn onClick={calculateTax} loading={taxLoading} full T={T} style={{ padding: 12, borderRadius: 8 }}>Calculate Tax →</Btn>
      </Card>

      {taxResult && (
        <div className="fade-up">
          <div style={{ background: T.greenBg, border: `1px solid ${T.greenBd}`, borderRadius: 12, padding: "18px 20px", marginBottom: 14, textAlign: "center" }}>
            <div style={{ fontSize: 11, color: T.green, fontWeight: 600, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 6 }}>Best Option for You</div>
            <div style={{ fontSize: 24, fontWeight: 600, color: T.text, marginBottom: 6 }}>{taxResult.better_regime} ✅</div>
            {taxResult.you_save > 0
              ? <div style={{ fontSize: 13, color: T.textSub }}>You save <strong style={{ color: T.green, fontSize: 16 }}>₹{taxResult.you_save?.toLocaleString("en-IN")}</strong> per year</div>
              : <div style={{ fontSize: 13, color: T.textSub }}>Both regimes cost the same — the new regime needs no investment proofs.</div>}
          </div>
          <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
            {[{ label: "Old Regime", val: taxResult.old_regime_tax, monthly: taxResult.monthly_old, c: T.amber, better: taxResult.better_regime?.toLowerCase().includes("old") }, { label: "New Regime", val: taxResult.new_regime_tax, monthly: taxResult.monthly_new, c: T.green, better: taxResult.better_regime?.toLowerCase().includes("new") }].map((r, i) => (
              <Card key={i} T={T} style={{ textAlign: "center", border: r.better ? `2px solid ${T.green}` : `1px solid ${T.border}` }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: r.c, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 8 }}>{r.label}</div>
                <div style={{ fontSize: 24, fontWeight: 600, color: T.text, fontFamily: T.mono }}>₹{r.val?.toLocaleString()}</div>
                <div style={{ fontSize: 12, color: T.textSub, marginTop: 4 }}>₹{r.monthly?.toLocaleString()}/month</div>
              </Card>
            ))}
          </div>
          <Card T={T} style={{ marginBottom: 12 }}>
            <SLabel T={T}>Breakdown</SLabel>
            <DataRow T={T} label="Rules used" value={taxResult.financial_year_label} />
            <DataRow T={T} label="Annual Salary" value={`₹${taxResult.annual_salary?.toLocaleString("en-IN")}`} />
            <DataRow T={T} label="Old regime deductions (incl. ₹50,000 standard)" value={`₹${taxResult.deductions_used?.toLocaleString("en-IN")}`} />
            <DataRow T={T} label="Taxable income — old regime" value={`₹${taxResult.taxable_income_old?.toLocaleString("en-IN")}`} />
            <DataRow T={T} label="Taxable income — new regime (after ₹75,000 standard)" value={`₹${taxResult.taxable_income_new?.toLocaleString("en-IN")}`} />
            <DataRow T={T} label="Effective Tax Rate" value={`${taxResult.effective_rate}%`} />
          </Card>
          <Card T={T}>
            <SLabel T={T}>💡 Tax saving tips</SLabel>
            {taxResult.suggestions?.map((s, i) => (
              <div key={i} style={{ padding: "8px 0", borderBottom: i < taxResult.suggestions.length - 1 ? `1px solid ${T.border}` : "none", fontSize: 13, color: T.text, lineHeight: 1.6, display: "flex", gap: 8 }}>
                <span style={{ color: T.accent, flexShrink: 0 }}>→</span> {s}
              </div>
            ))}
          </Card>
        </div>
      )}
    </div>
  )
}

// ─── SIP PAGE ─────────────────────────────────────────────────────
function DonutChart({ invested, returns, T }) {
  const total = (invested || 0) + (returns || 0); if (!total) return null
  const r = 46, cx = 58, cy = 58, circ = 2 * Math.PI * r
  const dash = circ * (invested / total)
  return (
    <svg width={116} height={116} viewBox="0 0 116 116">
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.bgTer} strokeWidth={13} />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.green} strokeWidth={13}
        strokeDasharray={`${circ - dash} ${dash}`} strokeLinecap="butt"
        transform={`rotate(-90 ${cx} ${cy})`} />
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={T.accent} strokeWidth={13}
        strokeDasharray={`${dash} ${circ - dash}`} strokeLinecap="butt"
        transform={`rotate(-90 ${cx} ${cy})`} />
      <text x={cx} y={cy - 5} textAnchor="middle" fontSize={9} fill={T.textTer} fontFamily="Inter,sans-serif">returns</text>
      <text x={cx} y={cy + 10} textAnchor="middle" fontSize={13} fontWeight={600} fill={T.green} fontFamily="JetBrains Mono,monospace">
        {Math.round((returns / total) * 100)}%
      </text>
    </svg>
  )
}

function SipPage({ sipMode, setSipMode, sipForm, setSipForm, sipResult, sipLoading, calculateSip, T }) {
  const calcFields = [
    { key: "monthly_investment", label: "Monthly SIP", suffix: "₹", min: 500,   max: 100000, step: 500,  fmt: v => `₹${parseInt(v || 0).toLocaleString("en-IN")}` },
    { key: "annual_return",      label: "Expected returns", suffix: "%", min: 1, max: 30,     step: 0.5, fmt: v => `${v}%` },
    { key: "years",              label: "Time period", suffix: "yrs", min: 1, max: 40,     step: 1,   fmt: v => `${v} years` },
  ]
  const goalFields = [
    { key: "target_amount", label: "Target amount", suffix: "₹", min: 10000, max: 10000000, step: 10000, fmt: v => `₹${parseInt(v || 0).toLocaleString("en-IN")}` },
    { key: "goal_return",   label: "Expected returns", suffix: "%", min: 1, max: 30, step: 0.5, fmt: v => `${v}%` },
    { key: "goal_years",    label: "Time period", suffix: "yrs", min: 1, max: 40, step: 1, fmt: v => `${v} years` },
  ]
  const fields = sipMode === "calculate" ? calcFields : goalFields

  return (
    <div className="fade-in" style={{ maxWidth: 680, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>SIP Calculator</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Calculate returns or find the monthly SIP needed for your goal.</p>
      </div>

      <div style={{ display: "flex", background: T.bgSub, borderRadius: 10, padding: 3, marginBottom: 18, border: `1px solid ${T.border}` }}>
        {[["calculate", "📊 Calculate Returns"], ["goal", "🎯 Goal Planning"]].map(([m, label]) => (
          <button key={m} onClick={() => setSipMode(m)}
            style={{ flex: 1, padding: "9px 16px", borderRadius: 8, fontSize: 13, fontWeight: 500, background: sipMode === m ? T.bg : "transparent", color: sipMode === m ? T.text : T.textSub, border: sipMode === m ? `1px solid ${T.border}` : "none", transition: "all 0.15s", boxShadow: sipMode === m ? T.shadow : "none" }}>
            {label}
          </button>
        ))}
      </div>

      <Card T={T} style={{ marginBottom: 16 }}>
        <SLabel T={T}>{sipMode === "calculate" ? "SIP Details" : "Goal Details"}</SLabel>
        <div style={{ display: "flex", flexDirection: "column", gap: 18, marginBottom: 18 }}>
          {fields.map(f => (
            <div key={f.key}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                <label style={{ fontSize: 12, fontWeight: 500, color: T.textSub }}>{f.label}</label>
                <span style={{ fontSize: 14, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{f.fmt(sipForm[f.key])}</span>
              </div>
              <input type="range" min={f.min} max={f.max} step={f.step} value={sipForm[f.key] || f.min}
                onChange={e => setSipForm(p => ({ ...p, [f.key]: e.target.value }))}
                style={{ width: "100%", accentColor: T.accent, height: 4 }}
              />
              <div style={{ display: "flex", justifyContent: "space-between", marginTop: 3 }}>
                <span style={{ fontSize: 10, color: T.textTer }}>{f.suffix === "₹" ? `₹${f.min.toLocaleString()}` : `${f.min}${f.suffix}`}</span>
                <span style={{ fontSize: 10, color: T.textTer }}>{f.suffix === "₹" ? `₹${f.max.toLocaleString()}` : `${f.max}${f.suffix}`}</span>
              </div>
            </div>
          ))}
        </div>
        <Btn onClick={calculateSip} loading={sipLoading} full T={T} style={{ padding: 12, borderRadius: 8 }}>
          {sipMode === "calculate" ? "Calculate Returns →" : "Calculate Monthly SIP →"}
        </Btn>
      </Card>

      {sipResult?.mode === "calculate" && (
        <div className="fade-up">
          <Card T={T} style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
              <DonutChart invested={sipResult.result.total_invested} returns={sipResult.result.total_returns} T={T} />
              <div style={{ flex: 1, minWidth: 180 }}>
                <div className="three-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                  {[["Invested", `₹${sipResult.result.total_invested?.toLocaleString()}`, T.textSub], ["Future value", `₹${sipResult.result.future_value?.toLocaleString()}`, T.accent], ["Returns", `₹${sipResult.result.total_returns?.toLocaleString()}`, T.green], ["Wealth gained", `${sipResult.result.wealth_gained}%`, T.green], ["Period", `${sipResult.result.years} yrs`, T.text], ["Monthly end", `₹${sipResult.result.monthly_at_maturity?.toLocaleString()}`, T.accent]].map(([l, v, c], i) => (
                    <div key={i} style={{ background: T.bgSub, borderRadius: 8, padding: "9px 10px" }}>
                      <div style={{ fontSize: 10, color: T.textTer, marginBottom: 3 }}>{l}</div>
                      <div style={{ fontSize: 12, fontWeight: 600, color: c, fontFamily: T.mono }}>{v}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </Card>
          {sipResult.suggestions?.length > 0 && (
            <Card T={T}>
              <SLabel T={T}>💡 Fund Recommendations</SLabel>
              {sipResult.suggestions.map((s, i) => (
                <div key={i} style={{ padding: "8px 0", borderBottom: i < sipResult.suggestions.length - 1 ? `1px solid ${T.border}` : "none", fontSize: 13, color: T.text, lineHeight: 1.6, display: "flex", gap: 8 }}>
                  <span style={{ color: T.accent, flexShrink: 0 }}>→</span> {s}
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {sipResult?.mode === "goal" && (
        <div className="fade-up">
          <Card T={T} style={{ textAlign: "center", padding: "32px 20px" }}>
            <div style={{ fontSize: 12, color: T.textSub, marginBottom: 8 }}>Monthly SIP needed to reach your goal</div>
            <div style={{ fontSize: 40, fontWeight: 600, color: T.accent, fontFamily: T.mono, marginBottom: 6 }}>₹{sipResult.monthly_required?.toLocaleString()}</div>
            <div style={{ fontSize: 13, color: T.textSub }}>per month 🎯</div>
          </Card>
        </div>
      )}
    </div>
  )
}


// ─── WATCHLIST SECTION (used in HomePage) ────────────────────────
function WatchlistSection({ watchlist, setWatchlist, analyzeStock, setTab, T }) {
  const [prices, setPrices] = useState({})
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!watchlist.length) return
    const fetchPrices = async () => {
      setLoading(true)
      try {
        const r = await axios.post(`${API}/watchlist/prices`, { symbols: watchlist.map(w => w.symbol) })
        const map = {}
        r.data.data.forEach(d => { map[d.symbol] = d })
        setPrices(map)
      } catch { /* best effort: ignore */ } finally { setLoading(false) }
    }
    fetchPrices()
    const iv = setInterval(fetchPrices, 60000)
    return () => clearInterval(iv)
  }, [watchlist])

  const remove = (sym) => setWatchlist(prev => prev.filter(w => w.symbol !== sym))

  if (!watchlist.length) return null

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <div style={{ fontSize: 13, fontWeight: 500, color: T.text }}>⭐ Watchlist</div>
        <span style={{ fontSize: 11, color: T.textTer }}>{watchlist.length} stocks · auto-refresh every 60s</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {watchlist.map((w, i) => {
          const p = prices[w.symbol]
          const isUp = p && p.change >= 0
          return (
            <div key={i} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: T.bg, border: `1px solid ${T.border}`, borderRadius: 10, transition: "border-color 0.15s" }}
              onMouseEnter={e => e.currentTarget.style.borderColor = T.borderEm}
              onMouseLeave={e => e.currentTarget.style.borderColor = T.border}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}
                onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(w.symbol), 100) }}>
                <div style={{ width: 32, height: 32, borderRadius: 8, background: T.accentBg, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: T.accent }}>
                  {w.name?.charAt(0) || w.symbol?.charAt(0)}
                </div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: T.text }}>{w.name || w.symbol}</div>
                  <div style={{ fontSize: 11, color: T.textTer }}>{w.symbol}</div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                {p ? (
                  <>
                    <div style={{ textAlign: "right" }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{p.currency === "USD" ? "$" : "₹"}{p.price?.toLocaleString("en-IN") || "—"}</div>
                      <div style={{ fontSize: 11, fontWeight: 500, color: isUp ? T.green : T.red }}>{isUp ? "▲" : "▼"} {Math.abs(p.change).toFixed(2)}%</div>
                    </div>
                  </>
                ) : loading ? (
                  <div style={{ fontSize: 11, color: T.textTer }}>Loading...</div>
                ) : null}
                <button onClick={() => remove(w.symbol)} style={{ fontSize: 16, color: T.textTer, padding: 2, lineHeight: 1, transition: "color 0.15s" }}
                  onMouseEnter={e => e.currentTarget.style.color = T.red}
                  onMouseLeave={e => e.currentTarget.style.color = T.textTer}>✕</button>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── NEWS PAGE ────────────────────────────────────────────────────
function NewsPage({ T }) {
  const [query, setQuery] = useState("")
  const [inputVal, setInputVal] = useState("")
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const trendingTopics = ["RELIANCE.NS", "TCS.NS", "NIFTY", "BTC-USD", "INFY.NS", "HDFCBANK.NS"]

  const fetchNews = async (sym) => {
    const s = sym || query; if (!s.trim()) return
    setQuery(s); setLoading(true); setArticles([]); setError("")
    try {
      const r = await axios.get(`${API}/news/${encodeURIComponent(s)}`)
      if (r.data.articles.length === 0) setError("No news found for this symbol. Try a different one.")
      setArticles(r.data.articles)
    } catch { setError("Couldn't load news right now. Please try again.") }
    finally { setLoading(false) }
  }

  const sentimentStyle = (s) => ({
    "Positive": { color: T.green, bg: T.greenBg, border: T.greenBd },
    "Negative": { color: T.red,   bg: T.redBg,   border: T.redBd },
    "Neutral" : { color: T.amber, bg: T.amberBg,  border: T.amberBd },
  }[s] || { color: T.textSub, bg: T.bgSub, border: T.border })

  return (
    <div className="fade-in" style={{ maxWidth: 780, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>📰 Market News</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Latest news for any stock or index — with AI summary and sentiment.</p>
      </div>

      {/* Search */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
        <input value={inputVal} onChange={e => setInputVal(e.target.value)}
          onKeyDown={e => e.key === "Enter" && fetchNews(inputVal)}
          placeholder="Stock symbol or name — e.g. RELIANCE.NS, TCS, BTC-USD..."
          style={{ flex: 1, padding: "11px 16px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 10, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
          onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px ${T.accent}22` }}
          onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
        />
        <button onClick={() => fetchNews(inputVal)}
          style={{ padding: "11px 20px", background: loading ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 13, fontWeight: 500, transition: "background 0.15s" }}>
          {loading ? "..." : "Get News →"}
        </button>
      </div>

      {/* Trending chips */}
      <div style={{ display: "flex", gap: 6, marginBottom: 20, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: T.textTer, alignSelf: "center" }}>Trending:</span>
        {trendingTopics.map((t_, i) => (
          <button key={i} onClick={() => { setInputVal(t_); fetchNews(t_) }}
            style={{ padding: "4px 12px", border: `1px solid ${T.border}`, borderRadius: 16, fontSize: 11, color: T.textSub, background: T.bg, transition: "all 0.15s", cursor: "pointer" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
            {t_}
          </button>
        ))}
      </div>

      {error && (
        <div style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "12px 16px", color: T.red, marginBottom: 16, fontSize: 13 }}>❌ {error}</div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {[1,2,3,4].map(i => (
            <div key={i} style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "16px 18px" }}>
              <div style={{ height: 14, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 6, marginBottom: 10, width: "80%" }} />
              <div style={{ height: 11, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 6, width: "50%" }} />
            </div>
          ))}
          <div style={{ textAlign: "center", fontSize: 12, color: T.textSub, marginTop: 4 }}>AI summaries are being generated...</div>
        </div>
      )}

      {/* Articles */}
      {!loading && articles.length > 0 && (
        <div className="fade-up" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 12, color: T.textSub, marginBottom: 4 }}>
            {articles.length} articles found for <strong style={{ color: T.text }}>{query}</strong>
          </div>
          {articles.map((art, i) => {
            const sc = sentimentStyle(art.sentiment)
            return (
              <a key={i} href={art.link} target="_blank" rel="noopener noreferrer" style={{ textDecoration: "none" }}>
                <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "14px 16px", transition: "border-color 0.15s, box-shadow 0.15s", cursor: "pointer" }}
                  onMouseEnter={e => { e.currentTarget.style.borderColor = T.borderEm; e.currentTarget.style.boxShadow = T.shadow }}
                  onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 8 }}>
                    <div style={{ fontSize: 13, fontWeight: 500, color: T.text, lineHeight: 1.5, flex: 1 }}>{art.title}</div>
                    <span style={{ fontSize: 10, fontWeight: 600, padding: "3px 9px", borderRadius: 16, flexShrink: 0, color: sc.color, background: sc.bg, border: `1px solid ${sc.border}` }}>
                      {art.sentiment === "Positive" ? "📈" : art.sentiment === "Negative" ? "📉" : "➖"} {art.sentiment}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: T.accent, lineHeight: 1.5, marginBottom: 8, padding: "6px 10px", background: T.accentBg, borderRadius: 7, borderLeft: `3px solid ${T.accent}` }}>
                    🤖 {art.ai_summary}
                  </div>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <span style={{ fontSize: 10, color: T.textTer }}>{art.source}</span>
                    <span style={{ fontSize: 10, color: T.textTer }}>·</span>
                    <span style={{ fontSize: 10, color: T.textTer }}>{art.pub}</span>
                    <span style={{ fontSize: 10, color: T.accent, marginLeft: "auto" }}>Read full →</span>
                  </div>
                </div>
              </a>
            )
          })}
        </div>
      )}

      {!loading && !articles.length && !error && (
        <div style={{ textAlign: "center", padding: "60px 20px", color: T.textTer }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>📰</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Search or choose a trending topic above</div>
          <div style={{ fontSize: 12 }}>Get AI summary + sentiment analysis for any asset</div>
        </div>
      )}
    </div>
  )
}

// ─── COMPARE PAGE ─────────────────────────────────────────────────
function MetricRow({ label, v1, v2, higherIsBetter = true, T }) {
  const n1 = parseFloat(v1), n2 = parseFloat(v2)
  const valid = !isNaN(n1) && !isNaN(n2)
  const w1 = valid && (higherIsBetter ? n1 > n2 : n1 < n2)
  const w2 = valid && (higherIsBetter ? n2 > n1 : n2 < n1)
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 1fr", gap: 8, padding: "8px 0", borderBottom: `1px solid ${T.border}`, alignItems: "center" }}>
      <div style={{ fontSize: 12, fontWeight: w1 ? 600 : 400, color: w1 ? T.green : T.text, fontFamily: T.mono, textAlign: "right" }}>
        {v1 || "—"}{w1 && " ✓"}
      </div>
      <div style={{ fontSize: 11, color: T.textTer, textAlign: "center" }}>{label}</div>
      <div style={{ fontSize: 12, fontWeight: w2 ? 600 : 400, color: w2 ? T.green : T.text, fontFamily: T.mono }}>
        {w2 && "✓ "}{v2 || "—"}
      </div>
    </div>
  )
}

function ComparePage({ T, analyzeStock, setTab }) {
  const [sym1, setSym1] = useState("")
  const [sym2, setSym2] = useState("")
  const [sug1, setSug1] = useState([])
  const [sug2, setSug2] = useState([])
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  // Values filled in by a click (quick-compare chip or a suggestion): don't search for them
  const pickedRef = useRef({ 1: "", 2: "" })

  // Autocomplete for sym1
  useEffect(() => {
    if (sym1 === pickedRef.current[1]) return
    const short = sym1.length < 2
    const t = setTimeout(async () => {
      if (short) { setSug1([]); return }
      try { const r = await axios.get(`${API}/search/${encodeURIComponent(sym1)}`); setSug1(r.data.results.slice(0,5)) } catch { /* best effort: ignore */ }
    }, short ? 0 : 300)
    return () => clearTimeout(t)
  }, [sym1])

  // Autocomplete for sym2
  useEffect(() => {
    if (sym2 === pickedRef.current[2]) return
    const short = sym2.length < 2
    const t = setTimeout(async () => {
      if (short) { setSug2([]); return }
      try { const r = await axios.get(`${API}/search/${encodeURIComponent(sym2)}`); setSug2(r.data.results.slice(0,5)) } catch { /* best effort: ignore */ }
    }, short ? 0 : 300)
    return () => clearTimeout(t)
  }, [sym2])

  const compare = async () => {
    if (!sym1.trim() || !sym2.trim()) return
    setSug1([]); setSug2([])
    setLoading(true); setResult(null); setError("")
    try {
      const r = await axios.get(`${API}/compare`, { params: { sym1, sym2 } })
      setResult(r.data)
    } catch { setError("Comparison failed. Please check the symbols and try again.") }
    finally { setLoading(false) }
  }

  const presets = [["TCS.NS", "INFY.NS"], ["RELIANCE.NS", "HDFCBANK.NS"], ["BTC-USD", "ETH-USD"], ["AAPL", "MSFT"]]

  const d1 = result?.sym1?.data
  const d2 = result?.sym2?.data

  return (
    <div className="fade-in" style={{ maxWidth: 900, margin: "0 auto", padding: "20px 20px 80px" }}>
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>⚖️ Stock Comparison</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Compare two assets side-by-side — technical, fundamental, and AI verdict.</p>
      </div>

      {/* Preset pairs */}
      <div style={{ display: "flex", gap: 6, marginBottom: 16, flexWrap: "wrap" }}>
        <span style={{ fontSize: 11, color: T.textTer, alignSelf: "center" }}>Quick compare:</span>
        {presets.map(([a, b], i) => (
          <button key={i} onClick={() => { pickedRef.current = { 1: a, 2: b }; setSym1(a); setSym2(b); setSug1([]); setSug2([]) }}
            style={{ padding: "4px 12px", border: `1px solid ${T.border}`, borderRadius: 16, fontSize: 11, color: T.textSub, background: T.bg, cursor: "pointer", transition: "all 0.15s" }}
            onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
            onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.textSub }}>
            {a.replace(".NS","").replace("-USD","")} vs {b.replace(".NS","").replace("-USD","")}
          </button>
        ))}
      </div>

      {/* Search inputs */}
      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 14 }}>
        {[
          { n: 1, val: sym1, setVal: setSym1, sug: sug1, setSug: setSug1, placeholder: "Stock 1 — e.g. TCS.NS" },
          { n: 2, val: sym2, setVal: setSym2, sug: sug2, setSug: setSug2, placeholder: "Stock 2 — e.g. INFY.NS" },
        ].map((field, idx) => (
          <div key={idx} style={{ position: "relative" }}>
            <input value={field.val} onChange={e => field.setVal(e.target.value)}
              onKeyDown={e => e.key === "Enter" && compare()}
              placeholder={field.placeholder}
              style={{ width: "100%", padding: "11px 16px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 10, background: T.bg, color: T.text, outline: "none", transition: "border-color 0.15s, box-shadow 0.15s" }}
              onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px ${T.accent}22` }}
              onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
            />
            {field.sug.length > 0 && (
              <div style={{ position: "absolute", top: "100%", left: 0, right: 0, marginTop: 4, background: T.bg, border: `1px solid ${T.borderEm}`, borderRadius: 10, boxShadow: T.shadow, zIndex: 200, overflow: "hidden" }}>
                {field.sug.map((s, i) => (
                  <div key={i} onClick={() => { pickedRef.current[field.n] = s.symbol; field.setVal(s.symbol); field.setSug([]) }}
                    style={{ padding: "9px 14px", cursor: "pointer", fontSize: 12, color: T.text, borderBottom: i < field.sug.length - 1 ? `1px solid ${T.border}` : "none", transition: "background 0.1s", display: "flex", justifyContent: "space-between" }}
                    onMouseEnter={e => e.currentTarget.style.background = T.bgSub}
                    onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                    <span>{s.name}</span>
                    <span style={{ fontSize: 10, color: T.textTer }}>{s.symbol}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>

      {sym1 && sym2 && sym1.toUpperCase() === sym2.toUpperCase() && (
        <div style={{ padding: "10px 14px", background: T.amberBg, border: `1px solid ${T.amberBd}`, borderRadius: 8, marginBottom: 10, fontSize: 12, color: T.amber }}>⚠️ Please select two different assets to compare.</div>
      )}
      <button onClick={compare} disabled={loading || !sym1 || !sym2 || sym1.toUpperCase() === sym2.toUpperCase()}
        style={{ width: "100%", padding: 12, background: loading || !sym1 || !sym2 || sym1.toUpperCase() === sym2.toUpperCase() ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 500, marginBottom: 20, transition: "background 0.15s" }}>
        {loading ? "Comparing... (30-40s)" : "⚖️ Compare Now →"}
      </button>

      {error && (
        <div style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "12px 16px", color: T.red, marginBottom: 16, fontSize: 13 }}>❌ {error}</div>
      )}

      {loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {[0,1].map(i => <div key={i} style={{ height: 120, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 12 }} />)}
          </div>
          <div style={{ height: 200, background: `linear-gradient(90deg, ${T.skeletonA} 25%, ${T.skeletonB} 50%, ${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 12 }} />
          <div style={{ textAlign: "center", fontSize: 12, color: T.textSub }}>Fetching both stocks and running the AI comparison...</div>
        </div>
      )}

      {result && d1 && d2 && (
        <div className="fade-up">
          {/* Price headers side by side */}
          <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
            {[
              { data: d1, raw: sym1, isWinner: result.winner && d1.name && result.winner.toLowerCase().includes(d1.name.toLowerCase().split(" ")[0]) },
              { data: d2, raw: sym2, isWinner: result.winner && d2.name && result.winner.toLowerCase().includes(d2.name.toLowerCase().split(" ")[0]) },
            ].map(({ data: d, raw, isWinner }, idx) => {
              return (
                <div key={idx} style={{ background: T.bg, border: `2px solid ${isWinner ? T.green : T.border}`, borderRadius: 12, padding: "14px 16px", position: "relative", transition: "border-color 0.3s" }}>
                  {isWinner && (
                    <div style={{ position: "absolute", top: -10, left: "50%", transform: "translateX(-50%)", background: T.green, color: "#fff", fontSize: 10, fontWeight: 700, padding: "2px 12px", borderRadius: 20 }}>
                      ✓ WINNER
                    </div>
                  )}
                  <div style={{ fontSize: 11, color: T.textTer, marginBottom: 4 }}>{raw}</div>
                  <div style={{ fontSize: 13, fontWeight: 500, color: T.text, marginBottom: 6 }}>{d.name}</div>
                  <div style={{ fontSize: 22, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{d.currency} {fmt(d.current_price)}</div>
                  <div style={{ fontSize: 12, color: clrVal(d.price_change_1d, T), marginTop: 2 }}>{pct(d.price_change_1d)} today</div>
                </div>
              )
            })}
          </div>

          {/* Metrics comparison table */}
          <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "14px 16px", marginBottom: 12 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 120px 1fr", gap: 8, padding: "0 0 10px", marginBottom: 6, borderBottom: `2px solid ${T.border}` }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: T.accent, textAlign: "right" }}>{d1.name?.split(" ")[0]}</div>
              <div style={{ fontSize: 11, color: T.textTer, textAlign: "center" }}>Metric</div>
              <div style={{ fontSize: 12, fontWeight: 600, color: T.accent }}>{d2.name?.split(" ")[0]}</div>
            </div>
            <MetricRow T={T} label="RSI" v1={d1.rsi?.toFixed(1)} v2={d2.rsi?.toFixed(1)} higherIsBetter={false} />
            <MetricRow T={T} label="1Y Return %" v1={d1.price_change_1y?.toFixed(2)} v2={d2.price_change_1y?.toFixed(2)} higherIsBetter={true} />
            <MetricRow T={T} label="1M Return %" v1={d1.price_change_1m?.toFixed(2)} v2={d2.price_change_1m?.toFixed(2)} higherIsBetter={true} />
            <MetricRow T={T} label="P/E Ratio" v1={fmt(d1.pe_ratio)} v2={fmt(d2.pe_ratio)} higherIsBetter={false} />
            <MetricRow T={T} label="MA50" v1={fmt(d1.ma50)} v2={fmt(d2.ma50)} higherIsBetter={true} />
            <MetricRow T={T} label="52W High" v1={fmt(d1["52w_high"])} v2={fmt(d2["52w_high"])} higherIsBetter={true} />
            <MetricRow T={T} label="MACD" v1={d1.macd_signal} v2={d2.macd_signal} higherIsBetter={true} />
            <MetricRow T={T} label="Trend" v1={d1.trend} v2={d2.trend} higherIsBetter={true} />
          </div>

          {/* AI Verdict */}
          <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: 0, overflow: "hidden" }}>
            <div style={{ padding: "10px 16px", background: T.bgSub, borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11, fontWeight: 600, color: T.textSub, textTransform: "uppercase", letterSpacing: "1px" }}>🤖 AI Comparison Verdict</span>
              {result.winner && <span style={{ fontSize: 11, fontWeight: 600, color: T.green, background: T.greenBg, border: `1px solid ${T.greenBd}`, padding: "3px 12px", borderRadius: 20 }}>Winner: {result.winner}</span>}
            </div>
            <div style={{ padding: "14px 16px" }}>
              <pre style={{ whiteSpace: "pre-wrap", fontSize: 13, lineHeight: 1.8, color: T.text, fontFamily: "inherit" }}>{result.verdict}</pre>
            </div>
            <div style={{ padding: "10px 16px", borderTop: `1px solid ${T.border}`, display: "flex", gap: 8 }}>
              <button onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(sym1), 100) }}
                style={{ flex: 1, padding: "9px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 12, color: T.text, background: T.bgSub, cursor: "pointer", transition: "background 0.15s" }}
                onMouseEnter={e => e.currentTarget.style.background = T.bgTer}
                onMouseLeave={e => e.currentTarget.style.background = T.bgSub}>
                Full Analysis: {sym1.replace(".NS","").replace("-USD","")} →
              </button>
              <button onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(sym2), 100) }}
                style={{ flex: 1, padding: "9px", border: `1px solid ${T.border}`, borderRadius: 8, fontSize: 12, color: T.text, background: T.bgSub, cursor: "pointer", transition: "background 0.15s" }}
                onMouseEnter={e => e.currentTarget.style.background = T.bgTer}
                onMouseLeave={e => e.currentTarget.style.background = T.bgSub}>
                Full Analysis: {sym2.replace(".NS","").replace("-USD","")} →
              </button>
            </div>
          </div>
        </div>
      )}

      {!result && !loading && !error && (
        <div style={{ textAlign: "center", padding: "50px 20px", color: T.textTer }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>⚖️</div>
          <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Select two assets above to compare</div>
          <div style={{ fontSize: 12 }}>Get technical, fundamental, and AI verdict together</div>
        </div>
      )}
    </div>
  )
}


// ─── PROFILE PAGE ─────────────────────────────────────────────────
// Goals with progress and the monthly saving each needs (computed by the backend).
function GoalsSection({ goals, onGoalsChange, T }) {
  const blank = { name: "", target_amount: "", saved_amount: "", target_year: String(new Date().getFullYear() + 5) }
  const [form, setForm]       = useState(blank)
  const [editId, setEditId]   = useState(null)   // null = closed, "new" = adding, else goal id
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState("")

  const open = (g) => {
    setError("")
    if (!g) { setForm(blank); setEditId("new"); return }
    setForm({ name: g.name, target_amount: String(g.target_amount || ""), saved_amount: String(g.saved_amount || ""), target_year: g.target_year ? String(g.target_year) : "" })
    setEditId(g.id)
  }
  const call = async (fn) => {
    setBusy(true); setError("")
    try { const r = await fn(); onGoalsChange(r.data.goals); setEditId(null) }
    catch (err) { setError(typeof err.response?.data?.detail === "string" ? err.response.data.detail : "Couldn't save the goal. Check the values and try again.") }
    finally { setBusy(false) }
  }
  const save = () => {
    const body = { name: form.name.trim(), target_amount: parseFloat(form.target_amount) || 0, saved_amount: parseFloat(form.saved_amount) || 0, target_year: parseInt(form.target_year) || null }
    if (!body.name || body.target_amount <= 0) { setError("Give the goal a name and an amount."); return }
    call(() => editId === "new" ? axios.post(`${API}/goals`, body) : axios.put(`${API}/goals/${encodeURIComponent(editId)}`, body))
  }
  const remove = (g) => {
    if (!window.confirm(`Delete the goal “${g.name}”?`)) return
    call(() => axios.delete(`${API}/goals/${encodeURIComponent(g.id)}`))
  }
  const input = (key, placeholder, type = "text") => (
    <input type={type} min={type === "number" ? "0" : undefined} value={form[key]} placeholder={placeholder}
      onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
      style={{ width: "100%", padding: "9px 12px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 8, background: T.bg, color: T.text, outline: "none" }} />
  )

  return (
    <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px" }}>Goals ({goals.length})</div>
        {editId === null && (
          <button onClick={() => open(null)} style={{ fontSize: 12, fontWeight: 500, color: T.accent, background: T.accentBg, border: `1px solid ${T.accent}33`, borderRadius: 8, padding: "5px 12px", cursor: "pointer" }}>
            + Add goal
          </button>
        )}
      </div>

      {goals.length === 0 && editId === null && (
        <div style={{ fontSize: 13, color: T.textSub, lineHeight: 1.6 }}>
          No goals yet. Add one — an emergency fund, a house, a car — and FinMate will work out the monthly saving it needs.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {goals.map(g => (
          <div key={g.id} style={{ border: `1px solid ${T.border}`, borderRadius: 10, padding: "12px 14px", background: T.bgSub }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline", flexWrap: "wrap" }}>
              <div style={{ fontSize: 14, fontWeight: 600, color: T.text }}>🎯 {g.name}</div>
              <div style={{ fontSize: 12, color: T.textSub, fontFamily: T.mono }}>
                {inr(g.saved_amount)} / {inr(g.target_amount)}{g.target_year ? ` · by ${g.target_year}` : ""}
              </div>
            </div>
            <div style={{ height: 6, borderRadius: 6, background: T.bgTer, margin: "8px 0", overflow: "hidden" }}>
              <div style={{ width: `${g.progress_pct || 0}%`, height: "100%", background: T.green, transition: "width 0.3s" }} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ fontSize: 12, color: T.textSub }}>
                {g.progress_pct >= 100 ? "✅ Reached!"
                  : g.monthly_needed ? <>Save about <strong style={{ color: T.text }}>{inr(g.monthly_needed)}/month</strong> <span style={{ color: T.textTer }}>(assumes {g.assumed_return}% a year)</span></>
                  : g.years_left !== null && g.years_left <= 0 ? "Target year has passed — update it to get a monthly plan."
                  : "Add a target year to get a monthly plan."}
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button onClick={() => open(g)} disabled={busy} style={{ fontSize: 11, color: T.textSub, background: "none", border: `1px solid ${T.border}`, borderRadius: 6, padding: "3px 9px", cursor: "pointer" }}>Edit</button>
                <button onClick={() => remove(g)} disabled={busy} style={{ fontSize: 11, color: T.red, background: "none", border: `1px solid ${T.redBd}`, borderRadius: 6, padding: "3px 9px", cursor: "pointer" }}>Delete</button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {editId !== null && (
        <div className="fade-in" style={{ marginTop: 12, border: `1px solid ${T.accent}55`, borderRadius: 10, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.text }}>{editId === "new" ? "New goal" : "Edit goal"}</div>
          {input("name", "Goal name, e.g. Emergency fund")}
          <div className="three-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
            {input("target_amount", "Amount needed ₹", "number")}
            {input("saved_amount", "Saved so far ₹", "number")}
            {input("target_year", "By year", "number")}
          </div>
          {error && <div style={{ fontSize: 12, color: T.red }}>{error}</div>}
          <div style={{ display: "flex", gap: 8 }}>
            <Btn onClick={save} loading={busy} T={T} style={{ padding: "8px 16px" }}>Save goal</Btn>
            <button onClick={() => setEditId(null)} disabled={busy} style={{ fontSize: 12, color: T.textSub, background: "none", border: "none", cursor: "pointer" }}>Cancel</button>
          </div>
        </div>
      )}
      {error && editId === null && <div style={{ fontSize: 12, color: T.red, marginTop: 10 }}>{error}</div>}
    </div>
  )
}

function ProfilePage({ authUser, profile, onSaveProfile, onGoalsChange, onRerunSetup, messageCount, T, watchlist, analyzeStock, setTab }) {
  const [saving, setSaving]         = useState(false)
  const [saveMsg, setSaveMsg]       = useState("")

  // Editable fields (start from the saved account profile)
  const [salary, setSalary]         = useState(profile.salary || 0)
  const [expenses, setExpenses]     = useState(profile.expenses || 0)
  const [risk, setRisk]             = useState(profile.risk_profile || "moderate")
  const [style, setStyle]           = useState(profile.trading_style || "swing")

  // Password change
  const [showPwSection, setShowPw]  = useState(false)
  const [oldPw, setOldPw]           = useState("")
  const [newPw, setNewPw]           = useState("")
  const [pwMsg, setPwMsg]           = useState("")
  const [pwLoading, setPwLoading]   = useState(false)

  const saveProfile = async () => {
    setSaving(true); setSaveMsg("")
    try {
      await onSaveProfile({ salary, expenses, risk_profile: risk, trading_style: style })
      setSaveMsg("✅ Profile saved successfully!")
      setTimeout(() => setSaveMsg(""), 3000)
    } catch { setSaveMsg("❌ Save failed. Please try again.") }
    finally { setSaving(false) }
  }

  const changePassword = async () => {
    if (!oldPw || !newPw) { setPwMsg("❌ Both fields are required"); return }
    if (newPw.length < 6) { setPwMsg("❌ New password must be at least 6 characters"); return }
    setPwLoading(true); setPwMsg("")
    try {
      await axios.post(`${API}/auth/change-password`, { old_password: oldPw, new_password: newPw })
      setPwMsg("✅ Password changed successfully!")
      setOldPw(""); setNewPw("")
      setTimeout(() => { setPwMsg(""); setShowPw(false) }, 2500)
    } catch (err) {
      setPwMsg("❌ " + (err.response?.data?.detail || "Failed. Try again."))
    } finally { setPwLoading(false) }
  }

  const riskOptions = [
    { key: "conservative", icon: "🛡️", label: "Conservative", desc: "FD, PPF, Debt funds" },
    { key: "moderate",     icon: "⚖️", label: "Moderate",     desc: "Balanced equity + debt" },
    { key: "aggressive",   icon: "🚀", label: "Aggressive",   desc: "Stocks, small-cap, crypto" },
  ]

  const styleOptions = [
    { key: "intraday",    icon: "⚡", label: "Intraday",    desc: "Same day buy & sell" },
    { key: "swing",       icon: "🔄", label: "Swing",       desc: "2–10 days holding" },
    { key: "positional",  icon: "📅", label: "Positional",  desc: "Weeks to months" },
    { key: "longterm",    icon: "🌱", label: "Long-term",   desc: "1+ year investment" },
  ]

  return (
    <div className="fade-in" style={{ maxWidth: 720, margin: "0 auto", padding: "20px 20px 80px" }}>

      {/* ── Avatar + Info Card ── */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 16, padding: "24px 24px 20px", marginBottom: 14, display: "flex", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
        <div style={{ width: 72, height: 72, borderRadius: "50%", background: T.accentBg, border: `2px solid ${T.accent}44`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 700, color: T.accent, flexShrink: 0 }}>
          {authUser?.name?.charAt(0)?.toUpperCase() || "U"}
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 20, fontWeight: 600, color: T.text, marginBottom: 4 }}>{authUser?.name}</div>
          <div style={{ fontSize: 13, color: T.textSub, marginBottom: 6 }}>{authUser?.email}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, background: T.accentBg, color: T.accent, border: `1px solid ${T.accent}33` }}>
              {riskOptions.find(r => r.key === risk)?.icon} {riskOptions.find(r => r.key === risk)?.label}
            </span>
            <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, background: T.bgSub, color: T.textSub, border: `1px solid ${T.border}` }}>
              {styleOptions.find(s => s.key === style)?.icon} {styleOptions.find(s => s.key === style)?.label} Trader
            </span>
            <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, background: T.bgSub, color: T.textTer, border: `1px solid ${T.border}` }}>
              ⭐ {watchlist.length} watchlist
            </span>
          </div>
        </div>
      </div>

      {/* ── Stats Row ── */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, marginBottom: 14 }}>
        {[
          { icon: "⭐", label: "Watchlist",    value: watchlist.length + " stocks" },
          { icon: "💬", label: "Conversations", value: messageCount + " messages" },
          { icon: "🎯", label: "Goals",         value: (profile.goals?.length || 0) + " set" },
        ].map((s, i) => (
          <div key={i} style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "14px 16px", textAlign: "center" }}>
            <div style={{ fontSize: 22, marginBottom: 6 }}>{s.icon}</div>
            <div style={{ fontSize: 16, fontWeight: 600, color: T.text, fontFamily: T.mono }}>{s.value}</div>
            <div style={{ fontSize: 11, color: T.textTer, marginTop: 2 }}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* ── Financial Info ── */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 14 }}>Financial Info</div>
        <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginBottom: 14 }}>
          {[
            { label: "Monthly Salary (₹)", val: salary, set: setSalary },
            { label: "Monthly Expenses (₹)", val: expenses, set: setExpenses },
          ].map((f, i) => (
            <div key={i}>
              <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>{f.label}</label>
              <input type="number" value={f.val} onChange={e => f.set(parseInt(e.target.value) || 0)}
                style={{ width: "100%", padding: "10px 14px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 8, background: T.bg, color: T.text, outline: "none" }}
                onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px ${T.accent}22` }}
                onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
              />
            </div>
          ))}
        </div>
        {salary > 0 && expenses > 0 && (
          <div style={{ padding: "10px 14px", background: salary - expenses > 0 ? T.greenBg : T.redBg, borderRadius: 8, fontSize: 13, color: salary - expenses > 0 ? T.green : T.red, border: `1px solid ${salary - expenses > 0 ? T.greenBd : T.redBd}` }}>
            Monthly Savings: <strong style={{ fontFamily: T.mono }}>₹{Math.abs(salary - expenses).toLocaleString("en-IN")}</strong>
            {salary - expenses < 0 && " — expenses exceed salary!"}
          </div>
        )}
        <button onClick={onRerunSetup} style={{ marginTop: 12, fontSize: 12, color: T.accent, background: "none", border: "none", padding: 0, cursor: "pointer", textDecoration: "underline" }}>
          Run the setup wizard again
        </button>
      </div>

      {/* ── Goals ── */}
      <GoalsSection goals={profile.goals || EMPTY_LIST} onGoalsChange={onGoalsChange} T={T} />

      {/* ── Risk Profile ── */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 14 }}>Risk Profile</div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {riskOptions.map(r => (
            <div key={r.key} onClick={() => setRisk(r.key)}
              style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", borderRadius: 10, cursor: "pointer", border: `2px solid ${risk === r.key ? T.accent : T.border}`, background: risk === r.key ? T.accentBg : T.bgSub, transition: "all 0.15s" }}>
              <span style={{ fontSize: 20 }}>{r.icon}</span>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 500, color: risk === r.key ? T.accent : T.text }}>{r.label}</div>
                <div style={{ fontSize: 11, color: T.textTer }}>{r.desc}</div>
              </div>
              {risk === r.key && <span style={{ fontSize: 14, color: T.accent }}>✓</span>}
            </div>
          ))}
        </div>
      </div>

      {/* ── Trading Style ── */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", marginBottom: 14 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 4 }}>Trading Style</div>
        <div style={{ fontSize: 12, color: T.textTer, marginBottom: 14 }}>AI reports will be optimized for your selected style</div>
        <div className="two-col" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          {styleOptions.map(s => (
            <div key={s.key} onClick={() => setStyle(s.key)}
              style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 14px", borderRadius: 10, cursor: "pointer", border: `2px solid ${style === s.key ? T.accent : T.border}`, background: style === s.key ? T.accentBg : T.bgSub, transition: "all 0.15s" }}>
              <span style={{ fontSize: 20 }}>{s.icon}</span>
              <div>
                <div style={{ fontSize: 12, fontWeight: 500, color: style === s.key ? T.accent : T.text }}>{s.label}</div>
                <div style={{ fontSize: 11, color: T.textTer }}>{s.desc}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Watchlist in Profile ── */}
      {watchlist.length > 0 && (
        <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", marginBottom: 14 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 14 }}>My Watchlist ({watchlist.length})</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {watchlist.map((w, i) => (
              <div key={i} onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(w.symbol), 100) }}
                style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: 20, background: T.bgSub, border: `1px solid ${T.border}`, cursor: "pointer", fontSize: 12, color: T.text, transition: "all 0.15s" }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.color = T.accent }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.color = T.text }}>
                ⭐ {w.name || w.symbol}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Save Button ── */}
      <button onClick={saveProfile} disabled={saving}
        style={{ width: "100%", padding: 13, background: saving ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 14, fontWeight: 500, marginBottom: 10, transition: "background 0.15s", display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }}>
        {saving ? <><ThinkDots /> Saving...</> : "Save Profile →"}
      </button>
      {saveMsg && <div className="fade-in" style={{ textAlign: "center", fontSize: 13, color: saveMsg.includes("✅") ? T.green : T.red, marginBottom: 14 }}>{saveMsg}</div>}

      {/* ── Change Password ── */}
      <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, overflow: "hidden" }}>
        <button onClick={() => setShowPw(!showPwSection)}
          style={{ width: "100%", padding: "14px 20px", display: "flex", justifyContent: "space-between", alignItems: "center", background: "none", color: T.text, fontSize: 13, fontWeight: 500, cursor: "pointer" }}>
          <span>🔒 Change Password</span>
          <span style={{ color: T.textTer, fontSize: 16 }}>{showPwSection ? "▲" : "▼"}</span>
        </button>
        {showPwSection && (
          <div className="fade-in" style={{ padding: "0 20px 18px", borderTop: `1px solid ${T.border}` }}>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 14 }}>
              {[
                { label: "Current Password", val: oldPw, set: setOldPw },
                { label: "New Password",     val: newPw, set: setNewPw },
              ].map((f, i) => (
                <div key={i}>
                  <label style={{ display: "block", fontSize: 12, color: T.textSub, marginBottom: 5 }}>{f.label}</label>
                  <input type="password" value={f.val} onChange={e => f.set(e.target.value)}
                    style={{ width: "100%", padding: "10px 14px", fontSize: 13, border: `1px solid ${T.borderEm}`, borderRadius: 8, background: T.bg, color: T.text, outline: "none" }}
                    onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px ${T.accent}22` }}
                    onBlur={e => { e.target.style.borderColor = T.borderEm; e.target.style.boxShadow = "none" }}
                  />
                </div>
              ))}
              <button onClick={changePassword} disabled={pwLoading}
                style={{ padding: "10px", background: pwLoading ? T.textTer : T.text, color: T.bg === "#ffffff" ? "#fff" : T.bg, borderRadius: 8, fontSize: 13, fontWeight: 500, transition: "background 0.15s" }}>
                {pwLoading ? "Changing..." : "Update Password"}
              </button>
              {pwMsg && <div style={{ fontSize: 12, color: pwMsg.includes("✅") ? T.green : T.red, textAlign: "center" }}>{pwMsg}</div>}
            </div>
          </div>
        )}
      </div>

    </div>
  )
}


// ─── SCREENER PAGE ────────────────────────────────────────────────
// Row components live at top level: defined inside ScreenerPage they were a new
// component type on every render, so the sliders remounted mid-drag.
function ScreenerSliderRow({ label, minKey, maxKey, min, max, step = 1, suffix = "", filters, setF, T }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
        <span style={{ fontSize: 12, fontWeight: 500, color: T.textSub }}>{label}</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: T.text, fontFamily: T.mono }}>
          {filters[minKey]}{suffix} — {filters[maxKey] >= 9000 ? "∞" : filters[maxKey] + suffix}
        </span>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input type="range" min={min} max={max} step={step} value={filters[minKey]}
          onChange={e => setF(minKey, parseFloat(e.target.value))}
          style={{ flex: 1, accentColor: T.accent }} />
        <input type="range" min={min} max={max} step={step} value={filters[maxKey]}
          onChange={e => setF(maxKey, parseFloat(e.target.value))}
          style={{ flex: 1, accentColor: T.accent }} />
      </div>
    </div>
  )
}

function ScreenerSelectRow({ label, fkey, options, filters, setF, T }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <label style={{ display: "block", fontSize: 12, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>{label}</label>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {options.map(([val, lbl]) => (
          <button key={val} onClick={() => setF(fkey, val)}
            style={{ padding: "5px 14px", borderRadius: 16, fontSize: 12, fontWeight: 500, border: `1px solid ${filters[fkey] === val ? T.accent : T.border}`, background: filters[fkey] === val ? T.accentBg : T.bg, color: filters[fkey] === val ? T.accent : T.textSub, cursor: "pointer", transition: "all 0.15s" }}>
            {lbl}
          </button>
        ))}
      </div>
    </div>
  )
}

function ScreenerPage({ T, analyzeStock, setTab }) {
  const [filters, setFilters] = useState({
    min_rsi    : 0,   max_rsi  : 100,
    min_pe     : 0,   max_pe   : 9999,
    min_1y     : -100,max_1y   : 9999,
    min_1d     : -20, max_1d   : 20,
    macd_signal: "any",
    trend      : "any",
    asset_type : "all",
  })
  const [results, setResults]   = useState([])
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState("")
  const [screened, setScreened] = useState(0)
  const [ran, setRan]           = useState(false)

  const setF = (key, val) => setFilters(p => ({ ...p, [key]: val }))

  const presets = [
    { label: "🟢 Oversold Stocks",   desc: "RSI < 35, Bullish MACD",         f: { min_rsi:0, max_rsi:35, macd_signal:"bullish", trend:"any", asset_type:"stock", min_pe:0, max_pe:200, min_1y:-100, max_1y:500, min_1d:-20, max_1d:20 } },
    { label: "🔥 Momentum Picks",    desc: "1Y > 30%, Uptrend, Bullish MACD", f: { min_1y:30, max_1y:500, trend:"up", macd_signal:"bullish", asset_type:"all", min_rsi:0, max_rsi:100, min_pe:0, max_pe:9999, min_1d:-20, max_1d:20 } },
    { label: "💎 Value Stocks",      desc: "P/E < 20, 1Y > 10%",             f: { min_pe:1, max_pe:20, min_1y:10, max_1y:500, asset_type:"stock", min_rsi:0, max_rsi:100, macd_signal:"any", trend:"any", min_1d:-20, max_1d:20 } },
    { label: "🚀 Crypto Momentum",   desc: "Crypto, Uptrend, 1Y > 20%",      f: { asset_type:"crypto", trend:"up", min_1y:20, max_1y:9999, min_rsi:0, max_rsi:100, macd_signal:"any", min_pe:0, max_pe:9999, min_1d:-20, max_1d:20 } },
    { label: "📉 Overbought Alert",  desc: "RSI > 70 — possible correction",  f: { min_rsi:70, max_rsi:100, asset_type:"all", macd_signal:"any", trend:"any", min_pe:0, max_pe:9999, min_1y:-100, max_1y:500, min_1d:-20, max_1d:20 } },
    { label: "🛡️ Stable Large Cap",  desc: "Indian stocks, Uptrend, Low RSI", f: { asset_type:"stock", trend:"up", min_rsi:30, max_rsi:60, macd_signal:"any", min_pe:0, max_pe:9999, min_1y:-100, max_1y:500, min_1d:-20, max_1d:20 } },
  ]

  const runScreener = async () => {
    setLoading(true); setError(""); setResults([]); setRan(true)
    try {
      const params = new URLSearchParams({
        ...filters,
        min_pe : filters.min_pe  || 0,
        max_pe : filters.max_pe  || 9999,
      })
      const r = await axios.get(`${API}/screener?${params}`)
      setResults(r.data.results)
      setScreened(r.data.screened)
      if (r.data.results.length === 0) setError("No stocks matched your filters. Try adjusting the criteria.")
    } catch { setError("The screener couldn't run right now. Please try again.") }
    finally { setLoading(false) }
  }

  const rowProps = { filters, setF, T }

  return (
    <div className="fade-in" style={{ maxWidth: 1000, margin: "0 auto", padding: "20px 20px 80px" }}>

      {/* Header */}
      <div style={{ marginBottom: 18 }}>
        <h2 style={{ fontSize: 20, fontWeight: 500, color: T.text, marginBottom: 4 }}>🔍 Stock Screener</h2>
        <p style={{ fontSize: 13, color: T.textSub }}>Filter assets by RSI, P/E, returns, and trend. Covers Indian stocks, US stocks, Crypto, and Commodities.</p>
      </div>

      {/* Preset filters */}
      <div style={{ marginBottom: 18 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 10 }}>Quick Presets</div>
        <div className="three-col" style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 8 }}>
          {presets.map((p, i) => (
            <button key={i} onClick={() => { setFilters(p.f) }}
              style={{ padding: "10px 14px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.bg, cursor: "pointer", textAlign: "left", transition: "all 0.15s" }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.background = T.accentBg }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.background = T.bg }}>
              <div style={{ fontSize: 12, fontWeight: 500, color: T.text, marginBottom: 2 }}>{p.label}</div>
              <div style={{ fontSize: 11, color: T.textTer }}>{p.desc}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="two-col" style={{ display: "grid", gridTemplateColumns: "300px 1fr", gap: 14, alignItems: "start" }}>

        {/* Filters panel */}
        <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px", position: "sticky", top: 70 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: T.textTer, textTransform: "uppercase", letterSpacing: "1px", marginBottom: 16 }}>Filters</div>

          <ScreenerSelectRow {...rowProps} label="Asset Type" fkey="asset_type" options={[["all","All"],["stock","Stocks"],["crypto","Crypto"],["commodity","Commodities"],["index","Indices"]]} />
          <ScreenerSelectRow {...rowProps} label="MACD Signal" fkey="macd_signal" options={[["any","Any"],["bullish","Bullish 🟢"],["bearish","Bearish 🔴"]]} />
          <ScreenerSelectRow {...rowProps} label="Trend" fkey="trend" options={[["any","Any"],["up","Uptrend 🟢"],["down","Downtrend 🔴"]]} />

          <ScreenerSliderRow {...rowProps} label="RSI Range" minKey="min_rsi" maxKey="max_rsi" min={0} max={100} step={1} />
          <ScreenerSliderRow {...rowProps} label="P/E Ratio" minKey="min_pe" maxKey="max_pe" min={0} max={200} step={1} />
          <ScreenerSliderRow {...rowProps} label="1Y Return %" minKey="min_1y" maxKey="max_1y" min={-100} max={500} step={5} suffix="%" />
          <ScreenerSliderRow {...rowProps} label="1D Change %" minKey="min_1d" maxKey="max_1d" min={-20} max={20} step={0.5} suffix="%" />

          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={runScreener} disabled={loading}
              style={{ flex: 1, padding: 12, background: loading ? T.textTer : T.accent, color: "#fff", borderRadius: 10, fontSize: 13, fontWeight: 500, transition: "background 0.15s", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>
              {loading ? <><ThinkDots /> Scanning...</> : "🔍 Screen →"}
            </button>
            <button onClick={() => { setFilters({ min_rsi:0, max_rsi:100, min_pe:0, max_pe:9999, min_1y:-100, max_1y:9999, min_1d:-20, max_1d:20, macd_signal:"any", trend:"any", asset_type:"all" }); setResults([]); setRan(false); setError("") }}
              style={{ padding: "12px 14px", borderRadius: 10, border: `1px solid ${T.border}`, background: T.bgSub, color: T.textSub, fontSize: 13, cursor: "pointer", transition: "all 0.15s" }}
              title="Reset all filters">
              ↺
            </button>
          </div>
          <div style={{ fontSize: 11, color: T.textTer, textAlign: "center", marginTop: 8 }}>~30-40 seconds · 40 symbols scanned in parallel</div>
        </div>

        {/* Results */}
        <div>
          {!ran && !loading && (
            <div style={{ textAlign: "center", padding: "60px 20px", color: T.textTer }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>🔍</div>
              <div style={{ fontSize: 14, fontWeight: 500, color: T.textSub, marginBottom: 6 }}>Set your filters and click Screen Stocks</div>
              <div style={{ fontSize: 12 }}>Or pick a quick preset above</div>
            </div>
          )}

          {loading && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {[1,2,3,4,5,6].map(i => (
                <div key={i} style={{ height: 72, background: `linear-gradient(90deg,${T.skeletonA} 25%,${T.skeletonB} 50%,${T.skeletonA} 75%)`, backgroundSize: "600px 100%", animation: "shimmer 1.4s ease infinite", borderRadius: 12 }} />
              ))}
              <div style={{ textAlign: "center", fontSize: 12, color: T.textSub, marginTop: 4 }}>Scanning all symbols in parallel — please wait...</div>
            </div>
          )}

          {error && (
            <div style={{ background: T.redBg, border: `1px solid ${T.redBd}`, borderRadius: 10, padding: "14px 16px", color: T.red, fontSize: 13 }}>❌ {error}</div>
          )}

          {results.length > 0 && (
            <div className="fade-up">
              <div style={{ fontSize: 12, color: T.textSub, marginBottom: 10 }}>
                <strong style={{ color: T.accent }}>{results.length}</strong> of {screened} assets matched · sorted by 1Y return
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {results.map((r, i) => {
                  const isUp1d = r.change_1d >= 0
                  const isUp1y = r.change_1y >= 0
                  const rsiColor = r.rsi < 30 ? T.green : r.rsi > 70 ? T.red : T.amber
                  const typeEmoji = { stock: "📈", crypto: "₿", commodity: "🏅", index: "📊" }[r.asset_type] || "📈"
                  return (
                    <div key={i} onClick={() => { setTab("stocks"); setTimeout(() => analyzeStock(r.symbol), 100) }}
                      style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: 12, padding: "12px 16px", cursor: "pointer", transition: "all 0.15s", display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}
                      onMouseEnter={e => { e.currentTarget.style.borderColor = T.accent; e.currentTarget.style.boxShadow = T.shadow }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor = T.border; e.currentTarget.style.boxShadow = "none" }}>

                      {/* Rank */}
                      <div style={{ fontSize: 12, fontWeight: 700, color: T.textTer, width: 24, textAlign: "center", flexShrink: 0 }}>#{i+1}</div>

                      {/* Name + symbol */}
                      <div style={{ flex: 1, minWidth: 120 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.text, display: "flex", alignItems: "center", gap: 6 }}>
                          {typeEmoji} {r.name}
                        </div>
                        <div style={{ fontSize: 11, color: T.textTer, marginTop: 1 }}>{r.symbol}</div>
                      </div>

                      {/* Price */}
                      <div style={{ textAlign: "right", minWidth: 80 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: T.text, fontFamily: T.mono }}>
                          {r.currency === "USD" ? "$" : "₹"}{r.price?.toLocaleString("en-IN")}
                        </div>
                        <div style={{ fontSize: 11, color: isUp1d ? T.green : T.red, fontWeight: 500 }}>
                          {isUp1d ? "▲" : "▼"} {Math.abs(r.change_1d).toFixed(2)}% today
                        </div>
                      </div>

                      {/* RSI */}
                      <div style={{ textAlign: "center", minWidth: 60 }}>
                        <div style={{ fontSize: 10, color: T.textTer, marginBottom: 2 }}>RSI</div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: rsiColor, fontFamily: T.mono }}>{r.rsi?.toFixed(1)}</div>
                      </div>

                      {/* P/E */}
                      <div style={{ textAlign: "center", minWidth: 50 }}>
                        <div style={{ fontSize: 10, color: T.textTer, marginBottom: 2 }}>P/E</div>
                        <div style={{ fontSize: 13, fontWeight: 500, color: T.text, fontFamily: T.mono }}>{r.pe || "—"}</div>
                      </div>

                      {/* 1Y Return */}
                      <div style={{ textAlign: "center", minWidth: 70 }}>
                        <div style={{ fontSize: 10, color: T.textTer, marginBottom: 2 }}>1Y Return</div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: isUp1y ? T.green : T.red, fontFamily: T.mono }}>
                          {isUp1y ? "▲" : "▼"} {Math.abs(r.change_1y).toFixed(1)}%
                        </div>
                      </div>

                      {/* MACD + Trend badges */}
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, fontWeight: 600, color: r.macd === "Bullish" ? T.green : T.red, background: r.macd === "Bullish" ? T.greenBg : T.redBg, border: `1px solid ${r.macd === "Bullish" ? T.greenBd : T.redBd}` }}>
                          {r.macd}
                        </span>
                        <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 12, fontWeight: 600, color: r.trend === "Uptrend" ? T.green : T.red, background: r.trend === "Uptrend" ? T.greenBg : T.redBg, border: `1px solid ${r.trend === "Uptrend" ? T.greenBd : T.redBd}` }}>
                          {r.trend === "Uptrend" ? "↑ Up" : "↓ Down"}
                        </span>
                      </div>

                      <div style={{ fontSize: 11, color: T.accent, flexShrink: 0 }}>Analyze →</div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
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

  // Nav
  const [tab, setTab] = useState("home")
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
      {tab === "home"   && <HomePage setTab={setTab} setInput={setInput} chatInputRef={chatInputRef} T={T} watchlist={watchlist} setWatchlist={setWatchlist} analyzeStock={analyzeStock} />}
      {tab === "chat"   && <ChatPage messages={messages} input={input} setInput={setInput} loading={chatLoading} sendMessage={sendMessage} onClearChat={clearChat} chatEndRef={chatEndRef} chatInputRef={chatInputRef} lastStockData={stockData} riskProfile={riskProfile} T={T} />}
      {tab === "stocks" && <StocksPage symbol={symbol} setSymbol={setSymbol} suggestions={suggestions} stockData={stockData} stockReport={stockReport} stockLoading={stockLoading} stockError={stockError} analyzeStock={analyzeStock} T={T} addToWatchlist={addToWatchlist} isWatched={isWatched} tradingStyle={tradingStyle} setTradingStyle={saveTradingStyle} />}
      {tab === "tax"    && <TaxPage taxForm={taxForm} setTaxForm={setTaxForm} taxResult={taxResult} taxLoading={taxLoading} calculateTax={calculateTax} T={T} />}
      {tab === "sip"     && <SipPage sipMode={sipMode} setSipMode={setSipMode} sipForm={sipForm} setSipForm={setSipForm} sipResult={sipResult} sipLoading={sipLoading} calculateSip={calculateSip} T={T} />}
      {tab === "news"    && <NewsPage T={T} />}
      {tab === "compare"  && <ComparePage T={T} analyzeStock={analyzeStock} setTab={setTab} />}
      {tab === "screener" && <ScreenerPage T={T} analyzeStock={analyzeStock} setTab={setTab} />}
      {tab === "profile" && (profile
        ? <ProfilePage key={profileKey} authUser={authUser} profile={profile} onSaveProfile={updateProfile} onGoalsChange={setGoals} onRerunSetup={() => setShowSetup(true)} messageCount={messages.length - 1} T={T} watchlist={watchlist} analyzeStock={analyzeStock} setTab={setTab} />
        : <div style={{ maxWidth: 720, margin: "0 auto", padding: "20px 20px 80px" }}>
            {[120, 80, 200, 160].map((h, i) => <Skeleton key={i} h={h} T={T} style={{ marginBottom: 12 }} />)}
          </div>)}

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