import { useCallback, useEffect, useState } from "react"
import axios from "axios"
import { API } from "../../lib/api"

// Lessons are public: anyone can read them and take the quizzes. Progress needs a login.

// The tracks rarely change, so later visits show the last copy at once and refresh it.
let tracksCache = null

export function useTracks() {
  const [state, setState] = useState(() => tracksCache ? { status: "ready", tracks: tracksCache } : { status: "loading", tracks: [] })
  const load = useCallback(() => {
    axios.get(`${API}/learn/tracks`)
      .then(r => { tracksCache = r.data.tracks; setState({ status: "ready", tracks: r.data.tracks }) })
      .catch(() => setState(s => (s.status === "ready" ? s : { ...s, status: "error" })))
  }, [])
  useEffect(() => { load() }, [load])
  const retry = useCallback(() => { setState(s => ({ ...s, status: "loading" })); load() }, [load])
  return { ...state, retry }
}

// One lesson (reading, example and quiz questions; the answers stay on the server).
// Pages key this by lesson id, so a new lesson starts from a clean state.
export function useLesson(id) {
  const [state, setState] = useState({ status: "loading", lesson: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let cancelled = false
    axios.get(`${API}/learn/lessons/${encodeURIComponent(id)}`)
      .then(r => { if (!cancelled) setState({ status: "ready", lesson: r.data.lesson }) })
      .catch(err => { if (!cancelled) setState({ status: err.response?.status === 404 ? "missing" : "error", lesson: null }) })
    return () => { cancelled = true }
  }, [id, attempt])
  const retry = useCallback(() => { setState({ status: "loading", lesson: null }); setAttempt(a => a + 1) }, [])
  return { ...state, retry }
}

// The signed-in user's progress: {status, items: {lesson_id: {completed_at, quiz_score}}, next}.
// status is "off" when logged out (nothing is fetched or saved).
export function useProgress(loggedIn) {
  const [state, setState] = useState({ status: loggedIn ? "loading" : "off", items: {}, next: null })
  useEffect(() => {
    if (!loggedIn) return
    let cancelled = false
    axios.get(`${API}/learn/progress`)
      .then(r => {
        if (cancelled) return
        setState({ status: "ready", items: Object.fromEntries(r.data.progress.map(p => [p.lesson_id, p])), next: r.data.next })
      })
      .catch(() => { if (!cancelled) setState(s => ({ ...s, status: "error" })) })
    return () => { cancelled = true }
  }, [loggedIn])
  // A quiz just saved: show it without fetching again.
  const record = useCallback((p) => setState(s => ({ ...s, items: { ...s.items, [p.lesson_id]: p } })), [])
  return { ...state, record }
}

export const askState = (lesson) => ({ newChat: true, lesson: { id: lesson.id, title: lesson.title } })
