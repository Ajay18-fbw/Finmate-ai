import { useCallback, useRef, useState, useSyncExternalStore } from "react"
import axios from "axios"
import { API } from "../../lib/api"
import { WELCOME_MESSAGE, chatErrorText, historyToMessages } from "./chatUtils"

// Key of the chat on /chat that has no saved conversation yet. Saved chats use their id.
export const NEW = "new"

const without = (obj, key) => { const copy = { ...obj }; delete copy[key]; return copy }
const lastKey = (uid) => `fm-last-chat-${uid}`
const editItems = (update) => (l) => ({ ...l, items: update(l.items) })   // for setList
const forgetLast = (uid, id) => {
  try { if (sessionStorage.getItem(lastKey(uid)) === String(id)) sessionStorage.removeItem(lastKey(uid)) } catch { /* best effort */ }
}

// ─── All of the signed-in user's chats ────────────────────────────
// list:    the conversations, newest activity first ({status: loading | ready | error, items})
// threads: messages of each chat opened so far, by key ({status: ready | error | missing, messages})
// pending: key of the chat waiting for a reply (one at a time)
// lessons: the Learn lesson each saved chat was started from ({id, title}), for this visit
export function useChat(uid) {
  const [list, setList] = useState({ status: "loading", items: [] })
  const [threads, setThreads] = useState({})
  const [lessons, setLessons] = useState({})
  const [pending, setPending] = useState(null)
  const pendingRef = useRef(null)
  const requested = useRef(new Set())        // chats whose messages were asked for

  const loadList = useCallback(() => {
    axios.get(`${API}/conversations`)
      .then(r => setList({ status: "ready", items: r.data.conversations }))
      .catch(() => setList(l => ({ ...l, status: "error" })))
  }, [])
  const retryList = useCallback(() => { setList(l => ({ ...l, status: "loading" })); loadList() }, [loadList])

  // Fetch a chat's messages the first time it is opened.
  const ensureThread = useCallback((id) => {
    if (requested.current.has(id)) return
    requested.current.add(id)
    axios.get(`${API}/conversations/${id}/messages`)
      .then(r => {
        const { conversation, messages } = r.data
        setThreads(t => ({ ...t, [id]: { status: "ready", messages: historyToMessages(messages) } }))
        setList(editItems(items => items.map(c => c.id === id ? { ...c, title: conversation.title } : c)))
      })
      .catch(err => {
        requested.current.delete(id)
        const missing = err.response?.status === 404
        setThreads(t => ({ ...t, [id]: { status: missing ? "missing" : "error", messages: [WELCOME_MESSAGE] } }))
        if (missing) {
          setList(editItems(items => items.filter(c => c.id !== id)))
          forgetLast(uid, id)
        }
      })
  }, [uid])
  const retryThread = useCallback((id) => {
    setThreads(t => without(t, id))
    ensureThread(id)
  }, [ensureThread])

  // Send a message in chat `key` (an id, or NEW to start a conversation), with an optional
  // lesson ({id, title}) the AI should use as context.
  // Resolves to {id, created} once the reply is saved, or null if it failed (the error shows in the chat).
  const send = useCallback(async (key, text, extraContext, lesson) => {
    pendingRef.current = key; setPending(key)
    setThreads(t => ({ ...t, [key]: { status: "ready", messages: [...(t[key]?.messages || [WELCOME_MESSAGE]), { role: "user", text }] } }))
    try {
      const r = await axios.post(`${API}/chat`, {
        message: text, extra_context: extraContext || "",
        ...(key === NEW ? {} : { conversation_id: key }),
        ...(lesson ? { lesson_id: lesson.id } : {}),
      })
      const { reply, conversation_id: id, title, created, updated_at } = r.data
      requested.current.add(id)
      setThreads(t => {                       // a new chat's messages move from NEW to its id
        const before = t[key]?.messages || [WELCOME_MESSAGE]
        return { ...without(t, key), [id]: { status: "ready", messages: [...before, { role: "bot", text: reply, fresh: true }] } }
      })
      setList(editItems(items => {
        const old = items.find(c => c.id === id)
        return [{ ...(old || { created_at: updated_at }), id, title, updated_at }, ...items.filter(c => c.id !== id)]
      }))
      if (lesson) setLessons(l => ({ ...l, [id]: lesson }))
      return { id, created }
    } catch (err) {
      // A 404 means the chat was deleted, or the lesson was (it's checked first).
      const lessonGone = Boolean(lesson) && err.response?.status === 404 && /lesson/i.test(String(err.response?.data?.detail))
      if (lessonGone) setLessons(l => without(l, key))
      setThreads(t => t[key]
        ? { ...t, [key]: { ...t[key], messages: [...t[key].messages, { role: "bot", text: chatErrorText(err), error: true }] } }
        : t)
      if (err.response?.status === 404 && key !== NEW && !lessonGone) setList(editItems(items => items.filter(c => c.id !== key)))
      return null
    } finally {
      pendingRef.current = null; setPending(null)
    }
  }, [])

  // The new name shows at once; the old one comes back if the server refuses.
  const rename = useCallback(async (id, title, oldTitle) => {
    const retitle = (t) => setList(editItems(items => items.map(c => (c.id === id ? { ...c, title: t } : c))))
    retitle(title)
    try {
      const r = await axios.patch(`${API}/conversations/${id}`, { title })
      retitle(r.data.conversation.title)
    } catch (err) {
      retitle(oldTitle)
      throw err
    }
  }, [])

  const remove = useCallback(async (id) => {
    try { await axios.delete(`${API}/conversations/${id}`) }
    catch (err) { if (err.response?.status !== 404) throw err }   // already gone counts as deleted
    requested.current.delete(id)
    setThreads(t => without(t, id))
    setList(editItems(items => items.filter(c => c.id !== id)))
    forgetLast(uid, id)
  }, [uid])

  // "New chat": forget an unsent draft (one waiting for its reply stays).
  const resetDraft = useCallback(() => {
    if (pendingRef.current !== NEW) setThreads(t => (t[NEW] ? without(t, NEW) : t))
  }, [])

  // Once a reply has been revealed word by word, show it plainly from then on.
  const markRevealed = useCallback((key, i) => setThreads(t => {
    const th = t[key]
    if (!th?.messages[i]?.fresh) return t
    return { ...t, [key]: { ...th, messages: th.messages.map((m, j) => (j === i ? { ...m, fresh: false } : m)) } }
  }), [])

  // The chat last open in this tab, so going back to /chat returns to it.
  const remember = useCallback((id) => {
    try { sessionStorage.setItem(lastKey(uid), String(id)) } catch { /* best effort */ }
  }, [uid])
  const lastOpened = useCallback(() => {
    try { return Number(sessionStorage.getItem(lastKey(uid))) || null } catch { return null }
  }, [uid])

  const forgetLesson = useCallback((id) => setLessons(l => without(l, id)), [])

  return { list, threads, pending, lessons, loadList, retryList, ensureThread, retryThread, send, rename, remove,
           resetDraft, markRevealed, remember, lastOpened, forgetLesson }
}

// ─── Start of today (local time), updated at midnight ─────────────
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() }
function subscribeDay(onChange) {
  let timer
  const arm = () => { timer = setTimeout(() => { onChange(); arm() }, dayStart() + 86_400_000 - Date.now() + 1000) }
  arm()
  return () => clearTimeout(timer)
}
export const useToday = () => useSyncExternalStore(subscribeDay, dayStart)

// ─── Narrow screens: the chat list becomes a drawer ───────────────
const NARROW = "(max-width: 900px)"
function subscribeNarrow(onChange) {
  const m = window.matchMedia(NARROW)
  m.addEventListener("change", onChange)
  return () => m.removeEventListener("change", onChange)
}
export const useNarrow = () => useSyncExternalStore(subscribeNarrow, () => window.matchMedia(NARROW).matches)
