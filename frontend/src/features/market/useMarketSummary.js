import { useCallback, useEffect, useState } from "react"
import axios from "axios"
import { API } from "../../lib/api"

const REFRESH_MS = 5 * 60 * 1000   // the server caches the summary for 5 minutes
const NOTE_MS = 4000, NOTE_TRIES = 10   // the numbers can come before their AI note: ask again for it

// GET /market/summary, then again every 5 minutes while the tab is visible, and soon
// after if the AI note was still being written.
// state: "loading" | "ok" | "error". A failed refresh keeps the last good data.
export function useMarketSummary() {
  const [res, setRes] = useState({ state: "loading", data: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    let timer, tries = 0
    const load = () => axios.get(`${API}/market/summary`, { signal: ctrl.signal, timeout: 45000 })
      .then(r => {
        setRes({ state: "ok", data: r.data })
        clearTimeout(timer)
        if (!r.data.summary_pending) tries = 0
        else if (tries++ < NOTE_TRIES) timer = setTimeout(load, NOTE_MS)
      })
      .catch(err => {
        if (axios.isCancel(err)) return
        setRes(prev => (prev.data ? prev : { state: "error", data: null }))
      })
    load()
    const id = setInterval(() => { if (document.visibilityState === "visible") load() }, REFRESH_MS)
    return () => { ctrl.abort(); clearInterval(id); clearTimeout(timer) }
  }, [attempt])

  const retry = useCallback(() => { setRes({ state: "loading", data: null }); setAttempt(n => n + 1) }, [])
  return [res, retry]
}
