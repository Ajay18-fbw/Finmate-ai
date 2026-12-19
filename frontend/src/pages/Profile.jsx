import { useId, useState } from "react"
import { useNavigate } from "react-router"
import axios from "axios"
import { toast } from "sonner"
import { ChevronDown, Lock, MessageSquare, Pencil, Plus, Star, Target, Trash2, Wand2 } from "lucide-react"
import { Ring } from "../components/charts/Ring"
import { ChoiceCard } from "../components/ui/ChoiceCard"
import { RISK_CHOICES, STYLE_CHOICES } from "../lib/choices"
import { ConfirmDialog } from "../components/ui/ConfirmDialog"
import { Counter } from "../components/ui/Counter"
import { API } from "../lib/api"
import { EMPTY_LIST, inr } from "../lib/format"
import styles from "./Profile.module.css"

// ─── PROFILE PAGE ─────────────────────────────────────────────────
const RING_COLORS = ["var(--a1)", "var(--a2)", "var(--up)", "var(--warn)"]

// Goals with progress rings and the monthly saving each needs (computed by the backend).
function GoalsSection({ goals, onGoalsChange }) {
  const id = useId()
  const blank = { name: "", target_amount: "", saved_amount: "", target_year: String(new Date().getFullYear() + 5) }
  const [form, setForm] = useState(blank)
  const [editId, setEditId] = useState(null)   // null = closed, "new" = adding, else goal id
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [pendingDelete, setPendingDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)

  const open = (g) => {
    setError("")
    if (!g) { setForm(blank); setEditId("new"); return }
    setForm({ name: g.name, target_amount: String(g.target_amount || ""), saved_amount: String(g.saved_amount || ""), target_year: g.target_year ? String(g.target_year) : "" })
    setEditId(g.id)
  }
  const save = async (e) => {
    e.preventDefault()
    const body = { name: form.name.trim(), target_amount: parseFloat(form.target_amount) || 0, saved_amount: parseFloat(form.saved_amount) || 0, target_year: parseInt(form.target_year) || null }
    if (!body.name || body.target_amount <= 0) { setError("Give the goal a name and an amount."); return }
    setBusy(true); setError("")
    try {
      const r = await (editId === "new" ? axios.post(`${API}/goals`, body) : axios.put(`${API}/goals/${encodeURIComponent(editId)}`, body))
      onGoalsChange(r.data.goals); setEditId(null)
      toast.success(editId === "new" ? `Added “${body.name}”` : `Saved “${body.name}”`)
    } catch (err) {
      setError(typeof err.response?.data?.detail === "string" ? err.response.data.detail : "Couldn't save the goal. Check the values and try again.")
    } finally { setBusy(false) }
  }
  const doRemove = async () => {
    const g = pendingDelete
    setDeleting(true)
    try {
      const r = await axios.delete(`${API}/goals/${encodeURIComponent(g.id)}`)
      onGoalsChange(r.data.goals)
      toast.success(`Deleted “${g.name}”`)
    } catch { toast.error(`Couldn't delete “${g.name}”. Please try again.`) }
    finally { setDeleting(false); setPendingDelete(null) }
  }
  const field = (key, label, type = "number", extra = {}) => (
    <div className="fm-field">
      <label className="fm-label" htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} className={`fm-input ${type === "number" ? "num" : ""}`} type={type} min={type === "number" ? "0" : undefined}
        inputMode={type === "number" ? "numeric" : undefined} value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} {...extra} />
    </div>
  )

  return (
    <section className="fm-card" aria-labelledby={`${id}-title`}>
      <div className={styles.cardHead}>
        <h2 id={`${id}-title`} className={styles.title}>Goals <span className={styles.count}>{goals.length}</span></h2>
        {editId === null && <button type="button" className="btn-ghost" onClick={() => open(null)}><Plus size={15} aria-hidden="true" /> Add goal</button>}
      </div>

      {goals.length === 0 && editId === null && (
        <p className={styles.muted}>No goals yet. Add one (an emergency fund, a house, a car) and FinMate works out the monthly saving it needs.</p>
      )}

      <ul className={styles.goals}>
        {goals.map((g, i) => {
          const pct = Math.round(g.progress_pct || 0)
          return (
            <li key={g.id} className={styles.goal}>
              <Ring pct={pct} size={72} color={RING_COLORS[i % RING_COLORS.length]} label={`${g.name}: ${pct}% saved`}>
                <b className={`num ${styles.ringPct}`}>{pct}%</b>
              </Ring>
              <div className={styles.goalBody}>
                <div className={styles.goalTop}>
                  <h3>{g.name}</h3>
                  <span className={`num ${styles.goalAmt}`}>{inr(g.saved_amount)} / {inr(g.target_amount)}{g.target_year ? ` · by ${g.target_year}` : ""}</span>
                </div>
                <p className={styles.plan}>
                  {g.progress_pct >= 100 ? "✅ Reached!"
                    : g.monthly_needed ? <>Save about <b>{inr(g.monthly_needed)} a month</b> <span className={styles.assume}>(assumes {g.assumed_return}% a year)</span></>
                    : g.years_left !== null && g.years_left <= 0 ? "The target year has passed. Update it to get a monthly plan."
                    : "Add a target year to get a monthly plan."}
                </p>
              </div>
              <div className={styles.goalActions}>
                <button type="button" className="icon-btn" onClick={() => open(g)} disabled={busy} aria-label={`Edit ${g.name}`} title="Edit"><Pencil size={15} aria-hidden="true" /></button>
                <button type="button" className={`icon-btn ${styles.danger}`} onClick={() => setPendingDelete(g)} disabled={busy} aria-label={`Delete ${g.name}`} title="Delete"><Trash2 size={15} aria-hidden="true" /></button>
              </div>
            </li>
          )
        })}
      </ul>

      {editId !== null && (
        <form className={`fade-in ${styles.goalForm}`} onSubmit={save} aria-label={editId === "new" ? "New goal" : "Edit goal"}>
          <h3>{editId === "new" ? "New goal" : "Edit goal"}</h3>
          {field("name", "Goal name", "text", { placeholder: "e.g. Emergency fund", autoFocus: true })}
          <div className={styles.three}>
            {field("target_amount", "Amount needed (₹)")}
            {field("saved_amount", "Saved so far (₹)")}
            {field("target_year", "By year")}
          </div>
          {error && <div className="fm-alert" role="alert">{error}</div>}
          <div className={styles.formActions}>
            <button type="submit" className="fm-btn" disabled={busy}>{busy ? "Saving…" : "Save goal"}</button>
            <button type="button" className="btn-ghost" onClick={() => setEditId(null)} disabled={busy}>Cancel</button>
          </div>
        </form>
      )}

      <ConfirmDialog open={Boolean(pendingDelete)} title="Delete this goal?" confirmLabel="Delete goal" danger
        busy={deleting} onConfirm={doRemove} onCancel={() => setPendingDelete(null)}>
        “{pendingDelete?.name}” and its saved progress will be removed. This can't be undone.
      </ConfirmDialog>
    </section>
  )
}

function PasswordSection() {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [oldPw, setOldPw] = useState("")
  const [newPw, setNewPw] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const submit = async (e) => {
    e.preventDefault()
    if (!oldPw || !newPw) { setError("Enter your current password and a new one."); return }
    if (newPw.length < 6) { setError("The new password must be at least 6 characters."); return }
    setBusy(true); setError("")
    try {
      await axios.post(`${API}/auth/change-password`, { old_password: oldPw, new_password: newPw })
      toast.success("Password changed")
      setOldPw(""); setNewPw(""); setOpen(false)
    } catch (err) {
      setError(typeof err.response?.data?.detail === "string" ? err.response.data.detail : "Couldn't change the password. Please try again.")
    } finally { setBusy(false) }
  }
  return (
    <section className={`fm-card ${styles.pw}`}>
      <button type="button" className={styles.disclosure} aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => setOpen(o => !o)}>
        <span><Lock size={16} aria-hidden="true" /> Change password</span>
        <ChevronDown size={18} className={open ? styles.flip : ""} aria-hidden="true" />
      </button>
      {open && (
        <form id={`${id}-panel`} className={`fade-in ${styles.pwForm}`} onSubmit={submit}>
          <div className="fm-field">
            <label className="fm-label" htmlFor={`${id}-old`}>Current password</label>
            <input id={`${id}-old`} className="fm-input" type="password" autoComplete="current-password" value={oldPw} onChange={e => setOldPw(e.target.value)} />
          </div>
          <div className="fm-field">
            <label className="fm-label" htmlFor={`${id}-new`}>New password</label>
            <input id={`${id}-new`} className="fm-input" type="password" autoComplete="new-password" value={newPw} onChange={e => setNewPw(e.target.value)} aria-describedby={`${id}-hint`} />
            <small id={`${id}-hint`} className={styles.hint}>At least 6 characters.</small>
          </div>
          {error && <div className="fm-alert" role="alert">{error}</div>}
          <button type="submit" className="fm-btn" disabled={busy}>{busy ? "Changing…" : "Update password"}</button>
        </form>
      )}
    </section>
  )
}

export function ProfilePage({ authUser, profile, onSaveProfile, onGoalsChange, onRerunSetup, messageCount, watchlist }) {
  const id = useId()
  const navigate = useNavigate()
  const [saving, setSaving] = useState(false)
  // Editable fields (start from the saved account profile)
  const [salary, setSalary] = useState(profile.salary || 0)
  const [expenses, setExpenses] = useState(profile.expenses || 0)
  const [risk, setRisk] = useState(profile.risk_profile || "moderate")
  const [style, setStyle] = useState(profile.trading_style || "swing")
  const dirty = salary !== (profile.salary || 0) || expenses !== (profile.expenses || 0)
    || risk !== (profile.risk_profile || "moderate") || style !== (profile.trading_style || "swing")
  const savings = salary - expenses
  const goals = profile.goals || EMPTY_LIST
  const riskInfo = RISK_CHOICES.find(r => r.key === risk), styleInfo = STYLE_CHOICES.find(s => s.key === style)

  const saveProfile = async (e) => {
    e?.preventDefault()
    setSaving(true)
    try { await onSaveProfile({ salary, expenses, risk_profile: risk, trading_style: style }); toast.success("Profile saved") }
    catch { toast.error("Couldn't save your profile. Please try again.") }
    finally { setSaving(false) }
  }

  return (
    <div className={`page fade-in ${styles.page}`}>
      {/* Header */}
      <section className={`fm-card ${styles.head}`}>
        <div className={styles.avatar} aria-hidden="true">{authUser?.name?.charAt(0)?.toUpperCase() || "U"}</div>
        <div className={styles.who}>
          <h1 className={styles.name}>{authUser?.name}</h1>
          <p className={styles.email}>{authUser?.email}</p>
          <div className={styles.pills}>
            <span className="pill">{riskInfo?.icon} {riskInfo?.label} investor</span>
            <span className="pill">{styleInfo?.icon} {styleInfo?.label} trader</span>
          </div>
        </div>
      </section>

      {/* Stats */}
      <div className={styles.stats}>
        {[
          { icon: <Star size={18} />, label: "On your watchlist", value: watchlist.length, c: "var(--warn)" },
          { icon: <MessageSquare size={18} />, label: "Chat messages", value: Math.max(0, messageCount), c: "var(--a1)" },
          { icon: <Target size={18} />, label: "Goals set", value: goals.length, c: "var(--up)" },
        ].map(s => (
          <div key={s.label} className={`fm-card ${styles.stat}`} style={{ "--c": s.c }}>
            <span className={styles.statIcon} aria-hidden="true">{s.icon}</span>
            <div><Counter value={s.value} className={styles.statNum} /><div className={styles.statLabel}>{s.label}</div></div>
          </div>
        ))}
      </div>

      <form className={styles.form} onSubmit={saveProfile} aria-label="Your profile">
        {/* Money */}
        <section className="fm-card" aria-labelledby={`${id}-money`}>
          <div className={styles.cardHead}>
            <h2 id={`${id}-money`} className={styles.title}>Monthly money</h2>
            <button type="button" className={`btn-ghost ${styles.wizard}`} onClick={onRerunSetup}><Wand2 size={15} aria-hidden="true" /> Run the setup wizard</button>
          </div>
          <div className="g2">
            <div className="fm-field">
              <label className="fm-label" htmlFor={`${id}-sal`}>Monthly salary (₹)</label>
              <input id={`${id}-sal`} className="fm-input num" type="number" min="0" inputMode="numeric" value={salary} onChange={e => setSalary(parseInt(e.target.value) || 0)} />
            </div>
            <div className="fm-field">
              <label className="fm-label" htmlFor={`${id}-exp`}>Monthly expenses (₹)</label>
              <input id={`${id}-exp`} className="fm-input num" type="number" min="0" inputMode="numeric" value={expenses} onChange={e => setExpenses(parseInt(e.target.value) || 0)} />
            </div>
          </div>
          {salary > 0 && expenses > 0 && (savings >= 0
            ? <p className={styles.savings}>You save <b className="num">{inr(savings)}</b> a month, {Math.round((savings / salary) * 100)}% of your income.</p>
            : <div className="fm-alert" role="status">Your expenses are {inr(-savings)} more than your salary each month.</div>)}
        </section>

        {/* Risk */}
        <fieldset className={`fm-card ${styles.set}`}>
          <legend className={styles.legend}>Risk appetite</legend>
          <div className={`g3 ${styles.choices}`}>
            {RISK_CHOICES.map(({ key, ...c }) => <ChoiceCard key={key} name="profile-risk" value={key} checked={risk === key} onChange={setRisk} {...c} />)}
          </div>
        </fieldset>

        {/* Style */}
        <fieldset className={`fm-card ${styles.set}`}>
          <legend className={styles.legend}>Trading style</legend>
          <p className={styles.muted}>AI stock reports use this style for entry, stop-loss and targets.</p>
          <div className={`g4 ${styles.choices}`}>
            {STYLE_CHOICES.map(({ key, ...c }) => <ChoiceCard key={key} name="profile-style" value={key} checked={style === key} onChange={setStyle} {...c} />)}
          </div>
        </fieldset>

        <div className={`${styles.saveBar} ${dirty ? styles.dirty : ""}`}>
          <span className={styles.saveNote} aria-live="polite">{dirty ? "You have unsaved changes." : "All changes saved."}</span>
          <button type="submit" className="fm-btn" disabled={saving}>{saving ? "Saving…" : "Save profile"}</button>
        </div>
      </form>

      <GoalsSection goals={goals} onGoalsChange={onGoalsChange} />

      {watchlist.length > 0 && (
        <section className="fm-card" aria-labelledby={`${id}-wl`}>
          <h2 id={`${id}-wl`} className={styles.title}>Your watchlist <span className={styles.count}>{watchlist.length}</span></h2>
          <div className={styles.chips}>
            {watchlist.map(w => (
              <button key={w.symbol} type="button" className="chip" onClick={() => navigate(`/stocks/${encodeURIComponent(w.symbol)}`)}>
                <Star size={13} aria-hidden="true" /> {w.name || w.symbol}
              </button>
            ))}
          </div>
        </section>
      )}

      <PasswordSection />
    </div>
  )
}
