/**
 * Module-level in-flight zap guard (audit run-2 `lightning.lb7.close-during-busy-second-instance`).
 *
 * ZapModal's `inflightRef` is per-instance: closing the modal during an in-flight payment and
 * reopening it creates a fresh instance that can start a SECOND payment (two distinct invoices).
 * This guard survives remounts: keyed by target, token-matched (a stale promise can never clear a
 * newer guard), and time-bounded (2 min TTL) so a torn-down tab cannot block a target forever.
 */
export const ZAP_PENDING_TTL_MS = 2 * 60 * 1000

interface PendingZap {
  token: number
  startedAt: number
}

const pendingZaps = new Map<string, PendingZap>()
let tokenSeq = 0

function prune(now: number): void {
  for (const [key, entry] of pendingZaps) {
    if (now - entry.startedAt > ZAP_PENDING_TTL_MS) pendingZaps.delete(key)
  }
}

/** Marks a zap request as in flight for `key`; returns a token to pass to `endZapRequest`. */
export function beginZapRequest(key: string, now: number = Date.now()): number {
  prune(now)
  const token = ++tokenSeq
  pendingZaps.set(key, { token, startedAt: now })
  return token
}

/** Clears the guard for `key` only when the stored token matches (stale promises cannot clear newer). */
export function endZapRequest(key: string, token: number): void {
  const current = pendingZaps.get(key)
  if (current && current.token === token) pendingZaps.delete(key)
}

/** True when a zap request for `key` is currently in flight (within the TTL). */
export function hasPendingZap(key: string, now: number = Date.now()): boolean {
  prune(now)
  return pendingZaps.has(key)
}

export function clearZapPendingForTests(): void {
  pendingZaps.clear()
  tokenSeq = 0
}
