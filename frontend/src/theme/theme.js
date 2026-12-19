import { useCallback, useEffect, useState } from "react"

// Light or dark, remembered per user on this device ("fm-theme:<userId>"),
// with "fm-theme" as the last choice made here (used before sign-in).
// index.html applies the saved theme before the first paint, so there is no flash.
const DEVICE_KEY = "fm-theme"
const userKey = (uid) => `${DEVICE_KEY}:${uid}`
const valid = (v) => (v === "light" || v === "dark" ? v : null)

function read(key) {
  try { return valid(localStorage.getItem(key)) } catch { return null }
}
function write(key, value) {
  try { localStorage.setItem(key, value) } catch { /* private mode: keep it for this visit only */ }
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme
}

export function useTheme(uid) {
  const [theme, setThemeState] = useState(() => (uid !== undefined && read(userKey(uid))) || read(DEVICE_KEY) || "dark")

  // On sign-in, switch to the theme this user chose last (if they ever did).
  const [seenUid, setSeenUid] = useState(uid)
  if (uid !== seenUid) {
    setSeenUid(uid)
    const mine = uid !== undefined ? read(userKey(uid)) : null
    if (mine && mine !== theme) setThemeState(mine)
  }

  useEffect(() => { applyTheme(theme) }, [theme])

  const setTheme = useCallback((next) => {
    setThemeState(next)
    write(DEVICE_KEY, next)
    if (uid !== undefined) write(userKey(uid), next)
  }, [uid])

  const toggleTheme = useCallback(() => setTheme(theme === "dark" ? "light" : "dark"), [theme, setTheme])

  return { theme, setTheme, toggleTheme }
}
