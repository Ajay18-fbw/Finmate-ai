// ─── Theme tokens for inline styles ──────────────────────────────
// Every page receives this object as `T`. Each value points at a CSS variable
// from tokens.css, so switching <html data-theme> re-colours the whole app
// without re-rendering. To make a colour lighter, use color-mix in CSS
// (e.g. `color-mix(in srgb, ${T.accent} 20%, transparent)`), never a hex suffix.
export const T = {
  bg:        "var(--bg2)",        // raised, opaque surfaces (inputs, menus, rows)
  bgSub:     "var(--bg-sub)",     // recessed wells inside cards
  bgTer:     "var(--bg3)",        // hover / selected
  text:      "var(--text)",
  textSub:   "var(--sub)",
  textTer:   "var(--muted)",
  accent:    "var(--accent)",
  accentBg:  "var(--accent-bg)",
  accentHov: "var(--accent-hover)",
  green:     "var(--up)",
  greenBg:   "var(--up-bg)",
  greenBd:   "var(--up-bd)",
  red:       "var(--down)",
  redBg:     "var(--down-bg)",
  redBd:     "var(--down-bd)",
  amber:     "var(--warn)",
  amberBg:   "var(--warn-bg)",
  amberBd:   "var(--warn-bd)",
  border:    "var(--glass-b)",
  borderEm:  "var(--border-em)",
  shadow:    "var(--shadow)",
  mono:      "var(--mono)",
  chartGrid: "var(--chart-grid)",
  chartText: "var(--chart-text)",
  navBg:     "var(--nav-bg)",
  skeletonA: "var(--sk-a)",
  skeletonB: "var(--sk-b)",
}
