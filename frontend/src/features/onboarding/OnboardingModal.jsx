import { useEffect, useId, useRef, useState } from "react"
import { Counter } from "../../components/ui/Counter"
import { useTilt } from "../../hooks/useTilt"
import { inr } from "../../lib/format"
import styles from "./OnboardingModal.module.css"

// ─── SETUP WIZARD (first login, or rerun from Profile) ───────────
// Asks for the numbers the AI needs, so advice uses the user's real income,
// expenses, risk appetite and goals instead of guesses.
const RISK_CHOICES = [
  { key: "conservative", icon: "🛡️", label: "Conservative", desc: "Capital protection first. FD, PPF, debt funds.", c: "var(--up)" },
  { key: "moderate",     icon: "⚖️", label: "Moderate",     desc: "Balanced mix of equity and debt.", c: "var(--a1)" },
  { key: "aggressive",   icon: "🚀", label: "Aggressive",   desc: "Maximum growth. Stocks, small-cap. High risk.", c: "var(--a2)" },
]
const STYLE_CHOICES = [
  { key: "intraday",   icon: "⚡", label: "Intraday",   desc: "Same day", c: "var(--warn)" },
  { key: "swing",      icon: "🔄", label: "Swing",      desc: "2–10 days", c: "var(--a1)" },
  { key: "positional", icon: "📅", label: "Positional", desc: "Weeks to months", c: "var(--a2)" },
  { key: "longterm",   icon: "🌱", label: "Long-term",  desc: "1+ year", c: "var(--up)" },
]
const TITLES = ["Your monthly money", "Your risk appetite", "How you invest in stocks", "Your first goal (optional)"]

// A radio option drawn as a tilt card; a real radio input keeps arrow keys working.
function ChoiceCard({ name, value, checked, onChange, icon, label, desc, c }) {
  const ref = useTilt(8)
  return (
    <label ref={ref} className={`tilt ${styles.choice} ${checked ? styles.checked : ""}`} style={{ "--c": c }}>
      <input type="radio" name={name} value={value} checked={checked} onChange={() => onChange(value)} className={styles.radio} />
      <span className="shine" aria-hidden="true" />
      <span className={styles.choiceIcon} aria-hidden="true">{icon}</span>
      <span>
        <span className={styles.choiceLabel}>{label}</span>
        <span className={styles.choiceDesc}>{desc}</span>
      </span>
    </label>
  )
}

function NumberField({ id, label, value, onChange, placeholder }) {
  return (
    <div className="fm-field">
      <label className="fm-label" htmlFor={id}>{label}</label>
      <input id={id} className="fm-input num" type="number" min="0" inputMode="numeric" value={value} placeholder={placeholder}
        onChange={e => onChange(e.target.value)} />
    </div>
  )
}

export function OnboardingModal({ name, initial, onFinish, onSkip }) {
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
  const dialog = useRef(null)
  const id = useId()

  // Native <dialog>: focus stays inside and the rest of the page is inert.
  useEffect(() => {
    const d = dialog.current
    if (d && !d.open) d.showModal()
    return () => { if (d?.open) d.close() }
  }, [])

  // Each step replaces the fields, so move focus to the new step's first field
  // (the chosen option for radio steps); otherwise keyboard users lose their place.
  const body = useRef(null)
  useEffect(() => {
    const el = body.current
    ;(el?.querySelector("input:checked") || el?.querySelector("input"))?.focus()
  }, [step])

  const salaryNum = parseInt(salary) || 0
  const expNum    = parseInt(expenses) || 0
  const savings   = salaryNum - expNum
  const canNext   = step !== 0 || salaryNum > 0
  const last      = step === TITLES.length - 1

  const finish = async () => {
    setSaving(true); setError("")
    const goal = goalName.trim() && parseFloat(goalAmt) > 0
      ? { name: goalName.trim(), target_amount: parseFloat(goalAmt), target_year: parseInt(goalYear) || null, saved_amount: 0 }
      : null
    try {
      await onFinish({ salary: salaryNum, expenses: expNum, risk_profile: risk, trading_style: style }, goal)
    } catch {
      setError("Couldn't save. Check your connection and try again.")
      setSaving(false)
    }
  }

  const next = (e) => {
    e.preventDefault()
    if (!canNext) { setError("Enter your monthly income to continue."); return }
    setError("")
    if (last) finish(); else setStep(step + 1)
  }

  return (
    <dialog ref={dialog} className={styles.dialog} aria-labelledby={`${id}-title`}
      onCancel={e => e.preventDefault() /* use "Skip for now" to close */}>
      <form className={styles.panel} onSubmit={next}>
        <div className={styles.progress} role="progressbar" aria-label="Setup progress"
          aria-valuemin={1} aria-valuemax={TITLES.length} aria-valuenow={step + 1}>
          <i style={{ width: `${((step + 1) / TITLES.length) * 100}%` }} />
        </div>
        <div className={styles.stepNo}>Step {step + 1} of {TITLES.length}</div>
        <h2 id={`${id}-title`} className={styles.title}>{step === 0 ? <>Welcome, <span className="grad-text">{name || "there"}</span> 👋</> : TITLES[step]}</h2>

        <div key={step} ref={body} className={styles.body}>
          {step === 0 && (
            <>
              <p className={styles.lead}>FinMate gives advice using your real numbers. This takes under a minute, and you can change anything later on the Profile page.</p>
              <div className={styles.two}>
                <NumberField id={`${id}-sal`} label="Monthly take-home income (₹)" value={salary} onChange={setSalary} placeholder="e.g. 60000" />
                <NumberField id={`${id}-exp`} label="Monthly expenses (₹)" value={expenses} onChange={setExp} placeholder="e.g. 35000" />
              </div>
              {salaryNum > 0 && (
                <div className={savings >= 0 ? `${styles.savings} ${styles.good}` : `${styles.savings} ${styles.bad}`} aria-live="polite">
                  {savings >= 0
                    ? <>You can save about <Counter value={savings} format={inr} duration={600} className={styles.savingsNum} /> a month.</>
                    : "Expenses are higher than income. FinMate can help with that."}
                </div>
              )}
            </>
          )}

          {step === 1 && (
            <fieldset className={styles.choices}>
              <legend className="sr-only">Risk appetite</legend>
              {RISK_CHOICES.map(({ key, ...c }) => <ChoiceCard key={key} name="risk" value={key} checked={risk === key} onChange={setRisk} {...c} />)}
            </fieldset>
          )}

          {step === 2 && (
            <>
              <p className={styles.lead}>Stock reports are written for this holding period.</p>
              <fieldset className={`${styles.choices} ${styles.grid2}`}>
                <legend className="sr-only">Holding period</legend>
                {STYLE_CHOICES.map(({ key, ...c }) => <ChoiceCard key={key} name="style" value={key} checked={style === key} onChange={setStyle} {...c} />)}
              </fieldset>
            </>
          )}

          {step === 3 && (
            <>
              <p className={styles.lead}>A house, a car, an emergency fund, retirement… FinMate will tell you how much to save each month.</p>
              <div className={styles.stack}>
                <div className="fm-field">
                  <label className="fm-label" htmlFor={`${id}-goal`}>Goal</label>
                  <input id={`${id}-goal`} className="fm-input" value={goalName} onChange={e => setGName(e.target.value)} placeholder="e.g. Emergency fund" maxLength={80} />
                </div>
                <div className={styles.two}>
                  <NumberField id={`${id}-amt`} label="Amount needed (₹)" value={goalAmt} onChange={setGAmt} placeholder="e.g. 300000" />
                  <NumberField id={`${id}-yr`} label="By year" value={goalYear} onChange={setGYear} placeholder="e.g. 2030" />
                </div>
              </div>
            </>
          )}
        </div>

        <div aria-live="polite">{error && <div className="fm-alert" role="alert" style={{ marginTop: 14 }}>{error}</div>}</div>

        <div className={styles.actions}>
          {step > 0 && <button type="button" className="btn-ghost" onClick={() => { setError(""); setStep(step - 1) }} disabled={saving}>← Back</button>}
          <button type="submit" className={`fm-btn ${styles.primary}`} disabled={saving} aria-busy={saving || undefined}>
            {saving ? "Saving…" : !last ? "Next →" : goalName.trim() ? "Save goal and finish ✓" : "Finish ✓"}
          </button>
        </div>
        <button type="button" className={styles.skip} onClick={onSkip} disabled={saving}>
          Skip for now. You can set this up later in Profile.
        </button>
      </form>
    </dialog>
  )
}
