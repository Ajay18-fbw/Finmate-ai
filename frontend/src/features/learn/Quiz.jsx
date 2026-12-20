import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import axios from "axios"
import { Check, RotateCcw, X } from "lucide-react"
import { API } from "../../lib/api"
import styles from "./Quiz.module.css"

const cx = (...c) => c.filter(Boolean).join(" ")

// A lesson's quiz. The server scores it (the answers never reach the browser before you
// check) and saves the result only when you're signed in.
export function Quiz({ lesson, loggedIn, best, onSaved, onSignIn }) {
  const questions = lesson.quiz
  const [answers, setAnswers] = useState(() => questions.map(() => null))
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const formRef = useRef(null)
  const summaryRef = useRef(null)

  useEffect(() => { if (result) summaryRef.current?.focus() }, [result])

  const focusQuestion = (i) => formRef.current?.querySelector(`input[name="q${i}"]`)?.focus()
  const pick = (i, j) => { setAnswers(a => a.map((v, k) => (k === i ? j : v))); setError("") }

  const submit = async (e) => {
    e.preventDefault()
    const left = answers.filter(a => a === null).length
    if (left) {
      setError(`Answer every question first: ${left} still to go.`)
      focusQuestion(answers.indexOf(null))
      return
    }
    setBusy(true); setError("")
    try {
      const r = await axios.post(`${API}/learn/lessons/${encodeURIComponent(lesson.id)}/quiz`, { answers })
      setResult(r.data)
      if (r.data.progress) onSaved?.(r.data.progress)
    } catch (err) {
      const detail = err.response?.data?.detail
      setError(typeof detail === "string" ? detail : "Couldn't check your answers. Check your connection and try again.")
    } finally { setBusy(false) }
  }

  const retake = () => {
    setResult(null); setError("")
    setAnswers(questions.map(() => null))
    requestAnimationFrame(() => focusQuestion(0))
  }

  const verdict = !result ? "" : result.score === result.total ? "Full marks!" : result.percent >= 50 ? "Good going." : "Worth another read."

  return (
    <form ref={formRef} className={styles.quiz} onSubmit={submit} noValidate>
      {questions.map((q, i) => {
        const r = result?.results[i]
        return (
          <fieldset key={i} className={styles.q} disabled={Boolean(result) || busy}>
            <legend className={styles.legend}><span className={styles.qNum}>{i + 1}</span>{q.question}</legend>
            <div className={styles.options}>
              {q.options.map((o, j) => {
                const chosen = answers[i] === j
                const right = r && j === r.answer
                const wrong = r && chosen && !r.correct
                return (
                  <label key={j} className={cx(styles.option, chosen && styles.chosen, right && styles.right, wrong && styles.wrong)}>
                    <input type="radio" name={`q${i}`} value={j} checked={chosen} onChange={() => pick(i, j)} />
                    <span className={styles.optionText}>{o}</span>
                    {right && <span className={styles.tag}><Check size={14} aria-hidden="true" /> {chosen ? "Your answer, correct" : "Correct answer"}</span>}
                    {wrong && <span className={styles.tag}><X size={14} aria-hidden="true" /> Your answer</span>}
                  </label>
                )
              })}
            </div>
            {r && <p className={cx(styles.explain, r.correct ? styles.explainRight : styles.explainWrong)}>{r.explanation}</p>}
          </fieldset>
        )
      })}

      <div aria-live="polite">{error && <p className="fm-alert" role="alert">{error}</p>}</div>

      {!result ? (
        <button type="submit" className={`fm-btn ${styles.check}`} disabled={busy}>{busy ? "Checking…" : "Check answers"}</button>
      ) : (
        <div ref={summaryRef} tabIndex={-1} className={styles.summary} role="status">
          <div className={styles.score}>
            <span className={cx(styles.scoreNum, "num")}>{result.score}/{result.total}</span>
            <span>
              <b>{verdict}</b> You got {result.score} of {result.total} right ({result.percent}%).
              {result.saved && <> Saved to your progress{best != null && best > result.percent ? `; your best is still ${best}%` : ""}.</>}
              {!loggedIn && <> Sign in to save your progress.</>}
            </span>
          </div>
          <div className={styles.actions}>
            <button type="button" className="btn-ghost" onClick={retake}><RotateCcw size={15} aria-hidden="true" /> Try again</button>
            {!loggedIn && <button type="button" className="btn-ghost" onClick={onSignIn}>Sign in</button>}
            {lesson.next && <Link to={`/learn/${lesson.next.id}`} className={`fm-btn ${styles.next}`}>Next: {lesson.next.title} →</Link>}
          </div>
        </div>
      )}
    </form>
  )
}
