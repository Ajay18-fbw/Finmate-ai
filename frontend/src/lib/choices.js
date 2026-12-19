// The choices the wizard and Profile both offer.
export const RISK_CHOICES = [
  { key: "conservative", icon: "🛡️", label: "Conservative", desc: "Capital protection first. FD, PPF, debt funds.", c: "var(--up)" },
  { key: "moderate",     icon: "⚖️", label: "Moderate",     desc: "Balanced mix of equity and debt.", c: "var(--a1)" },
  { key: "aggressive",   icon: "🚀", label: "Aggressive",   desc: "Maximum growth. Stocks, small-cap. High risk.", c: "var(--a2)" },
]
export const STYLE_CHOICES = [
  { key: "intraday",   icon: "⚡", label: "Intraday",   desc: "Same day", c: "var(--warn)" },
  { key: "swing",      icon: "🔄", label: "Swing",      desc: "2–10 days", c: "var(--a1)" },
  { key: "positional", icon: "📅", label: "Positional", desc: "Weeks to months", c: "var(--a2)" },
  { key: "longterm",   icon: "🌱", label: "Long-term",  desc: "1+ year", c: "var(--up)" },
]
