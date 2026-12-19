// Small helpers for exports (kept out of the lazy PDF chunk).
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url; a.download = filename
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

// "FinMate-RELIANCE.NS-2026-12-19.pdf"
export const exportName = (parts, ext) => {
  const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  return ["FinMate", ...parts, day].join("-").replace(/[^\w.-]+/g, "-") + "." + ext
}
