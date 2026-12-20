import { useId, useState } from "react"
import axios from "axios"
import { AlertCircle, CheckCircle2, Eye, EyeOff, Lock, LineChart } from "lucide-react"
import { LogoLockup } from "../components/ui/Logo"
import { API, setToken, setUser } from "../lib/api"
import { indianMarketStatus } from "../lib/market"
import styles from "./Auth.module.css"

// Turns server errors into plain English.
function authError(err) {
  const raw = err.response?.data?.detail || ""
  if (!err.response) return "Couldn't reach FinMate. Check your connection and try again."
  if (typeof raw !== "string" || !raw || raw.includes("truncate") || raw.includes("bcrypt") || raw.includes("72")) return "Something went wrong. Please try again."
  if (raw.includes("already registered")) return "This email is already registered. Please sign in."
  if (raw.includes("Invalid email or password")) return "Incorrect email or password. Please try again."
  return raw
}

// ─── Sign in / Create account ─────────────────────────────────────
export function AuthScreen({ onAuth, aside }) {
  const [mode, setMode]       = useState("login")   // "login" | "register"
  const [name, setName]       = useState("")
  const [email, setEmail]     = useState("")
  const [password, setPass]   = useState("")
  const [showPass, setShowP]  = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError]     = useState("")
  const [success, setSuccess] = useState("")
  const [resetHint, setResetHint] = useState(false)
  const id = useId()
  const market = indianMarketStatus()

  const switchMode = (m) => { setMode(m); setError(""); setSuccess(""); setResetHint(false) }

  const submit = async (e) => {
    e.preventDefault()
    setError(""); setSuccess("")
    if (mode === "register" && !name.trim()) { setError("Please enter your name."); return }
    if (!email.trim() || !password.trim()) { setError("Email and password are required."); return }
    if (password.length < 6) { setError("Password must be at least 6 characters."); return }

    setLoading(true)
    try {
      const endpoint = mode === "login" ? "/auth/login" : "/auth/register"
      const payload  = mode === "login"
        ? { email: email.trim(), password }
        : { name: name.trim(), email: email.trim(), password }
      const r = await axios.post(`${API}${endpoint}`, payload)
      setToken(r.data.token)
      setUser(r.data.user)
      if (mode === "register") setSuccess(`Account created. Welcome, ${r.data.user.name}!`)
      setTimeout(() => onAuth(r.data.user), 500)
    } catch (err) {
      setError(authError(err))
    } finally { setLoading(false) }
  }

  const isLogin = mode === "login"
  return (
    <div className={styles.page}>
      <div className={`${styles.wrap} scale-in`}>
        <div className={styles.brand}>
          <LogoLockup size={46} />
          <p className={styles.tagline}>Your personal <span className="grad-text">CA, broker</span> and money coach.</p>
        </div>

        <div className={`fm-card ${styles.card}`}>
          <div className={styles.tabs} role="tablist" aria-label="Sign in or create an account">
            {[["login", "Sign in"], ["register", "Create account"]].map(([m, label]) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} aria-controls={`${id}-form`}
                className={mode === m ? `${styles.tab} ${styles.on}` : styles.tab} onClick={() => switchMode(m)}>
                {label}
              </button>
            ))}
          </div>

          <form id={`${id}-form`} className={styles.form} onSubmit={submit} noValidate>
            <h1 className="sr-only">{isLogin ? "Sign in to FinMate AI" : "Create your FinMate AI account"}</h1>
            {!isLogin && (
              <div className="fm-field">
                <label className="fm-label" htmlFor={`${id}-name`}>Full name</label>
                <input id={`${id}-name`} className="fm-input" value={name} onChange={e => setName(e.target.value)}
                  placeholder="e.g. Ajay Singh" autoComplete="name" maxLength={80} />
              </div>
            )}
            <div className="fm-field">
              <label className="fm-label" htmlFor={`${id}-email`}>Email address</label>
              <input id={`${id}-email`} className="fm-input" type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="you@example.com" autoComplete="email" inputMode="email" />
            </div>
            <div className="fm-field">
              <div className={styles.labelRow}>
                <label className="fm-label" htmlFor={`${id}-pass`}>Password</label>
                {isLogin && (
                  <button type="button" className={styles.link} onClick={() => setResetHint(h => !h)} aria-expanded={resetHint}>
                    Forgot password?
                  </button>
                )}
              </div>
              <div className={styles.passWrap}>
                <input id={`${id}-pass`} className="fm-input" type={showPass ? "text" : "password"} value={password}
                  onChange={e => setPass(e.target.value)} placeholder="At least 6 characters"
                  autoComplete={isLogin ? "current-password" : "new-password"} />
                <button type="button" className={styles.eye} onClick={() => setShowP(s => !s)}
                  aria-label={showPass ? "Hide password" : "Show password"} aria-pressed={showPass}>
                  {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {resetHint && (
                <p className={styles.hint}>
                  Password reset by email isn't available yet. If you're signed in on another device, you can change your password on the Profile page.
                </p>
              )}
            </div>

            <div aria-live="polite">
              {error && <div className="fm-alert fade-in" role="alert"><AlertCircle size={17} aria-hidden="true" /> {error}</div>}
              {success && <div className="fm-alert ok fade-in"><CheckCircle2 size={17} aria-hidden="true" /> {success}</div>}
            </div>

            <button type="submit" className={`fm-btn ${styles.submit}`} disabled={loading} aria-busy={loading || undefined}>
              {loading
                ? <><span className="dots" aria-hidden="true"><i /><i /><i /></span> {isLogin ? "Signing in…" : "Creating account…"}</>
                : isLogin ? "Sign in →" : "Create account →"}
            </button>

            {!isLogin && (
              <p className={styles.terms}>
                FinMate is an educational tool, not SEBI-registered investment advice.
              </p>
            )}
          </form>
        </div>

        {aside && <div className={styles.aside}>{aside}</div>}

        <div className={styles.trust}>
          <span><span className={market.is_open ? "live-dot" : "live-dot off"} aria-hidden="true" /> {market.is_open ? "NSE open now" : "NSE closed now"}</span>
          <span><Lock size={14} aria-hidden="true" /> Passwords stored hashed</span>
          <span><LineChart size={14} aria-hidden="true" /> AI by Groq · Data via Yahoo Finance</span>
        </div>
      </div>
    </div>
  )
}
