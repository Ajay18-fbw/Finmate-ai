import { useCallback, useEffect, useState } from "react"
import axios from "axios"
import { API } from "../../lib/api"

// Events from GET /calendar for a date range.
// - The last copy of each range shows at once; it is fetched again after 5 minutes.
// - `watchKey` (the watchlist's symbols) is part of the cache key, so adding a stock
//   to the watchlist shows its dates on the next visit.
// - On a cold server Yahoo may still be loading some stocks (sources.stocks.status
//   "loading"): the hook asks again every few seconds, a few times.
const cache = new Map()            // key -> {at, data}
const FRESH_MS = 5 * 60 * 1000
const POLL_MS = 4000, MAX_POLLS = 12

export function useCalendar(from, to, watchKey = "") {
  const key = `${from}|${to}|${watchKey}`
  const [state, setState] = useState({ key: null, status: "loading", data: null })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const hit = cache.get(key)
    if (attempt === 0 && hit && Date.now() - hit.at < FRESH_MS && hit.data.sources.stocks.status !== "loading") return
    let cancelled = false, timer = null, polls = 0
    const load = () => {
      axios.get(`${API}/calendar`, { params: { from, to } })
        .then(r => {
          if (cancelled) return
          cache.set(key, { at: Date.now(), data: r.data })
          setState({ key, status: "ready", data: r.data })
          if (r.data.sources?.stocks?.status === "loading" && polls++ < MAX_POLLS) timer = setTimeout(load, POLL_MS)
        })
        .catch(() => {
          if (!cancelled) setState(s => (s.key === key && s.data ? s : { key, status: "error", data: null }))
        })
    }
    load()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [key, from, to, attempt])

  const retry = useCallback(() => {
    setState({ key, status: "loading", data: null })
    setAttempt(a => a + 1)
  }, [key])

  // This range's own answer, else the last copy of it (shown while a fresh one loads).
  const hit = cache.get(key)
  if (state.key === key) return { ...state, retry }
  return hit ? { key, status: "ready", data: hit.data, retry } : { key, status: "loading", data: null, retry }
}

// The watchlist's symbols as one stable string, for useCalendar's watchKey.
export const watchKeyOf = (watchlist = []) => watchlist.map(w => w.symbol).sort().join(",")
