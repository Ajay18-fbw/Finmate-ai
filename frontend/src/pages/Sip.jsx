import { DonutChart } from "../components/charts/DonutChart"
import { Btn, Card, SLabel } from "../components/ui/primitives"

export function SipPage({ sipMode, setSipMode, sipForm, setSipForm, sipResult, sipLoading, calculateSip, T }) {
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
