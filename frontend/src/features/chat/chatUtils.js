import { newListingDay } from "../../lib/format"

// Chat errors are always shown in plain English, whatever language the chat is in.
export function chatErrorText(err) {
  if (!err.response) return "Couldn't reach the FinMate server. Check your internet connection and try again."
  const { status, data } = err.response
  if (status === 422) return "That message couldn't be sent. Please keep it under 2,000 characters."
  if (typeof data?.detail === "string") return data.detail      // includes how long to wait after a 429
  if (status === 429) return "Too many messages at once. Please wait a moment and try again."
  return "Something went wrong. Please try again."
}

export const WELCOME_MESSAGE = {
  role: "bot",
  text: "Hello! 💰 I'm FinMate AI — your personal CA, broker and financial advisor.\n\nAsk me about:\n• Analysing a stock\n• Tax planning\n• SIPs and investing\n\nI give advice with specific numbers, not just theory. Write in English or Hindi, and I'll reply in the same language."
}
// Saved conversation ({role: user|assistant, content}) -> chat bubbles
export const historyToMessages = (conversation) => [
  WELCOME_MESSAGE,
  ...(conversation || []).map(m => ({ role: m.role === "assistant" ? "bot" : "user", text: m.content })),
]

// The last analysed stock, sent with each message as extra context for the AI.
export function buildStockContext(stock, report) {
  if (!stock) return ""
  const listed = newListingDay(stock)
  const known = (v, unit = "") => (v === null || v === undefined ? "not available" : `${v}${unit}`)
  return `
LAST ANALYZED STOCK (use this data to answer stock-related questions):
Symbol: ${stock.symbol}
Company: ${stock.name}
Current Price: ${stock.currency} ${stock.current_price}
Sector: ${stock.sector}
Change 1D: ${known(stock.price_change_1d, "%")}  | 1M: ${known(stock.price_change_1m, "%")}  | ${listed ? `Since listing on ${listed}` : "1Y"}: ${known(stock.price_change_1y, "%")}
RSI: ${stock.rsi} (${stock.rsi_signal})
MACD: ${known(stock.macd_signal)}
MA50: ${known(stock.ma50)} | MA200: ${known(stock.ma200)}
Support: ${known(stock.support)} | Resistance: ${known(stock.resistance)}
Trend: ${known(stock.trend)}
P/E: ${known(stock.pe_ratio)} | EPS: ${known(stock.eps)}
Market Cap: ${known(stock.market_cap)}
AI Report Summary: ${report ? report.substring(0, 500) + "..." : "N/A"}
`
}

// Conversations (newest first) -> [{label, items}] for Today / Yesterday / Earlier, by last activity.
export function groupByDay(conversations, todayStart) {
  const d = new Date(todayStart); d.setDate(d.getDate() - 1)
  const yesterdayStart = d.getTime()
  const groups = [{ label: "Today", items: [] }, { label: "Yesterday", items: [] }, { label: "Earlier", items: [] }]
  for (const c of conversations) {
    const t = Date.parse(c.updated_at)
    groups[t >= todayStart ? 0 : t >= yesterdayStart ? 1 : 2].items.push(c)
  }
  return groups.filter(g => g.items.length)
}
