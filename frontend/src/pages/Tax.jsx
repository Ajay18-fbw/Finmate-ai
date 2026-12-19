import { useId } from "react"
import { CheckCircle2, FileDown } from "lucide-react"
import { Counter } from "../components/ui/Counter"
import { EmptyState } from "../components/ui/EmptyState"
import { downloadBlob, exportName } from "../features/export/download"
import { useExport } from "../features/export/useExport"
import { TAX_YEAR_LABEL, inr } from "../lib/format"
import styles from "./Tax.module.css"

// ─── TAX PAGE ─────────────────────────────────────────────────────
const FIELDS = [
  { key: "annual_salary",   label: "Annual salary",          placeholder: "e.g. 800000", help: "Gross salary per year, before deductions" },
  { key: "investments_80c", label: "80C investments",        placeholder: "e.g. 150000", help: "PPF, ELSS, EPF, LIC. Up to ₹1,50,000 · old regime only" },
  { key: "insurance_80d",   label: "Health insurance (80D)", placeholder: "e.g. 25000",  help: "Medical premium. Up to ₹25,000 · old regime only" },
  { key: "hra",             label: "HRA exemption",          placeholder: "e.g. 120000", help: "Exempt HRA amount · old regime only" },
]

export function TaxPage({ taxForm, setTaxForm, taxResult: r, taxLoading, calculateTax }) {
  const id = useId()
  const [exporting, runExport] = useExport()
  const prefetchPdf = () => { import("../features/export/pdf") }
  const downloadPdf = () => runExport("pdf", async () => {
    const { taxPdf } = await import("../features/export/pdf")
    downloadBlob(await taxPdf(r), exportName(["tax", r.financial_year || ""], "pdf"))
  }, { ok: "PDF downloaded", fail: "Couldn't make the PDF. Please try again." })
  const max = Math.max(r?.old_regime_tax || 0, r?.new_regime_tax || 0, 1)
  const tie = r && r.old_regime_tax === r.new_regime_tax
  const regimes = r ? [
    { label: "Old regime", tax: r.old_regime_tax, monthly: r.monthly_old, best: !tie && r.better_regime === "Old Regime" },
    { label: "New regime", tax: r.new_regime_tax, monthly: r.monthly_new, best: !tie && r.better_regime === "New Regime" },
  ] : []

  return (
    <div className="page fade-in">
      <div className="label">Tools</div>
      <h1 className="h2">Tax optimiser</h1>
      <p className="lead">Old vs new regime under {TAX_YEAR_LABEL} rules (salaried, below 60). See which one leaves more money with you.</p>

      <div className={styles.layout}>
        <form className={`fm-card ${styles.form}`} onSubmit={e => { e.preventDefault(); calculateTax() }}>
          <h2 className={styles.title}>Your details</h2>
          {FIELDS.map(f => (
            <div className="fm-field" key={f.key}>
              <label className="fm-label" htmlFor={`${id}-${f.key}`}>{f.label} (₹)</label>
              <input id={`${id}-${f.key}`} className="fm-input num" type="number" min="0" inputMode="numeric" placeholder={f.placeholder}
                value={taxForm[f.key]} onChange={e => setTaxForm(p => ({ ...p, [f.key]: e.target.value }))} aria-describedby={`${id}-${f.key}-help`} />
              <small id={`${id}-${f.key}-help`} className={styles.help}>{f.help}</small>
            </div>
          ))}
          <button type="submit" className={`fm-btn ${styles.go}`} disabled={taxLoading}>{taxLoading ? "Calculating…" : "Compare regimes"}</button>
        </form>

        <div className={styles.results} aria-live="polite">
          {!r && !taxLoading && <EmptyState icon="🧾" title="Which regime saves you more?">Enter your salary and deductions, then compare.</EmptyState>}
          {taxLoading && <div className={styles.skel} aria-hidden="true"><div className="sk" style={{ height: 140 }} /><div className="sk" style={{ height: 190 }} /><div className="sk" style={{ height: 220 }} /></div>}

          {r && !taxLoading && (
            <div className={`fade-up ${styles.stack}`}>
              <section className={`fm-card glow-up ${styles.best}`}>
                <span className={styles.kicker}>Best option for you</span>
                <h2 className={styles.bestName}>{r.better_regime} <CheckCircle2 size={22} aria-hidden="true" /></h2>
                {r.you_save > 0
                  ? <p className={styles.save}>You save <Counter value={r.you_save} format={inr} className={styles.saveNum} /> a year</p>
                  : <p className={styles.save}>Both regimes cost the same. The new regime needs no investment proofs.</p>}
                <button type="button" className={`btn-ghost ${styles.pdf}`} onClick={downloadPdf} onPointerEnter={prefetchPdf} onFocus={prefetchPdf} disabled={!!exporting}>
                  <FileDown size={15} aria-hidden="true" /> {exporting === "pdf" ? "Making PDF…" : "Download PDF"}
                </button>
              </section>

              <section className="fm-card" aria-labelledby={`${id}-cmp`}>
                <h2 id={`${id}-cmp`} className={styles.title}>Old vs new regime</h2>
                {regimes.map(g => (
                  <div key={g.label} className={styles.barRow}>
                    <div className={styles.barTop}>
                      <span>{g.label} {g.best && <span className="pill up">✓ Lower tax</span>}</span>
                      <Counter value={g.tax} format={inr} className={styles.barNum} />
                    </div>
                    <div className={styles.bar} aria-hidden="true"><i style={{ width: `${Math.max(1.5, (g.tax / max) * 100)}%`, background: g.best || tie ? "var(--up)" : "var(--warn)" }} /></div>
                    <small className={styles.monthly}>{inr(g.monthly)} a month</small>
                  </div>
                ))}
              </section>

              <section className="fm-card" aria-labelledby={`${id}-bd`}>
                <h2 id={`${id}-bd`} className={styles.title}>Breakdown</h2>
                <dl className={styles.rows}>
                  <div><dt>Rules used</dt><dd>{r.financial_year_label}</dd></div>
                  <div><dt>Annual salary</dt><dd className="num">{inr(r.annual_salary)}</dd></div>
                  <div><dt>Old regime deductions (incl. ₹50,000 standard)</dt><dd className="num">{inr(r.deductions_used)}</dd></div>
                  <div><dt>Taxable income, old regime</dt><dd className="num">{inr(r.taxable_income_old)}</dd></div>
                  <div><dt>Taxable income, new regime (after ₹75,000 standard)</dt><dd className="num">{inr(r.taxable_income_new)}</dd></div>
                  <div><dt>Effective tax rate</dt><dd className="num">{r.effective_rate}%</dd></div>
                </dl>
              </section>

              {r.suggestions?.length > 0 && (
                <section className="fm-card" aria-labelledby={`${id}-tips`}>
                  <h2 id={`${id}-tips`} className={styles.title}>Ways to save more</h2>
                  <ul className={styles.tips}>{r.suggestions.map((s, i) => <li key={i}>{s}</li>)}</ul>
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
