import { useState } from "react"
import { Link } from "react-router"
import axios from "axios"
import { GraduationCap, RefreshCw, Sparkles } from "lucide-react"
import { API } from "../../lib/api"
import { FormattedText } from "../chat/FormattedText"
import { EDU_NOTE, errorText } from "./paperUtils"
import styles from "./CoachCard.module.css"

// "AI coach": an educational review of the user's practice trades, with lessons to read.
export function CoachCard({ orderCount }) {
  const [state, setState] = useState({ status: "idle", review: null, error: "" })
  const busy = state.status === "loading"

  async function ask() {
    setState(s => ({ ...s, status: "loading", error: "" }))
    try {
      const r = await axios.post(`${API}/paper/coach`)
      setState({ status: "ready", review: r.data, error: "" })
    } catch (err) {
      setState(s => ({ ...s, status: "error", error: errorText(err, "The AI coach couldn't review your trades. Please try again.") }))
    }
  }

  return (
    <section className={`fm-card ${styles.card}`} aria-labelledby="coach-title">
      <div className={styles.head}>
        <span className={styles.icon} aria-hidden="true"><Sparkles size={18} /></span>
        <div>
          <h2 id="coach-title" className={styles.title}>AI coach</h2>
          <p className={styles.sub}>An educational review of your trades: what went well, common beginner mistakes and lessons to read.</p>
        </div>
      </div>

      <div aria-live="polite">
        {busy && <p className={styles.status}><RefreshCw size={14} className={styles.spin} aria-hidden="true" /> Reviewing your trades…</p>}
        {state.status === "error" && <div className="fm-alert" role="alert">{state.error}</div>}
        {state.review && !busy && (
          <div className={styles.review}>
            <div className="md"><FormattedText text={state.review.text} /></div>
            {state.review.lessons.length > 0 && (
              <div className={styles.lessons}>
                <h3 className={styles.lessonsTitle}>Lessons for you</h3>
                <ul>
                  {state.review.lessons.map(l => (
                    <li key={l.id}><Link to={`/learn/${l.id}`}><GraduationCap size={15} aria-hidden="true" /> {l.title}</Link></li>
                  ))}
                </ul>
              </div>
            )}
            <p className={styles.edu}>{state.review.note || EDU_NOTE}</p>
          </div>
        )}
      </div>

      {orderCount === 0 ? (
        <p className={styles.sub}>Place a few practice trades first, then ask for a review.</p>
      ) : (
        <button type="button" className="btn-ghost" onClick={ask} disabled={busy}>
          <Sparkles size={15} aria-hidden="true" /> {state.review ? "Review again" : "Review my trades"}
        </button>
      )}
    </section>
  )
}
