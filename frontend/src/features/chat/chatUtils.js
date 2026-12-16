// Chat errors are always shown in plain English, whatever language the chat is in.
export function chatErrorText(err) {
  if (!err.response) return "Couldn't reach the FinMate server. Check your internet connection and try again."
  const { status, data } = err.response
  if (status === 422) return "That message couldn't be sent. Please keep it under 2,000 characters."
  if (status === 429) return "Too many messages at once. Please wait a moment and try again."
  if (typeof data?.detail === "string") return data.detail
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
