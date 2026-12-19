import { useState } from "react"
import axios from "axios"
import { toast } from "sonner"
import { ConfirmDialog } from "../components/ui/ConfirmDialog"
import { Btn, ThinkDots } from "../components/ui/primitives"
import { API } from "../lib/api"
import { EMPTY_LIST, inr } from "../lib/format"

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
    try { const r = await fn(); onGoalsChange(r.data.goals); setEditId(null); return true }
    catch (err) { setError(typeof err.response?.data?.detail === "string" ? err.response.data.detail : "Couldn't save the goal. Check the values and try again."); return false }
    finally { setBusy(false) }
  }
  const save = () => {
    const body = { name: form.name.trim(), target_amount: parseFloat(form.target_amount) || 0, saved_amount: parseFloat(form.saved_amount) || 0, target_year: parseInt(form.target_year) || null }
    if (!body.name || body.target_amount <= 0) { setError("Give the goal a name and an amount."); return }
    call(() => editId === "new" ? axios.post(`${API}/goals`, body) : axios.put(`${API}/goals/${encodeURIComponent(editId)}`, body))
  }
  // Ask in a confirmation dialog first, then delete.
  const [pendingDelete, setPendingDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const remove = (g) => setPendingDelete(g)
  const doRemove = async () => {
    const g = pendingDelete
    setDeleting(true)
    try {
      const r = await axios.delete(`${API}/goals/${encodeURIComponent(g.id)}`)
      onGoalsChange(r.data.goals)
      toast.success(`Deleted “${g.name}”`)
    } catch {
      toast.error(`Couldn't delete “${g.name}”. Please try again.`)
    } finally {
      setDeleting(false); setPendingDelete(null)
    }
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
          <button onClick={() => open(null)} style={{ fontSize: 12, fontWeight: 500, color: T.accent, background: T.accentBg, border: `1px solid color-mix(in srgb, ${T.accent} 20%, transparent)`, borderRadius: 8, padding: "5px 12px", cursor: "pointer" }}>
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
        <div className="fade-in" style={{ marginTop: 12, border: `1px solid color-mix(in srgb, ${T.accent} 33%, transparent)`, borderRadius: 10, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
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

      <ConfirmDialog open={Boolean(pendingDelete)} title="Delete this goal?" confirmLabel="Delete goal" danger
        busy={deleting} onConfirm={doRemove} onCancel={() => setPendingDelete(null)}>
        “{pendingDelete?.name}” and its saved progress will be removed. This can't be undone.
      </ConfirmDialog>
    </div>
  )
}

export function ProfilePage({ authUser, profile, onSaveProfile, onGoalsChange, onRerunSetup, messageCount, T, watchlist, analyzeStock, setTab }) {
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
        <div style={{ width: 72, height: 72, borderRadius: "50%", background: T.accentBg, border: `2px solid color-mix(in srgb, ${T.accent} 27%, transparent)`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 700, color: T.accent, flexShrink: 0 }}>
          {authUser?.name?.charAt(0)?.toUpperCase() || "U"}
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 20, fontWeight: 600, color: T.text, marginBottom: 4 }}>{authUser?.name}</div>
          <div style={{ fontSize: 13, color: T.textSub, marginBottom: 6 }}>{authUser?.email}</div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 20, background: T.accentBg, color: T.accent, border: `1px solid color-mix(in srgb, ${T.accent} 20%, transparent)` }}>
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
                onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${T.accent} 13%, transparent)` }}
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
                    onFocus={e => { e.target.style.borderColor = T.accent; e.target.style.boxShadow = `0 0 0 3px color-mix(in srgb, ${T.accent} 13%, transparent)` }}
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
