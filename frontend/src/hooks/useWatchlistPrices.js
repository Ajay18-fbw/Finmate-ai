import { useEffect, useState } from "react"
import axios from "axios"
import { API } from "../lib/api"

// Live prices for the watchlist, refreshed every minute. Returns { prices, loading }
// where prices maps symbol -> { price, change, currency }.
export function useWatchlistPrices(watchlist) {
  const [prices, setPrices] = useState({})
  const [loading, setLoading] = useState(false)
  const key = watchlist.map(w => w.symbol).join(",")

  useEffect(() => {
    if (!key) return
    let alive = true
    const load = async () => {
      setLoading(true)
      try {
        const r = await axios.post(`${API}/watchlist/prices`, { symbols: key.split(",") })
        if (!alive) return
        const map = {}
        for (const d of r.data.data || []) map[d.symbol] = d
        setPrices(map)
      } catch { /* keep the last prices */ } finally { if (alive) setLoading(false) }
    }
    load()
    const iv = setInterval(load, 60000)
    return () => { alive = false; clearInterval(iv) }
  }, [key])

  return { prices, loading }
}
