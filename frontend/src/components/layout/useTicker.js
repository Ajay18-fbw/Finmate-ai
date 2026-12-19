import { useEffect, useRef, useState } from "react"
import axios from "axios"
import { API } from "../../lib/api"
import { indianMarketStatus } from "../../lib/market"

// Prices for the ticker strip and the NSE open/closed pill, refreshed every minute.
// `flash` marks rows whose price moved since the last refresh ("up" / "down"), briefly.
export function useTicker(refreshMs = 60000) {
  const [stocks, setStocks] = useState([])
  const [market, setMarket] = useState(() => indianMarketStatus())
  const [updatedAt, setUpdatedAt] = useState(null)
  const [flash, setFlash] = useState({})
  const last = useRef({})

  useEffect(() => {
    let alive = true
    let clearFlash
    const load = async () => {
      try {
        const r = await axios.get(`${API}/ticker`)
        if (!alive) return
        const rows = r.data.data || []
        const moved = {}
        for (const s of rows) {
          const before = last.current[s.name]
          if (before && s.price && s.price !== before) moved[s.name] = s.price > before ? "up" : "down"
          if (s.price) last.current[s.name] = s.price
        }
        setStocks(rows)
        setMarket(indianMarketStatus())
        setUpdatedAt(Date.now())
        if (Object.keys(moved).length) {
          setFlash(moved)
          clearTimeout(clearFlash)
          clearFlash = setTimeout(() => alive && setFlash({}), 1200)
        }
      } catch { /* the strip keeps the last prices */ }
    }
    load()
    const iv = setInterval(load, refreshMs)
    return () => { alive = false; clearInterval(iv); clearTimeout(clearFlash) }
  }, [refreshMs])

  return { stocks, market, flash, updatedAt }
}
