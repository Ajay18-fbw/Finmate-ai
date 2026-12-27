import axios from "axios"

// Backend address: set VITE_API_URL (see frontend/.env.example); falls back to local dev.
export const API = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "")

// Plain-English error from an API failure. The server's own message is used when it sent one.
export function errorText(err, fallback = "Something went wrong. Please try again.") {
  if (!err?.response) return "Couldn't reach the FinMate server. Check your internet connection and try again."
  const detail = err.response.data?.detail
  return typeof detail === "string" ? detail : fallback
}

// ─── Auth helpers ─────────────────────────────────────────────────
export const getToken  = ()    => { try { return localStorage.getItem("fm-token") }  catch { return null } }
export const setToken  = (t)   => { try { localStorage.setItem("fm-token", t) }      catch { /* best effort: ignore */ } }
const clearAuth = ()    => { try { localStorage.removeItem("fm-token"); localStorage.removeItem("fm-user") } catch { /* best effort: ignore */ } }
export const getUser   = ()    => { try { return JSON.parse(localStorage.getItem("fm-user") || "null") } catch { return null } }
export const setUser   = (u)   => { try { localStorage.setItem("fm-user", JSON.stringify(u)) } catch { /* best effort: ignore */ } }
// /auth/login returns {id}, /auth/me returns {user_id}
export const userId    = (u)   => (u ? (u.id ?? u.user_id) : undefined)

// Sign out everywhere: drop the session and reload so no in-memory state
// (chat, last stock, watchlist) carries over to the next person.
export const logout = () => { clearAuth(); window.location.reload() }

// Axios auth interceptor — auto-attach token to every request
axios.interceptors.request.use(cfg => {
  const token = getToken()
  if (token) cfg.headers["Authorization"] = `Bearer ${token}`
  return cfg
})
// Log out only when a stored session is rejected. A 401 from the login or
// register form just means wrong credentials and must reach the form's error message.
const AUTH_FORM_PATHS = ["/auth/login", "/auth/register"]
axios.interceptors.response.use(
  r => r,
  err => {
    const h = err.config?.headers
    const sentToken = !!(h && (typeof h.get === "function" ? h.get("Authorization") : h.Authorization))
    const isAuthForm = AUTH_FORM_PATHS.some(p => (err.config?.url || "").includes(p))
    if (err.response?.status === 401 && sentToken && !isAuthForm) logout()
    return Promise.reject(err)
  }
)
