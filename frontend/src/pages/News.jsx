import { useState } from "react"
import axios from "axios"
import { ExternalLink, Search } from "lucide-react"
import { EmptyState } from "../components/ui/EmptyState"
import { API, errorText } from "../lib/api"
import styles from "./News.module.css"

// ─── NEWS PAGE ────────────────────────────────────────────────────
const TRENDING = ["RELIANCE.NS", "TCS.NS", "NIFTY", "BTC-USD", "INFY.NS", "HDFCBANK.NS"]
const SENTIMENT = {
  Positive: { cls: "up", mark: "▲" },
  Negative: { cls: "down", mark: "▼" },
  Neutral: { cls: "warn", mark: "–" },
}

export function NewsPage() {
  const [query, setQuery] = useState("")
  const [inputVal, setInputVal] = useState("")
  const [articles, setArticles] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const fetchNews = async (sym) => {
    const s = (sym ?? inputVal).trim(); if (!s) return
    setQuery(s); setInputVal(s); setLoading(true); setArticles([]); setError("")
    try {
      const r = await axios.get(`${API}/news/${encodeURIComponent(s)}`)
      if (r.data.articles.length === 0) setError("No news found for this symbol. Try a different one.")
      setArticles(r.data.articles)
    } catch (err) { setError(errorText(err, "Couldn't load news right now. Please try again.")) }
    finally { setLoading(false) }
  }

  const counts = articles.reduce((acc, a) => { acc[a.sentiment] = (acc[a.sentiment] || 0) + 1; return acc }, {})
  const mood = ["Positive", "Neutral", "Negative"].filter(k => counts[k])

  return (
    <div className={`page fade-in ${styles.page}`}>
      <div className="label">Markets</div>
      <h1 className="h2">Market news</h1>
      <p className="lead">The latest headlines for any stock or index, each with a one-line AI summary and its sentiment.</p>

      <form className={styles.search} role="search" onSubmit={e => { e.preventDefault(); fetchNews() }}>
        <label htmlFor="news-search" className="sr-only">Stock symbol or name</label>
        <Search size={18} className={styles.icon} aria-hidden="true" />
        <input id="news-search" className={`fm-input ${styles.input}`} value={inputVal} onChange={e => setInputVal(e.target.value)}
          placeholder="RELIANCE.NS, TCS, BTC-USD…" autoComplete="off" />
        <button type="submit" className={`fm-btn ${styles.btn}`} disabled={loading}>{loading ? "Loading…" : "Get news"}</button>
      </form>
      <div className={styles.chips} role="group" aria-label="Trending">
        <span className={styles.chipsLabel}>Trending</span>
        {TRENDING.map(t => <button key={t} type="button" className="chip" onClick={() => fetchNews(t)} disabled={loading}>{t}</button>)}
      </div>

      <div aria-live="polite">
        {error && <div className="fm-alert" role="alert">{error}</div>}
        {loading && <p className={styles.status}>Fetching headlines and writing the AI summaries…</p>}
      </div>

      {loading && (
        <div className={styles.list} aria-hidden="true">
          {[1, 2, 3, 4].map(i => (
            <div key={i} className={`fm-card ${styles.skCard}`}>
              <div className="sk" style={{ height: 16, width: "78%" }} />
              <div className="sk" style={{ height: 40 }} />
              <div className="sk" style={{ height: 11, width: "38%" }} />
            </div>
          ))}
        </div>
      )}

      {!loading && articles.length > 0 && (
        <div className="fade-up">
          <div className={styles.summary}>
            <p>{articles.length} articles for <b>{query}</b></p>
            {mood.length > 0 && (
              <div className={styles.mood}>
                <div className={styles.moodBar} aria-hidden="true">
                  {mood.map(k => <i key={k} className={styles[k]} style={{ flexGrow: counts[k] }} />)}
                </div>
                <span>{mood.map(k => `${counts[k]} ${k.toLowerCase()}`).join(" · ")}</span>
              </div>
            )}
          </div>
          <ul className={styles.list}>
            {articles.map((a, i) => {
              const s = SENTIMENT[a.sentiment]
              return (
                <li key={a.link || i}>
                  <a className={`fm-card is-clickable ${styles.card}`} href={a.link} target="_blank" rel="noopener noreferrer">
                    <div className={styles.top}>
                      <h2 className={styles.title}>{a.title}</h2>
                      {a.sentiment && <span className={`pill ${s?.cls || ""} ${styles.sent}`}>{s?.mark} {a.sentiment}</span>}
                    </div>
                    {a.ai_summary && <p className={styles.ai}><span className={styles.aiTag}>AI summary</span> {a.ai_summary}</p>}
                    <div className={styles.meta}>
                      <span>{a.source}</span>{a.pub && <><span aria-hidden="true">·</span><span>{a.pub}</span></>}
                      <span className={styles.read}>Read full article <ExternalLink size={13} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span></span>
                    </div>
                  </a>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {!loading && !articles.length && !error && (
        <EmptyState icon="📰" title="Search or pick a trending topic">Get an AI summary and the sentiment for the latest headlines on any asset.</EmptyState>
      )}
    </div>
  )
}
