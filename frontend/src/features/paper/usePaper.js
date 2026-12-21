import { useCallback, useEffect, useState } from "react"
import axios from "axios"
import { API } from "../../lib/api"

const REFRESH_MS = 60_000          // prices move while a market is open: refresh the account every minute

// The paper trading account, its orders and its performance chart.
// refresh() fetches all three again (after an order); the previous data stays on screen meanwhile.
export function usePaper() {
  const [account, setAccount] = useState({ status: "loading", data: null, error: "" })
  const [orders, setOrders] = useState({ status: "loading", data: [] })
  const [perf, setPerf] = useState({ status: "loading", data: null })
  const [version, setVersion] = useState(0)
  const refresh = useCallback(() => setVersion(v => v + 1), [])

  useEffect(() => {
    let cancelled = false
    axios.get(`${API}/paper/account`)
      .then(r => { if (!cancelled) setAccount({ status: "ready", data: r.data, error: "" }) })
      .catch(err => { if (!cancelled) setAccount(a => ({ status: a.data ? "ready" : "error", data: a.data, error: err })) })
    axios.get(`${API}/paper/orders`)
      .then(r => { if (!cancelled) setOrders({ status: "ready", data: r.data.orders }) })
      .catch(() => { if (!cancelled) setOrders(o => ({ status: o.data.length ? "ready" : "error", data: o.data })) })
    axios.get(`${API}/paper/performance`)
      .then(r => { if (!cancelled) setPerf({ status: "ready", data: r.data }) })
      .catch(() => { if (!cancelled) setPerf(p => ({ status: p.data ? "ready" : "error", data: p.data })) })
    return () => { cancelled = true }
  }, [version])

  // While NSE or the market of anything held is open (crypto never closes), keep prices fresh,
  // only when the tab is visible.
  const open = Boolean(account.data?.market?.open || account.data?.live)
  useEffect(() => {
    if (!open) return
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return
      axios.get(`${API}/paper/account`).then(r => setAccount({ status: "ready", data: r.data, error: "" })).catch(() => {})
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [open])

  const retry = useCallback(() => {
    setAccount({ status: "loading", data: null, error: "" })
    refresh()
  }, [refresh])

  return { account, orders, perf, refresh, retry, setAccountData: (data) => setAccount({ status: "ready", data, error: "" }) }
}
