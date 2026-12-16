import { useState } from "react"
import axios from "axios"
import { ThinkDots } from "../components/ui/primitives"
import { API, setToken, setUser } from "../lib/api"

// ─── AUTH SCREEN ──────────────────────────────────────────────────
export function AuthScreen({ onAuth, T }) {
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
