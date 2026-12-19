import { useId } from "react"
import { Counter } from "../components/ui/Counter"
import { EmptyState } from "../components/ui/EmptyState"
import { inr } from "../lib/format"
import styles from "./Sip.module.css"

// ─── SIP PAGE ─────────────────────────────────────────────────────
const CALC_FIELDS = [
  { key: "monthly_investment", label: "Monthly SIP",      min: 500,   max: 100000,   step: 500,   show: v => inr(v), edge: v => inr(v) },
  { key: "annual_return",      label: "Expected return",  min: 1,     max: 30,       step: 0.5,   show: v => `${v}% a year`, edge: v => `${v}%` },
  { key: "years",              label: "Time period",      min: 1,     max: 40,       step: 1,     show: v => `${v} years`, edge: v => `${v} yrs` },
]
const GOAL_FIELDS = [
  { key: "target_amount",      label: "Target amount",    min: 10000, max: 10000000, step: 10000, show: v => inr(v), edge: v => inr(v) },
  { key: "goal_return",        label: "Expected return",  min: 1,     max: 30,       step: 0.5,   show: v => `${v}% a year`, edge: v => `${v}%` },
  { key: "goal_years",         label: "Time period",      min: 1,     max: 40,       step: 1,     show: v => `${v} years`, edge: v => `${v} yrs` },
]

// Invested vs returns donut.
function Donut({ invested, returns }) {
  const total = (invested || 0) + (returns || 0)
  if (!total) return null
  const C = 2 * Math.PI * 42, inv = C * (invested / total)
  const pct = Math.round((returns / total) * 100)
  return (
    <div className={styles.donut} role="img" aria-label={`${pct}% of the final value is returns, ${100 - pct}% is money you put in`}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--glass-b)" strokeWidth="12" />
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--up)" strokeWidth="12" strokeDasharray={`${C - inv} ${inv}`} strokeDashoffset={-inv} transform="rotate(-90 50 50)" className={styles.arc} />
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--a1)" strokeWidth="12" strokeDasharray={`${inv} ${C - inv}`} transform="rotate(-90 50 50)" className={styles.arc} />
      </svg>
      <div className={styles.donutText} aria-hidden="true"><b className="num">{pct}%</b><small>returns</small></div>
    </div>
  )
}

export function SipPage({ sipMode, setSipMode, sipForm, setSipForm, sipResult, sipLoading, calculateSip }) {
  const id = useId()
  const fields = sipMode === "calculate" ? CALC_FIELDS : GOAL_FIELDS
  const r = sipResult?.mode === sipMode ? sipResult : null
  const res = r?.result

  return (
    <div className="page fade-in">
      <div className="label">Tools</div>
      <h1 className="h2">SIP planner</h1>
      <p className="lead">See what a monthly SIP grows to, or how much you need to invest each month to reach a goal.</p>

      <div className={`seg ${styles.mode}`} role="group" aria-label="What to calculate">
        <button type="button" aria-pressed={sipMode === "calculate"} onClick={() => setSipMode("calculate")}>📊 Calculate returns</button>
        <button type="button" aria-pressed={sipMode === "goal"} onClick={() => setSipMode("goal")}>🎯 Plan for a goal</button>
      </div>

      <div className={styles.layout}>
        <form className={`fm-card ${styles.form}`} onSubmit={e => { e.preventDefault(); calculateSip() }}>
          <h2 className={styles.title}>{sipMode === "calculate" ? "Your SIP" : "Your goal"}</h2>
          {fields.map(f => {
            const v = Number(sipForm[f.key] || f.min)
            const p = `${((v - f.min) / (f.max - f.min)) * 100}%`
            return (
              <div key={f.key} className={styles.field}>
                <div className={styles.fieldTop}>
                  <label htmlFor={`${id}-${f.key}`}>{f.label}</label>
                  <span className={`num ${styles.value}`}>{f.show(v)}</span>
                </div>
                <input id={`${id}-${f.key}`} type="range" className="fm-range" min={f.min} max={f.max} step={f.step} value={v} style={{ "--p": p }}
                  aria-valuetext={f.show(v)} onChange={e => setSipForm(s => ({ ...s, [f.key]: e.target.value }))} />
                <div className={styles.edges} aria-hidden="true"><span>{f.edge(f.min)}</span><span>{f.edge(f.max)}</span></div>
              </div>
            )
          })}
          <button type="submit" className={`fm-btn ${styles.go}`} disabled={sipLoading}>
            {sipLoading ? "Calculating…" : sipMode === "calculate" ? "Calculate returns" : "Calculate monthly SIP"}
          </button>
        </form>

        <div className={styles.results} aria-live="polite">
          {!r && !sipLoading && (
            <EmptyState icon={sipMode === "calculate" ? "📈" : "🎯"} title={sipMode === "calculate" ? "See your money grow" : "Find your monthly SIP"}>
              Move the sliders, then press {sipMode === "calculate" ? "Calculate returns" : "Calculate monthly SIP"}.
            </EmptyState>
          )}
          {sipLoading && <div className={styles.skel} aria-hidden="true"><div className="sk" style={{ height: 220 }} /><div className="sk" style={{ height: 160 }} /></div>}

          {r?.mode === "calculate" && res && !sipLoading && (
            <div className={`fade-up ${styles.stack}`}>
              <section className={`fm-card glow-up ${styles.hero}`}>
                <Donut invested={res.total_invested} returns={res.total_returns} />
                <div className={styles.heroText}>
                  <span className={styles.kicker}>In {res.years} years you could have</span>
                  <Counter value={res.future_value} format={inr} className={styles.big} />
                  <div className={styles.legend}>
                    <span><i style={{ background: "var(--a1)" }} /> Invested {inr(res.total_invested)}</span>
                    <span><i style={{ background: "var(--up)" }} /> Returns {inr(res.total_returns)}</span>
                  </div>
                </div>
              </section>
              <dl className={styles.tiles}>
                <div className="fm-card"><dt>Invested</dt><dd className="num">{inr(res.total_invested)}</dd></div>
                <div className="fm-card"><dt>Returns</dt><dd className="num up">▲ {inr(res.total_returns)}</dd></div>
                <div className="fm-card"><dt>Wealth gained</dt><dd className="num up">▲ {res.wealth_gained}%</dd></div>
                <div className="fm-card"><dt>Average value per instalment</dt><dd className="num">{inr(res.monthly_at_maturity)}</dd></div>
              </dl>
              {r.suggestions?.length > 0 && (
                <section className="fm-card" aria-labelledby={`${id}-sugg`}>
                  <h2 id={`${id}-sugg`} className={styles.title}>How other options compare</h2>
                  <ul className={styles.tips}>{r.suggestions.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </section>
              )}
            </div>
          )}

          {r?.mode === "goal" && !sipLoading && (
            <section className={`fm-card glow-up fade-up ${styles.goal}`}>
              <span className={styles.kicker}>Monthly SIP needed to reach your goal</span>
              <Counter value={r.monthly_required} format={inr} className={styles.big} />
              <p className={styles.goalNote}>a month for {sipForm.goal_years} years at {sipForm.goal_return}% a year, to reach {inr(sipForm.target_amount)}</p>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
