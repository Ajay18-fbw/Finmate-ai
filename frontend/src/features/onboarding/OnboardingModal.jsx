import { useState } from "react"
import { Btn } from "../../components/ui/primitives"
import { inr } from "../../lib/format"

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

export function OnboardingModal({ name, initial, onFinish, onSkip, T }) {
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
