import { useEffect } from "react"
import { Link, useNavigate } from "react-router"
import { Check, ChevronLeft, ChevronRight, Clock, GraduationCap, MessageSquare } from "lucide-react"
import { Ring } from "../components/charts/Ring"
import { EmptyState } from "../components/ui/EmptyState"
import { FormattedText } from "../features/chat/FormattedText"
import { Quiz } from "../features/learn/Quiz"
import { askState, useLesson, useProgress, useTracks } from "../features/learn/useLearn"
import styles from "./Learn.module.css"

const cx = (...c) => c.filter(Boolean).join(" ")
const TRACK_COLORS = ["var(--a1)", "var(--up)", "var(--a3)", "var(--a2)", "var(--warn)"]
const EDU_NOTE = "For education only, not SEBI-registered investment advice."
// The router keeps the scroll position between pages; a lesson should open at its top
// (its Previous / Next links sit at the bottom of the last one).
const useTopOnOpen = () => useEffect(() => { window.scrollTo(0, 0) }, [])

// ─── /learn ───────────────────────────────────────────────────────
export function LearnPage({ loggedIn, onSignIn }) {
  useTopOnOpen()
  const tracks = useTracks()
  const progress = useProgress(loggedIn)
  const all = tracks.tracks.flatMap(t => t.lessons)
  const doneCount = all.filter(l => progress.items[l.id]).length

  return (
    <div className="page">
      <div className="label">Learn</div>
      <h1 className="h2">Learn money, one short lesson at a time</h1>
      <p className="lead">Five tracks, from budgeting to tax. Every lesson has a short reading, an example in ₹ and a quick quiz, and FinMate can explain any of it in Hindi or Hinglish.</p>

      {tracks.status === "ready" && (
        loggedIn ? (
          <ContinueCard progress={progress} done={doneCount} total={all.length} />
        ) : (
          <div className={cx("fm-card", styles.banner)}>
            <GraduationCap size={22} className={styles.bannerIcon} aria-hidden="true" />
            <p><b>Read and take quizzes freely.</b> Sign in to save your progress and pick up where you left off.</p>
            <button type="button" className="fm-btn" onClick={onSignIn}>Sign in</button>
          </div>
        )
      )}

      {tracks.status === "loading" && (
        <div className={styles.tracks} role="status" aria-label="Loading lessons">
          {[0, 1, 2, 3].map(i => <div key={i} className="sk" style={{ height: 260, borderRadius: 20 }} />)}
        </div>
      )}
      {tracks.status === "error" && (
        <div className="fm-card">
          <EmptyState icon="📡" title="Couldn't load the lessons"
            action={<button type="button" className="fm-btn" onClick={tracks.retry}>Try again</button>}>
            Check your connection and try again.
          </EmptyState>
        </div>
      )}
      {tracks.status === "ready" && (
        <div className={styles.tracks}>
          {tracks.tracks.map((t, i) => (
            <TrackCard key={t.id} track={t} color={TRACK_COLORS[i % TRACK_COLORS.length]} progress={progress} loggedIn={loggedIn} />
          ))}
        </div>
      )}
      <p className={styles.note}>{EDU_NOTE} Tax figures are for tax year 2026-27.</p>
    </div>
  )
}

function ContinueCard({ progress, done, total }) {
  if (progress.status === "loading") return <div className={cx("sk", styles.bannerSk)} />
  if (progress.status === "error") {
    return <div className={cx("fm-card", styles.banner)}><p>Couldn't load your progress. The lessons below still work, and new quiz scores will be saved.</p></div>
  }
  const pct = total ? Math.round((100 * done) / total) : 0
  return (
    <div className={cx("fm-card", styles.banner)}>
      <Ring pct={pct} size={58} label={`${done} of ${total} lessons done`}><span className={cx(styles.ringText, "num")}>{pct}%</span></Ring>
      {progress.next ? (
        <>
          <p>
            {done ? <><b>{done} of {total} lessons done.</b> Continue where you left off:</> : <><b>Start here.</b> Your first lesson:</>}
            <span className={styles.nextName}>{progress.next.title} <span className={styles.muted}>· {progress.next.track.title}</span></span>
          </p>
          <Link to={`/learn/${progress.next.id}`} className={cx("fm-btn", styles.linkBtn)}>{done ? "Continue" : "Start"} →</Link>
        </>
      ) : (
        <p><b>All {total} lessons done. 🎉</b> Retake any quiz to beat your best score, or ask FinMate to go deeper.</p>
      )}
    </div>
  )
}

function TrackCard({ track, color, progress, loggedIn }) {
  const n = track.lessons.length
  const done = track.lessons.filter(l => progress.items[l.id]).length
  return (
    <section className={cx("fm-card", styles.track)} aria-labelledby={`track-${track.id}`}>
      <div className={styles.trackHead}>
        {loggedIn
          ? <Ring pct={(100 * done) / n} size={56} color={color} label={`${track.title}: ${done} of ${n} lessons done`}><span className={cx(styles.ringText, "num")}>{done}/{n}</span></Ring>
          : <span className={styles.trackIcon} style={{ "--c": color }} aria-hidden="true">{n}</span>}
        <div className={styles.trackText}>
          <h2 id={`track-${track.id}`} className={styles.trackTitle}>{track.title}</h2>
          <p className={styles.trackSummary}>{track.summary}</p>
        </div>
      </div>
      <ol className={styles.lessons}>
        {track.lessons.map((l, j) => {
          const p = progress.items[l.id]
          return (
            <li key={l.id}>
              <Link to={`/learn/${l.id}`} className={styles.lesson}>
                <span className={cx(styles.dot, p && styles.dotDone)} aria-hidden="true">{p ? <Check size={13} strokeWidth={3} /> : j + 1}</span>
                <span className={styles.lessonText}>
                  <span className={styles.lessonTitle}>{l.title}</span>
                  <span className={styles.lessonMeta}>{l.minutes} min{p ? ` · Done, best score ${p.quiz_score}%` : ""}</span>
                </span>
                <ChevronRight size={16} className={styles.chev} aria-hidden="true" />
              </Link>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

// ─── /learn/:lessonId ─────────────────────────────────────────────
export function LessonPage({ lessonId, loggedIn, onSignIn }) {
  useTopOnOpen()                                     // keyed by lesson id, so this runs for each lesson
  const { status, lesson, retry } = useLesson(lessonId)
  const progress = useProgress(loggedIn)
  const tracks = useTracks()
  const navigate = useNavigate()

  if (status === "loading") {
    return (
      <div className="page" role="status" aria-label="Loading lesson">
        {[40, 120, 260, 180].map((h, i) => <div key={i} className="sk" style={{ height: h, marginBottom: 14, maxWidth: 760 }} />)}
      </div>
    )
  }
  if (status !== "ready") {
    const missing = status === "missing"
    return (
      <div className="page">
        <div className="fm-card">
          <EmptyState icon={missing ? "🔍" : "📡"} title={missing ? "Lesson not found" : "Couldn't load this lesson"}
            action={missing
              ? <Link to="/learn" className={cx("fm-btn", styles.linkBtn)}>See all lessons</Link>
              : <button type="button" className="fm-btn" onClick={retry}>Try again</button>}>
            {missing ? "It may have been renamed or removed." : "Check your connection and try again."}
          </EmptyState>
        </div>
      </div>
    )
  }

  const done = progress.items[lesson.id]
  const trackIndex = tracks.tracks.findIndex(t => t.id === lesson.track.id)
  const track = tracks.tracks[trackIndex]
  const color = TRACK_COLORS[Math.max(0, trackIndex) % TRACK_COLORS.length]
  const trackDone = track ? track.lessons.filter(l => progress.items[l.id]).length : 0
  const ask = () => (loggedIn ? navigate("/chat", { state: askState(lesson) }) : onSignIn())

  return (
    <div className="page">
      <nav aria-label="Breadcrumb" className={styles.crumbs}>
        <Link to="/learn" className={styles.crumbLink}><ChevronLeft size={15} aria-hidden="true" /> All lessons</Link>
      </nav>
      <div className={styles.layout}>
        <article className={styles.article}>
          <header className={styles.head}>
            <div className="label">{lesson.track.title} · Lesson {lesson.position} of {lesson.count}</div>
            <h1 className={cx("h2", styles.title)}>{lesson.title}</h1>
            <p className={styles.summary}>{lesson.summary}</p>
            <div className={styles.meta}>
              <span><Clock size={14} aria-hidden="true" /> {lesson.minutes} min read</span>
              {done && <span className={styles.doneTag}><Check size={14} strokeWidth={3} aria-hidden="true" /> Done · best score {done.quiz_score}%</span>}
            </div>
            <button type="button" className={cx("btn-ghost", styles.askBtn)} onClick={ask}>
              <MessageSquare size={16} aria-hidden="true" /> {loggedIn ? "Ask FinMate about this" : "Sign in to ask FinMate about this"}
            </button>
          </header>

          <section className={cx("fm-card md", styles.reading)} aria-label="Lesson">
            <FormattedText text={lesson.reading} />
          </section>

          <section className={cx("fm-card md", styles.reading, styles.example)} aria-labelledby="example-title">
            <h2 id="example-title" className={styles.sectionTitle}><span aria-hidden="true">₹</span> Example</h2>
            <FormattedText text={lesson.example} />
          </section>

          <section className={cx("fm-card", styles.quizCard)} aria-labelledby="quiz-title">
            <h2 id="quiz-title" className={styles.sectionTitle}>Quick quiz</h2>
            <p className={styles.quizIntro}>
              {lesson.quiz.length} questions. {loggedIn ? "Finishing the quiz marks this lesson done; your best score is kept." : "Your score shows here; sign in to save it."}
            </p>
            <Quiz lesson={lesson} loggedIn={loggedIn} best={done?.quiz_score} onSaved={progress.record} onSignIn={onSignIn} />
          </section>

          <nav className={styles.pager} aria-label="Other lessons">
            {lesson.prev
              ? <Link to={`/learn/${lesson.prev.id}`} className={styles.pageLink}><span className={styles.muted}>← Previous</span><b>{lesson.prev.title}</b></Link>
              : <span />}
            {lesson.next && <Link to={`/learn/${lesson.next.id}`} className={cx(styles.pageLink, styles.pageNext)}><span className={styles.muted}>Next →</span><b>{lesson.next.title}</b></Link>}
          </nav>
        </article>

        <aside className={styles.side} aria-label={`${lesson.track.title} track`}>
          {track && (
            <div className="fm-card">
              <div className={styles.sideHead}>
                {loggedIn && (
                  <Ring pct={(100 * trackDone) / track.lessons.length} size={44} color={color} label={`${trackDone} of ${track.lessons.length} lessons done`}>
                    <span className={cx(styles.ringSmall, "num")}>{trackDone}/{track.lessons.length}</span>
                  </Ring>
                )}
                <h2 className={styles.sideTitle}>{track.title}</h2>
              </div>
              <ol className={styles.sideList}>
                {track.lessons.map((l, j) => {
                  const p = progress.items[l.id], here = l.id === lesson.id
                  return (
                    <li key={l.id}>
                      <Link to={`/learn/${l.id}`} className={cx(styles.sideItem, here && styles.here)} aria-current={here ? "page" : undefined}>
                        <span className={cx(styles.dot, p && styles.dotDone)} aria-hidden="true">{p ? <Check size={12} strokeWidth={3} /> : j + 1}</span>
                        <span>{l.title}{p && <span className="sr-only"> (done)</span>}</span>
                      </Link>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
          {!loggedIn && (
            <div className={cx("fm-card", styles.sideCta)}>
              <p><b>Keep your progress.</b> Sign in to save quiz scores and continue from Home.</p>
              <button type="button" className="fm-btn" onClick={onSignIn}>Sign in</button>
            </div>
          )}
          <p className={styles.note}>{EDU_NOTE}</p>
        </aside>
      </div>
    </div>
  )
}
