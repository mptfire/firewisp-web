import { SimplePool, type SubCloser } from 'nostr-tools/pool'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { MAX_VERIFIED_EVENTS } from '../constants'
import { sanitizeRelayUrl } from '../sanitize'
import { isAuthRequiredReason, type RelayAuthResolver, type RelayAuthSignFn } from './nip42'
import { relayHealth, type RelayHealthTracker } from './relayHealth'
import { createGuardedWebSocket } from './wsGuard'

export type RelayStatus = 'connecting' | 'connected' | 'disconnected' | 'error'

export interface PublishResult {
  relay: string
  ok: boolean
  reason?: string
}

export interface SubHandle {
  close: () => void
}

export interface QueryFastOptions {
  maxWaitMs?: number
  eoseGraceMs?: number
  /** Minimum relays that must EOSE before starting the grace timer when events exist. Default: 1 */
  minEoseRelays?: number
  /** Minimum relays that must EOSE before starting grace timer when 0 events received. Default: 2 */
  minEmptyEoseRelays?: number
  onEvent?: (event: Readonly<Event>) => void
  shouldStop?: () => boolean
  signal?: AbortSignal
}

export interface RelayWithAuth {
  readonly url?: string
  readonly connected?: boolean
  challenge?: string
  onclose: (() => void) | null
  auth: (signAuthEvent: RelayAuthSignFn) => Promise<string>
  publish: (event: Event) => Promise<string>
  subscribe: (
    filters: Filter[],
    params: {
      onevent?: (evt: Event) => void
      oneose?: () => void
      onclose?: (reason: string) => void
    },
  ) => { close: () => void }
}

export type RelaySubscribeFn = (
  relayUrl: string,
  filters: Filter[],
  callbacks: {
    onevent: (ev: Event) => void
    oneose: () => void
    onclose: (reason?: string | string[]) => void
    onauth?: RelayAuthSignFn
  },
) => Promise<SubHandle>

const MAX_SUBSCRIBE_SEEN = 5000
const IDLE_RELAY_TTL_MS = 15 * 60_000
const RELAY_COOLDOWN_BASE_MS = 30_000
const RELAY_COOLDOWN_MAX_MS = 120_000
const HEX_64_RE = /^[0-9a-f]{64}$/i
const INTENTIONAL_CLOSE_RE =
  /^(closed by caller|unsubscribed|aborted|relay connection closed by us)$/i

function normalizeCloseReasons(raw?: string | string[]): string[] {
  if (Array.isArray(raw)) return raw.filter((r): r is string => typeof r === 'string')
  if (typeof raw === 'string' && raw.length > 0) return [raw]
  return []
}

function freezeEvent(ev: Event): Readonly<Event> {
  const clonedTags = Array.isArray(ev.tags)
    ? ev.tags.map((row) => Object.freeze([...row]))
    : []
  Object.freeze(clonedTags)
  const copy: Event = {
    ...ev,
    tags: clonedTags as string[][],
  }
  return Object.freeze(copy)
}

/**
 * Tamper-proof LRU cache mapping event ID -> frozen cryptographically verified Event.
 * Never returns an unverified incoming object when ev.id hits the cache.
 */
export class VerifiedEventCache {
  private readonly cache = new Map<string, Readonly<Event>>()
  private readonly maxSize: number

  constructor(maxSize = MAX_VERIFIED_EVENTS) {
    this.maxSize = maxSize
  }

  get size(): number {
    return this.cache.size
  }

  has(id: string): boolean {
    return this.cache.has(id)
  }

  clear(): void {
    this.cache.clear()
  }

  getOrVerify(ev: Event | null | undefined): Readonly<Event> | null {
    if (!ev || typeof ev.id !== 'string' || !HEX_64_RE.test(ev.id)) {
      return null
    }

    const existing = this.cache.get(ev.id)
    if (existing) {
      this.cache.delete(ev.id)
      this.cache.set(ev.id, existing)
      return existing
    }

    let valid = false
    try {
      valid = verifyEvent(ev)
    } catch {
      return null
    }
    if (!valid) {
      return null
    }

    const frozen = freezeEvent(ev)
    this.cache.set(frozen.id, frozen)

    if (this.cache.size > this.maxSize) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey)
      }
    }

    return frozen
  }
}

const CASE_INSENSITIVE_TAG_FILTERS = new Set(['e', 'p', 'q', 't'])

/**
 * Lightweight NIP-01 filter check to guard against buggy or malicious relays returning off-filter events.
 */
export function matchesFilter(filter: Filter, ev: Event): boolean {
  if (filter.ids && filter.ids.length > 0) {
    const idLower = ev.id.toLowerCase()
    if (!filter.ids.some((id) => id.toLowerCase() === idLower)) {
      return false
    }
  }
  if (filter.kinds && filter.kinds.length > 0) {
    if (!filter.kinds.includes(ev.kind)) {
      return false
    }
  }
  if (filter.authors && filter.authors.length > 0) {
    const pkLower = ev.pubkey.toLowerCase()
    if (!filter.authors.some((a) => a.toLowerCase() === pkLower)) {
      return false
    }
  }
  if (typeof filter.since === 'number' && ev.created_at < filter.since) {
    return false
  }
  if (typeof filter.until === 'number' && ev.created_at > filter.until) {
    return false
  }

  for (const [key, allowedValues] of Object.entries(filter)) {
    if (!key.startsWith('#') || key.length !== 2 || !Array.isArray(allowedValues)) continue
    if (allowedValues.length === 0) return false
    const tagName = key.slice(1)
    const caseInsensitive = CASE_INSENSITIVE_TAG_FILTERS.has(tagName)
    const allowedSet = new Set(
      caseInsensitive ? allowedValues.map((v) => String(v).toLowerCase()) : allowedValues.map(String),
    )
    const matched = ev.tags.some((row) => {
      if (row[0] !== tagName || row[1] === undefined) return false
      const val = caseInsensitive ? row[1].toLowerCase() : row[1]
      return allowedSet.has(val)
    })
    if (!matched) {
      return false
    }
  }

  return true
}

export function matchesAnyFilter(filters: readonly Filter[], ev: Event): boolean {
  if (filters.length === 0) return false
  for (const filter of filters) {
    if (matchesFilter(filter, ev)) return true
  }
  return false
}

export function normalizeRelayUrls(relays: readonly string[], max?: number): string[] {
  const set = new Set<string>()
  for (const r of relays) {
    const clean = sanitizeRelayUrl(r)
    if (clean) set.add(clean)
  }
  const list = [...set]
  return typeof max === 'number' && max >= 0 ? list.slice(0, max) : list
}

export interface FireWispPoolOptions {
  subscribeRelayImpl?: RelaySubscribeFn
  ensureRelayImpl?: (url: string, opts?: { connectionTimeout?: number }) => Promise<RelayWithAuth>
  maxVerifiedEvents?: number
  healthTracker?: Pick<RelayHealthTracker, 'recordSuccess' | 'recordFailure'>
}

export class FireWispPool {
  // F1: Auto-reconnect dropped sockets + replay openSubs with since=lastEmitted;
  // enablePing detects silent zombie WebSockets on long-open windows;
  // wsGuard bounds and closes abandoned CONNECTING sockets from nostr-tools.
  private pool = (() => {
    const guardedWs = createGuardedWebSocket()
    return new SimplePool({
      enableReconnect: true,
      enablePing: true,
      ...(guardedWs ? { websocketImplementation: guardedWs } : {}),
    })
  })()
  private statuses = new Map<string, RelayStatus>()
  private statusListeners = new Set<(statuses: Record<string, RelayStatus>) => void>()
  private probeSockets = new Map<string, number>()
  private lastUsedAt = new Map<string, number>()
  private relayCooldowns = new Map<string, { until: number; failures: number }>()
  private authenticatedRelays = new Set<string>()
  private subscribeRelayImpl: RelaySubscribeFn
  private ensureRelayImpl: (
    url: string,
    opts?: { connectionTimeout?: number },
  ) => Promise<RelayWithAuth>
  private healthTracker?: Pick<RelayHealthTracker, 'recordSuccess' | 'recordFailure'>
  readonly verifiedCache: VerifiedEventCache

  /** Returns true only if the relay has an active, currently OPEN WebSocket. */
  isRelayOpen(relayUrl: string): boolean {
    const clean = normalizeRelayUrls([relayUrl])[0]
    if (!clean) return false
    const relayMap = (this.pool as unknown as { relays?: Map<string, { connected?: boolean }> })
      .relays
    if (!relayMap) return false
    const direct = relayMap.get(clean) ?? relayMap.get(`${clean}/`)
    return Boolean(direct?.connected)
  }

  constructor(options?: FireWispPoolOptions) {
    this.verifiedCache = new VerifiedEventCache(options?.maxVerifiedEvents ?? MAX_VERIFIED_EVENTS)
    this.healthTracker = options?.healthTracker
    this.ensureRelayImpl =
      options?.ensureRelayImpl ??
      (async (url, opts) =>
        (await this.pool.ensureRelay(url, opts)) as unknown as RelayWithAuth)
    this.subscribeRelayImpl =
      options?.subscribeRelayImpl ??
      ((url, filters, callbacks) => this.defaultSubscribeRelay(url, filters, callbacks))

    if (typeof window !== 'undefined' && !options?.subscribeRelayImpl) {
      const refreshStale = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        const now = Date.now()
        const reconnectUrls: string[] = []
        let updated = false
        for (const url of [...this.statuses.keys()]) {
          const last = this.lastUsedAt.get(url) ?? 0
          if (last > 0 && now - last > IDLE_RELAY_TTL_MS) {
            this.statuses.delete(url)
            this.lastUsedAt.delete(url)
            this.probeSockets.delete(url)
            updated = true
            continue
          }
          if (!this.isRelayOpen(url)) {
            if (this.statuses.get(url) === 'connected') {
              this.statuses.set(url, 'disconnected')
              updated = true
            }
            reconnectUrls.push(url)
          }
        }
        if (updated) {
          const snap = this.getStatuses()
          for (const fn of this.statusListeners) fn(snap)
        }
        if (reconnectUrls.length > 0) {
          void this.ensureConnected(reconnectUrls)
        }
      }
      const onOnline = () => {
        this.clearRelayCooldown()
        refreshStale()
      }
      document.addEventListener('visibilitychange', refreshStale)
      window.addEventListener('online', onOnline)
    }
  }

  getStatuses(): Record<string, RelayStatus> {
    const out: Record<string, RelayStatus> = {}
    for (const [k, v] of this.statuses) out[k] = v
    return out
  }

  getConnectedRelays(): Set<string> {
    const out = new Set<string>()
    for (const [url, status] of this.statuses) {
      if (status === 'connected') out.add(url)
    }
    return out
  }

  onStatusChange(fn: (statuses: Record<string, RelayStatus>) => void): () => void {
    this.statusListeners.add(fn)
    fn(this.getStatuses())
    return () => this.statusListeners.delete(fn)
  }

  private setStatus(url: string, status: RelayStatus) {
    if (this.statuses.get(url) === status) return
    this.statuses.set(url, status)
    const snap = this.getStatuses()
    for (const fn of this.statusListeners) fn(snap)
  }

  private normalizeRelays(relays: readonly string[]): string[] {
    return normalizeRelayUrls(relays)
  }

  private touchRelays(urls: readonly string[]) {
    const now = Date.now()
    for (const url of urls) {
      this.lastUsedAt.set(url, now)
    }
  }

  closeAuthenticatedRelays(): void {
    if (this.authenticatedRelays.size === 0) return
    const urls = [...this.authenticatedRelays]
    this.authenticatedRelays.clear()
    try {
      this.pool.close(urls)
    } catch {
      // ignore close errors on logout/account switch
    }
    for (const url of urls) {
      this.probeSockets.delete(url)
      this.setStatus(url, 'disconnected')
    }
  }

  private async waitForRelayChallenge(
    relay: { challenge?: string },
    maxWaitMs = 500,
    isCancelled: () => boolean = () => false,
  ): Promise<string | undefined> {
    if (relay.challenge) return relay.challenge
    const deadline = Date.now() + maxWaitMs
    while (!isCancelled() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
      if (relay.challenge) return relay.challenge
    }
    return relay.challenge
  }

  private attachSocketLifecycle(url: string, relay: Pick<RelayWithAuth, 'connected' | 'onclose'>) {
    this.setStatus(url, relay.connected ? 'connected' : 'disconnected')
    if (relay.connected) {
      this.healthTracker?.recordSuccess(url)
    }
    if (!this.probeSockets.has(url)) {
      this.probeSockets.set(url, 1)
      const origOnClose = relay.onclose
      relay.onclose = () => {
        this.setStatus(url, 'disconnected')
        this.probeSockets.delete(url)
        origOnClose?.()
      }
    }
  }

  isRelayCoolingDown(url: string, now = Date.now()): boolean {
    const entry = this.relayCooldowns.get(url)
    if (!entry) return false
    if (now < entry.until) return true
    if (now - entry.until > RELAY_COOLDOWN_MAX_MS * 2) {
      this.relayCooldowns.delete(url)
    }
    return false
  }

  recordRelayFailure(url: string, now = Date.now()): void {
    const prev = this.relayCooldowns.get(url)
    const failures = (prev?.failures ?? 0) + 1
    const backoffMs = Math.min(RELAY_COOLDOWN_MAX_MS, RELAY_COOLDOWN_BASE_MS * 2 ** (failures - 1))
    this.relayCooldowns.set(url, { until: now + backoffMs, failures })
    this.healthTracker?.recordFailure(url, now, 'connect-failed')
  }

  clearRelayCooldown(url?: string): void {
    if (url) {
      this.relayCooldowns.delete(url)
    } else {
      this.relayCooldowns.clear()
    }
  }

  private async defaultSubscribeRelay(
    url: string,
    filters: Filter[],
    callbacks: {
      onevent: (ev: Event) => void
      oneose: () => void
      onclose: (reason?: string | string[]) => void
      onauth?: RelayAuthSignFn
    },
  ): Promise<SubHandle> {
    if (this.isRelayCoolingDown(url)) {
      this.setStatus(url, 'error')
      throw new Error(`Relay ${url} cooling down`)
    }
    if (this.statuses.get(url) !== 'connected') {
      this.setStatus(url, 'connecting')
    }
    try {
      const relay = await this.ensureRelayImpl(url, { connectionTimeout: 3000 })
      this.clearRelayCooldown(url)
      this.attachSocketLifecycle(url, relay)

      let localClosed = false
      let authRetried = false
      let authedChallenge: string | null = null
      let currentSub: { close: () => void } | null = null

      const authenticateRelay = async () => {
        if (!callbacks.onauth) return
        const ch = relay.challenge ?? null
        await relay.auth(callbacks.onauth)
        authedChallenge = ch
        this.authenticatedRelays.add(url)
      }

      if (callbacks.onauth && relay.challenge) {
        try {
          await authenticateRelay()
        } catch {
          // Proceed with initial subscribe; auth-required close path handles fallback once
        }
        if (localClosed) {
          return { close: () => {} }
        }
      }

      currentSub = relay.subscribe(filters, {
        onevent: callbacks.onevent,
        oneose: callbacks.oneose,
        onclose: (reason) => {
          if (localClosed) return
          const reasons = normalizeCloseReasons(reason)
          if (!authRetried && callbacks.onauth && isAuthRequiredReason(reasons)) {
            authRetried = true
            void (async () => {
              const challenge = await this.waitForRelayChallenge(relay, 500, () => localClosed)
              if (localClosed) return
              if (!challenge || (authedChallenge !== null && challenge === authedChallenge)) {
                callbacks.onclose(reason)
                return
              }
              try {
                await authenticateRelay()
              } catch {
                if (!localClosed) callbacks.onclose(reason)
                return
              }
              if (localClosed) return
              currentSub = relay.subscribe(filters, {
                onevent: callbacks.onevent,
                oneose: callbacks.oneose,
                onclose: (retryReason) => {
                  if (!localClosed) callbacks.onclose(retryReason)
                },
              })
            })()
            return
          }
          callbacks.onclose(reason)
        },
      })
      return {
        close: () => {
          localClosed = true
          try {
            currentSub?.close()
          } catch {
            // ignore close errors
          }
        },
      }
    } catch {
      this.recordRelayFailure(url)
      this.setStatus(url, 'error')
      throw new Error(`Failed to connect to ${url}`)
    }
  }

  async ensureConnected(relays: string[]): Promise<void> {
    const urls = this.normalizeRelays(relays)
    this.touchRelays(urls)
    await Promise.allSettled(
      urls.map(async (url) => {
        if (this.statuses.get(url) === 'connected') return
        if (this.isRelayCoolingDown(url)) {
          this.setStatus(url, 'error')
          return
        }
        this.setStatus(url, 'connecting')
        try {
          const relay = await this.pool.ensureRelay(url, { connectionTimeout: 6000 })
          this.clearRelayCooldown(url)
          this.attachSocketLifecycle(url, relay)
        } catch {
          this.recordRelayFailure(url)
          this.setStatus(url, 'error')
        }
      }),
    )
  }

  /**
   * One-shot query using independent per-relay subscriptions so fast relays settle
   * without waiting for a slow/hung relay's EOSE or full maxWait timeout.
   */
  async queryFast(
    relays: readonly string[],
    filters: Filter | Filter[],
    opts: QueryFastOptions = {},
  ): Promise<Readonly<Event>[]> {
    const urls = this.normalizeRelays(relays)
    const filterList = Array.isArray(filters) ? filters : [filters]
    if (urls.length === 0 || filterList.length === 0 || opts.signal?.aborted) {
      return []
    }

    this.touchRelays(urls)

    const maxWaitMs = Math.max(50, opts.maxWaitMs ?? 3000)
    const eoseGraceMs = Math.max(0, opts.eoseGraceMs ?? 350)
    const minEoseRelays = Math.max(1, Math.min(opts.minEoseRelays ?? 1, urls.length))
    const minEmptyEoseRelays = Math.max(minEoseRelays, Math.min(opts.minEmptyEoseRelays ?? 2, urls.length))

    return new Promise<Readonly<Event>[]>((resolve) => {
      const results = new Map<string, Readonly<Event>>()
      const handles = new Set<SubHandle>()
      const completedRelays = new Set<number>()
      let eoseCount = 0
      let closedOrFailedCount = 0
      let settled = false
      let maxTimer: ReturnType<typeof setTimeout> | null = null
      let graceTimer: ReturnType<typeof setTimeout> | null = null
      let abortListener: (() => void) | null = null

      const finish = () => {
        if (settled) return
        settled = true
        if (maxTimer) clearTimeout(maxTimer)
        if (graceTimer) clearTimeout(graceTimer)
        if (opts.signal && abortListener) {
          opts.signal.removeEventListener('abort', abortListener)
        }
        for (const handle of handles) {
          try {
            handle.close()
          } catch {
            // ignore handle close errors
          }
        }
        handles.clear()
        resolve([...results.values()].sort((a, b) => b.created_at - a.created_at))
      }

      const armGraceIfReady = () => {
        if (settled) return
        if (completedRelays.size >= urls.length) {
          finish()
          return
        }
        const requiredEose = results.size > 0 ? minEoseRelays : minEmptyEoseRelays
        if (eoseCount >= requiredEose && !graceTimer) {
          if (eoseGraceMs === 0) {
            finish()
          } else {
            graceTimer = setTimeout(finish, eoseGraceMs)
          }
        }
      }

      maxTimer = setTimeout(finish, maxWaitMs)

      if (opts.signal) {
        abortListener = () => finish()
        opts.signal.addEventListener('abort', abortListener, { once: true })
        if (opts.signal.aborted) {
          finish()
          return
        }
      }

      urls.forEach((url, idx) => {
        let eosedThisRelay = false
        let closedThisRelay = false

        void this.subscribeRelayImpl(url, filterList, {
          onevent: (ev) => {
            if (settled) return
            const verified = this.verifiedCache.getOrVerify(ev)
            if (!verified) return
            if (!matchesAnyFilter(filterList, verified)) return
            if (results.has(verified.id)) return
            results.set(verified.id, verified)
            opts.onEvent?.(verified)
            if (opts.shouldStop?.()) {
              finish()
              return
            }
            armGraceIfReady()
          },
          oneose: () => {
            if (settled || eosedThisRelay || closedThisRelay) return
            eosedThisRelay = true
            eoseCount++
            completedRelays.add(idx)
            armGraceIfReady()
          },
          onclose: () => {
            if (settled || eosedThisRelay || closedThisRelay) return
            closedThisRelay = true
            closedOrFailedCount++
            completedRelays.add(idx)
            if (eoseCount + closedOrFailedCount >= urls.length) {
              finish()
            } else {
              armGraceIfReady()
            }
          },
        })
          .then((handle) => {
            if (settled) {
              try {
                handle.close()
              } catch {
                // ignore late close
              }
              return
            }
            handles.add(handle)
          })
          .catch(() => {
            if (settled || eosedThisRelay || closedThisRelay) return
            closedThisRelay = true
            closedOrFailedCount++
            completedRelays.add(idx)
            if (eoseCount + closedOrFailedCount >= urls.length) {
              finish()
            }
          })
      })
    })
  }

  subscribeVerified(
    relays: readonly string[],
    filters: Filter | Filter[],
    handlers: {
      onevent: (event: Readonly<Event>) => void
      oneose?: () => void
      onclose?: (relayUrl: string, reasons: string[]) => void
      onauth?: RelayAuthResolver
      signal?: AbortSignal
    },
  ): SubCloser {
    const urls = this.normalizeRelays(relays)
    const filterList = Array.isArray(filters) ? filters : [filters]
    if (urls.length === 0 || filterList.length === 0 || handlers.signal?.aborted) {
      handlers.oneose?.()
      return { close: () => {} }
    }

    this.touchRelays(urls)

    // F2 + S2: Per-relay subscription with instant AbortSignal cancellation
    // (does not block close() on hung handshakes) + real per-relay onclose telemetry.
    let closed = false
    let eoseRemaining = urls.length
    const handles: SubHandle[] = []
    const seen = new Set<string>()

    const closeAll = () => {
      if (closed) return
      closed = true
      handlers.signal?.removeEventListener('abort', closeAll)
      for (const h of handles) {
        try {
          h.close()
        } catch {
          // ignore close errors
        }
      }
      handles.length = 0
    }

    handlers.signal?.addEventListener('abort', closeAll, { once: true })

    const markEose = () => {
      if (closed) return
      eoseRemaining--
      if (eoseRemaining <= 0) {
        handlers.oneose?.()
      }
    }

    for (const url of urls) {
      let relayEosed = false
      const relayOnAuth = handlers.onauth ? handlers.onauth(url) : undefined
      this.subscribeRelayImpl(url, filterList, {
        ...(relayOnAuth ? { onauth: relayOnAuth } : {}),
        onevent: (ev) => {
          if (closed) return
          const verified = this.verifiedCache.getOrVerify(ev)
          if (!verified) return
          if (!matchesAnyFilter(filterList, verified)) return
          if (seen.has(verified.id)) return
          if (seen.size >= MAX_SUBSCRIBE_SEEN) {
            const oldest = seen.values().next().value
            if (oldest !== undefined) seen.delete(oldest)
          }
          seen.add(verified.id)
          handlers.onevent(verified)
        },
        oneose: () => {
          if (closed || relayEosed) return
          relayEosed = true
          markEose()
        },
        onclose: (rawReasons) => {
          const reasons = normalizeCloseReasons(rawReasons)
          if (!relayEosed && !closed) {
            relayEosed = true
            markEose()
          }
          if (closed) return
          // L3: Ignore intentional local close reasons so route/tab switches never poison relayHealth
          const isIntentional =
            reasons.length > 0 &&
            reasons.every((r) => !r || INTENTIONAL_CLOSE_RE.test(r.trim()))
          if (isIntentional) return
          handlers.onclose?.(url, reasons)
        },
      })
        .then((handle) => {
          if (closed) {
            try {
              handle.close()
            } catch {
              // ignore late close
            }
          } else {
            handles.push(handle)
          }
        })
        .catch((err: unknown) => {
          if (!relayEosed && !closed) {
            relayEosed = true
            markEose()
          }
          if (closed) return
          const msg = err instanceof Error ? err.message : 'connection failed'
          handlers.onclose?.(url, [msg])
        })
    }

    return { close: closeAll }
  }

  subscribe(
    relays: string[],
    filter: Filter,
    handlers: {
      onevent: (event: Event) => void
      oneose?: () => void
    },
  ): SubCloser {
    return this.subscribeVerified(relays, [filter], {
      onevent: (ev) => handlers.onevent(ev as Event),
      oneose: handlers.oneose,
    })
  }

  async query(relays: string[], filter: Filter, maxWaitMs = 4500): Promise<Event[]> {
    const results = await this.queryFast(relays, [filter], {
      maxWaitMs,
      eoseGraceMs: 400,
      minEoseRelays: 1,
      minEmptyEoseRelays: 2,
    })
    return results.map((ev) => ev as Event)
  }

  async publish(
    relays: string[],
    event: Event,
    opts?: { fast?: boolean; timeoutMs?: number; onauth?: RelayAuthResolver },
  ): Promise<PublishResult[]> {
    const urls = this.normalizeRelays(relays)
    if (urls.length === 0) return []
    this.touchRelays(urls)

    const baseTimeoutMs = opts?.timeoutMs ?? 5000
    const promises = this.pool.publish(urls, event)
    const results: Array<PublishResult | undefined> = new Array(urls.length).fill(undefined)

    const wrapped = promises.map((p, idx) => {
      const relay = urls[idx]
      const signAuth = opts?.onauth ? opts.onauth(relay) : undefined
      const timeoutMs = signAuth ? Math.max(baseTimeoutMs, 8000) : baseTimeoutMs
      let timer: ReturnType<typeof setTimeout> | null = null
      const guarded = Promise.race([
        Promise.resolve(p).then(
          () => {
            this.setStatus(relay, 'connected')
            return { relay, ok: true } as PublishResult
          },
          async (err) => {
            const reason = err instanceof Error ? err.message : String(err)
            if (signAuth && isAuthRequiredReason(reason)) {
              try {
                const r = await this.ensureRelayImpl(relay, { connectionTimeout: 3000 })
                const challenge = await this.waitForRelayChallenge(r, 500)
                if (challenge) {
                  await r.auth(signAuth)
                  this.authenticatedRelays.add(relay)
                  await r.publish(event)
                  this.setStatus(relay, 'connected')
                  return { relay, ok: true } as PublishResult
                }
              } catch (retryErr) {
                const retryReason = retryErr instanceof Error ? retryErr.message : String(retryErr)
                return { relay, ok: false, reason: retryReason } as PublishResult
              }
            }
            return { relay, ok: false, reason } as PublishResult
          },
        ),
        new Promise<PublishResult>((resolve) => {
          timer = setTimeout(() => {
            resolve({ relay, ok: false, reason: 'Publish timed out' })
          }, timeoutMs)
        }),
      ]).finally(() => {
        if (timer !== null) clearTimeout(timer)
      })
      return guarded.then((res) => {
        results[idx] = res
        return res
      })
    })

    if (opts?.fast) {
      return new Promise<PublishResult[]>((resolve) => {
        let settledCount = 0
        let resolved = false
        for (const wp of wrapped) {
          void wp.then((res) => {
            settledCount++
            if (resolved) return
            if (res.ok || settledCount >= wrapped.length) {
              resolved = true
              resolve(
                results.map((r, i) => r ?? { relay: urls[i], ok: false, reason: 'pending' }),
              )
            }
          })
        }
      })
    }

    return Promise.all(wrapped)
  }
}

export const NostrPoolService = FireWispPool
export const nostrPool = new FireWispPool({ healthTracker: relayHealth })
