import { useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Share2 } from "lucide-react"
import { toast } from "sonner"
import { ShareCard } from "./ShareCard"
import { downloadBlob, exportName } from "./download"

const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()))
const toDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob) })

// The app's Google Fonts (Latin subsets only) as inline CSS for the image. Passing it
// ourselves stops html-to-image reading the cross-origin stylesheet (which logs errors).
// If the fonts can't be fetched, the image falls back to system fonts.
let fontCss
function embedFontCss() {
  fontCss ??= (async () => {
    const link = document.querySelector('link[rel="stylesheet"][href*="fonts.googleapis.com"]')
    if (!link) return ""
    const css = await (await fetch(link.href)).text()
    const latin = css.split(/(?=\/\*\s*[\w-]+\s*\*\/)/).filter(b => /^\/\*\s*latin(-ext)?\s*\*\//.test(b)).join("")
    const urls = [...new Set(latin.match(/url\([^)]+\)/g) || [])]
    const inline = Object.fromEntries(await Promise.all(urls.map(async (u) => {
      const r = await fetch(u.slice(4, -1).replace(/["']/g, ""))
      return [u, `url(${await toDataUrl(await r.blob())})`]
    })))
    return latin.replace(/url\([^)]+\)/g, u => inline[u] || u)
  })().catch(() => "")
  return fontCss
}

async function copyLink(url) {
  try { await navigator.clipboard.writeText(url); toast.success("Link copied") }
  catch { toast.error(`Couldn't copy the link. It is ${url}`) }
}

// "Share": makes a 1080×1080 PNG of the stock. Phones get the share sheet;
// elsewhere the image downloads and the toast offers "Copy link".
export function ShareButton({ d, verdict, levels, className = "" }) {
  const [busy, setBusy] = useState(false)
  const card = useRef(null)
  const url = `${window.location.origin}/stocks/${encodeURIComponent(d.symbol)}`

  const share = async () => {
    if (busy) return
    setBusy(true)
    try {
      await nextFrame(); await nextFrame()                 // let the hidden card render
      await document.fonts?.ready
      const { toBlob } = await import("html-to-image")
      const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg").trim()
      const blob = await toBlob(card.current, { width: 1080, height: 1080, pixelRatio: 1, backgroundColor: bg || undefined, fontEmbedCSS: await embedFontCss() })
      if (!blob) throw new Error("No image")
      const filename = exportName([d.symbol], "png")
      const file = new File([blob], filename, { type: "image/png" })
      const phone = window.matchMedia("(pointer: coarse)").matches
      if (phone && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `${d.name} on FinMate AI`, text: `${d.name} (${d.symbol}) · FinMate AI report`, url })
          return
        } catch (e) {
          if (e.name === "AbortError") return               // closed the share sheet
        }
      }
      downloadBlob(blob, filename)
      toast.success("Image downloaded", { action: { label: "Copy link", onClick: () => copyLink(url) } })
    } catch (e) {
      console.error(e)
      toast.error("Couldn't make the share image. Please try again.")
    } finally { setBusy(false) }
  }

  return (
    <>
      <button type="button" className={`btn-ghost ${className}`} onClick={share} disabled={busy}>
        <Share2 size={15} aria-hidden="true" /> {busy ? "Making image…" : "Share"}
      </button>
      {busy && createPortal(
        <div style={{ position: "fixed", left: -12000, top: 0, pointerEvents: "none" }} aria-hidden="true">
          <ShareCard ref={card} d={d} verdict={verdict} levels={levels} />
        </div>, document.body)}
    </>
  )
}
