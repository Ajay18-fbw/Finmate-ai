import { CalendarDays, ChartCandlestick, GraduationCap, House, MessageSquare, Newspaper, PiggyBank, Receipt, Scale, ScanSearch, UserRound, Wallet } from "lucide-react"

// One list of pages for the desktop rail, the mobile tab bar / Tools sheet and the
// command palette. `keywords` help the palette find a page by other words.
export const NAV = [
  { to: "/",         label: "Home",     icon: House,            end: true, keywords: "dashboard overview start" },
  { to: "/chat",     label: "AI Chat",  icon: MessageSquare,    keywords: "ask question advisor assistant" },
  { to: "/stocks",   label: "Markets",  icon: ChartCandlestick, keywords: "stocks analyse analysis chart crypto" },
  { to: "/screener", label: "Screener", icon: ScanSearch,       keywords: "filter scan rsi oversold" },
  { to: "/news",     label: "News",     icon: Newspaper,        keywords: "headlines sentiment" },
  { to: "/calendar", label: "Calendar", icon: CalendarDays,     keywords: "events ipo results earnings dividend split bonus dates" },
  { to: "/paper",    label: "Paper trading", icon: Wallet,      keywords: "practice virtual demo simulator buy sell trade portfolio holdings crypto bitcoin forex gold us stocks" },
  { to: "/compare",  label: "Compare",  icon: Scale,            keywords: "versus vs two stocks" },
  { to: "/tax",      label: "Tax",      icon: Receipt,          keywords: "income tax regime 80c calculator" },
  { to: "/sip",      label: "SIP",      icon: PiggyBank,        keywords: "mutual fund invest calculator goal" },
  { to: "/learn",    label: "Learn",    icon: GraduationCap,    keywords: "lessons course basics quiz rsi macd tax beginner" },
]

export const PROFILE = { to: "/profile", label: "Profile", icon: UserRound, keywords: "account settings goals watchlist salary" }

// Mobile: these sit in the bottom bar; the rest go under "Tools".
export const MOBILE_TABS = ["/", "/chat", "/stocks"]
export const TOOLS = NAV.filter(n => !MOBILE_TABS.includes(n.to))

export function pageTitle(pathname) {
  const first = "/" + (pathname.split("/")[1] || "")
  const hit = [...NAV, PROFILE].find(n => n.to === first)
  return hit ? hit.label : "FinMate AI"
}
