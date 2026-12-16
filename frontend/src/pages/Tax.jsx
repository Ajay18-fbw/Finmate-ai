import { Btn, Card, DataRow, FInput, SLabel } from "../components/ui/primitives"
import { TAX_YEAR_LABEL } from "../lib/format"

// ─── TAX PAGE ─────────────────────────────────────────────────────
export function TaxPage({ taxForm, setTaxForm, taxResult, taxLoading, calculateTax, T }) {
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
