// The account (server) is the one source for watchlist, risk profile and trading
// style. Older versions kept them in this browser as "<key>:<userId>" (or plain
// "<key>"); readLegacyPrefs reads those so they can be moved to the account once.
const prefKey = (base, uid) => `${base}:${uid}`
const parsePref = (raw) => { try { return JSON.parse(raw) } catch { return raw } } // old values were plain strings
const LEGACY_PREFS = { watchlist: "fm-watchlist", risk_profile: "fm-risk", trading_style: "fm-trading-style" }
export const readLegacyPrefs = (uid) => {
  const found = {}
  try {
    for (const [field, base] of Object.entries(LEGACY_PREFS)) {
      const raw = localStorage.getItem(prefKey(base, uid)) ?? localStorage.getItem(base)
      if (raw !== null) found[field] = parsePref(raw)
    }
  } catch { /* best effort: ignore */ }
  return found
}
// Called only once the account has them, so a failed upload loses nothing.
export const clearLegacyPrefs = (uid) => {
  try { for (const base of Object.values(LEGACY_PREFS)) { localStorage.removeItem(prefKey(base, uid)); localStorage.removeItem(base) } } catch { /* best effort: ignore */ }
}
// What to copy to the account: only where the account still has its default.
export const legacyPatch = (local, profile) => {
  const patch = {}
  if (["conservative", "aggressive"].includes(local.risk_profile) && profile.risk_profile === "moderate") patch.risk_profile = local.risk_profile
  if (["intraday", "positional", "longterm"].includes(local.trading_style) && profile.trading_style === "swing") patch.trading_style = local.trading_style
  return patch
}

// "Skip for now" on the setup wizard is remembered per user in this browser.
const onboardingKey = (uid) => `fm-onboarding-skipped:${uid}`
export const isOnboardingSkipped = (uid) => { try { return localStorage.getItem(onboardingKey(uid)) === "1" } catch { return false } }
export const skipOnboarding = (uid) => { try { localStorage.setItem(onboardingKey(uid), "1") } catch { /* best effort: ignore */ } }
