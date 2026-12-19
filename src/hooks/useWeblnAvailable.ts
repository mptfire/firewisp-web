import { useEffect, useState } from 'react'

/**
 * Tracks whether `window.webln` is available (audit run-2 `lightning.lb6.haswebln-render-time-constant`).
 *
 * A render-time `Boolean(window.webln)` constant misses providers injected after first paint (e.g. a
 * lazy extension side panel). This probes on mount with bounded timers (250 ms, 1000 ms, 2500 ms —
 * self-cancelling once detected) plus `focus` / `visibilitychange` listeners; it never polls steadily.
 * The pay-time check in `payInvoiceWithWebln` stays as the authoritative guard.
 */
export function useWeblnAvailable(): boolean {
  const [available, setAvailable] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean(window.webln),
  )

  useEffect(() => {
    if (available) return
    let cancelled = false
    const timers: number[] = []
    const check = () => {
      if (cancelled) return
      if (typeof window !== 'undefined' && window.webln) {
        setAvailable(true)
        timers.forEach((t) => window.clearTimeout(t))
      }
    }
    for (const delay of [250, 1000, 2500]) {
      timers.push(window.setTimeout(check, delay))
    }
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      cancelled = true
      timers.forEach((t) => window.clearTimeout(t))
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [available])

  return available
}
