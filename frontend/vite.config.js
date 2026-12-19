import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The PDF export chunk (pdf-lib + fontkit, which shapes Hindi text) is about 1.1 MB,
// but it only downloads when someone presses "Download PDF". So the per-chunk warning
// is raised for it, and this check keeps the usual 500 kB budget for the entry bundle.
function entryBudget(limitKb = 500) {
  return {
    name: 'entry-budget',
    generateBundle(_, bundle) {
      for (const c of Object.values(bundle)) {
        const kb = c.type === 'chunk' && c.isEntry ? c.code.length / 1000 : 0
        if (kb > limitKb) this.warn(`Entry chunk ${c.fileName} is ${Math.round(kb)} kB, over the ${limitKb} kB budget`)
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), entryBudget()],
  build: { chunkSizeWarningLimit: 1200 },
})
