/**
 * Guards SimplePool against nostr-tools leaving timed-out / errored WebSockets
 * stuck in CONNECTING (readyState === 0), which otherwise leaks pending sockets
 * until the browser exhausts its per-renderer WebSocket budget.
 */
export const WS_CONNECT_DEADLINE_MS = 15_000
export const WS_MAX_PENDING = 64

interface MinimalWebSocket {
  readonly readyState: number
  close(): void
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void
}

export type WebSocketCtorLike = new (
  url: string | URL,
  protocols?: string | string[],
) => MinimalWebSocket

const pendingSockets = new Set<MinimalWebSocket>()

function reapOldestPending(): void {
  while (pendingSockets.size >= WS_MAX_PENDING) {
    const oldest = pendingSockets.values().next().value
    if (!oldest) break
    pendingSockets.delete(oldest)
    try {
      oldest.close()
    } catch {
      // Ignore close errors on already-abandoned sockets
    }
  }
}

export function getPendingSocketCount(): number {
  return pendingSockets.size
}

export function resetPendingSocketsForTests(): void {
  pendingSockets.clear()
}

export function createGuardedWebSocket(
  BaseCtor?: WebSocketCtorLike,
  deadlineMs = WS_CONNECT_DEADLINE_MS,
): typeof WebSocket | undefined {
  const Ctor =
    BaseCtor ??
    (typeof globalThis !== 'undefined' && typeof globalThis.WebSocket === 'function'
      ? (globalThis.WebSocket as unknown as WebSocketCtorLike)
      : undefined)
  if (!Ctor) return undefined

  const boundedDeadline =
    Number.isFinite(deadlineMs) && deadlineMs > 0 ? deadlineMs : WS_CONNECT_DEADLINE_MS

  const Guarded = class extends (Ctor as new (
    url: string | URL,
    protocols?: string | string[],
  ) => MinimalWebSocket) {
    private connectTimer: ReturnType<typeof setTimeout> | null = null

    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      reapOldestPending()
      pendingSockets.add(this)

      const settle = () => {
        if (this.connectTimer !== null) {
          clearTimeout(this.connectTimer)
          this.connectTimer = null
        }
        pendingSockets.delete(this)
      }

      this.connectTimer = setTimeout(() => {
        this.connectTimer = null
        pendingSockets.delete(this)
        if (this.readyState === 0) {
          try {
            this.close()
          } catch {
            // Ignore close errors
          }
        }
      }, boundedDeadline)

      this.addEventListener('open', settle)
      this.addEventListener('close', settle)
      this.addEventListener('error', settle)
    }
  }

  return Guarded as unknown as typeof WebSocket
}
