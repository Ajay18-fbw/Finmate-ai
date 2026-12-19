import { useState } from "react"
import { toast } from "sonner"

// Runs one export at a time and reports the result in a toast.
// run(key, task, { ok, fail }): task returns false to skip the success toast.
export function useExport() {
  const [busy, setBusy] = useState(null)
  const run = async (key, task, { ok, fail }) => {
    if (busy) return
    setBusy(key)
    try {
      if ((await task()) !== false && ok) toast.success(ok)
    } catch (e) {
      console.error(e)
      toast.error(fail)
    } finally { setBusy(null) }
  }
  return [busy, run]
}
