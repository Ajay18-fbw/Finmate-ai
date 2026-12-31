import { useEffect, useRef, useState } from "react"
import axios from "axios"
import { API } from "../lib/api"

// Matching symbols for the text in a search box: [list, settle].
// Call settle(text) when that text is picked or submitted. It closes the list and drops any
// search still on its way, which would otherwise open the list late, over the page's buttons.
// `refine` (a function defined outside the component) filters or shortens the results; `initial`
// is text the box starts with, which needs no search.
export function useSuggestions(value, refine, initial = null) {
  const [list, setList] = useState([])
  const settled = useRef(initial)
  useEffect(() => {
    if (value === settled.current) return
    settled.current = null                       // typing again: search again
    const text = value.trim(), tooShort = text.length < 2
    let current = true
    const wanted = () => current && settled.current !== value
    const t = setTimeout(async () => {
      if (!wanted()) return
      if (tooShort) { setList([]); return }
      try {
        const r = await axios.get(`${API}/search/${encodeURIComponent(text)}`)
        if (wanted()) setList(refine ? refine(r.data.results) : r.data.results)
      } catch { if (wanted()) setList([]) }
    }, tooShort ? 0 : 300)
    return () => { current = false; clearTimeout(t) }
  }, [value, refine])
  const settle = (text) => { settled.current = text; setList([]) }
  return [list, settle]
}
