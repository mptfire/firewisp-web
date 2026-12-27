import type { Event } from 'nostr-tools/pure'
import { MAX_RELAYS_PER_USER } from '../constants'

const HEX_64_RE = /^[0-9a-f]{64}$/i
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const CONTROL_OR_SPACE_RE = /[\s\u0000-\u001f\u007f]/

const COOLDOWN_SCHEDULE_MS = [
  30_000, // 1st consecutive failure: 30s
  120_000, // 2nd consecutive failure: 2m
  600_000, // 3rd+ consecutive failure: 10m
] as const

const EWMA_ALPHA = 0.3
const RATE_LIMIT_PENALTY_WINDOW_MS = 5 * 60_000

export interface CachedRelayList {
  pubkey: string
  read: string[]
  write: string[]
  created_at: number
  fetchedAt: number
}

function isPrivateOrReservedIpv4(host: string): boolean {
  const m = IPV4_RE.exec(host)
  if (!m) return false
  const a = Number(m[1])
  const b = Number(m[2])
  const c = Number(m[3])
  const d = Number(m[4])
  if (a > 255 || b > 255 || c > 255 || d > 255) return true

  if (a === 0) return true // 0.0.0.0/8
  if (a === 10) return true // 10.0.0.0/8
  if (a === 127) return true // 127.0.0.0/8
  if (a === 169 && b === 254) return true // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10
  if (a >= 224) return true // multicast / reserved
  return false
}

function isPrivateOrReservedIpv6(rawHost: string): boolean {
  const host =
    rawHost.startsWith('[') && rawHost.endsWith(']')
      ? rawHost.slice(1, -1).toLowerCase()
      : rawHost.toLowerCase()

  if (!host.includes(':')) return false

  if (host === '::' || host === '::1') return true
  if (host.startsWith('::ffff:')) return true
  if (host.startsWith('fc') || host.startsWith('fd')) return true
  if (
    host.startsWith('fe8') ||
    host.startsWith('fe9') ||
    host.startsWith('fea') ||
    host.startsWith('feb')
  ) {
    return true
  }
  if (host.startsWith('ff')) return true
  return false
}

/**
 * Strict SSRF-safe NIP-65 relay URL sanitizer.
 * Allows only public `wss://` endpoints with no embedded credentials, query strings, or fragments.
 */
export function sanitizeOutboxRelayUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 256 || CONTROL_OR_SPACE_RE.test(trimmed)) {
    return null
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'wss:') return null
  if (parsed.username || parsed.password) return null
  if (parsed.search || parsed.hash) return null

  const hostname = parsed.hostname.toLowerCase()
  if (!hostname) return null

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home.arpa')
  ) {
    return null
  }

  if (isPrivateOrReservedIpv6(hostname)) return null
  if (isPrivateOrReservedIpv4(hostname)) return null

  // Reject single-label intranet hostnames
  if (!hostname.includes('.') && !hostname.includes(':')) {
    return null
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '')
  const portSegment = parsed.port && parsed.port !== '443' ? `:${parsed.port}` : ''
  return `wss://${hostname}${portSegment}${normalizedPath}`
}

/**
 * Parses and sanitizes a NIP-65 kind: 10002 event, enforcing MAX_RELAYS_PER_USER per direction.
 */
export function parseNip65RelayListEvent(
  ev: Event,
  fetchedAt = Date.now(),
): CachedRelayList | null {
  if (!ev || ev.kind !== 10002 || !HEX_64_RE.test(ev.pubkey)) {
    return null
  }

  const readSet = new Set<string>()
  const writeSet = new Set<string>()

  for (const tag of ev.tags) {
    if (tag[0] !== 'r' || typeof tag[1] !== 'string') continue
    const clean = sanitizeOutboxRelayUrl(tag[1])
    if (!clean) continue

    const marker = typeof tag[2] === 'string' ? tag[2].trim().toLowerCase() : ''
    if ((!marker || marker === 'read') && readSet.size < MAX_RELAYS_PER_USER) {
      readSet.add(clean)
    }
    if ((!marker || marker === 'write') && writeSet.size < MAX_RELAYS_PER_USER) {
      writeSet.add(clean)
    }
    if (readSet.size >= MAX_RELAYS_PER_USER && writeSet.size >= MAX_RELAYS_PER_USER) {
      break
    }
  }

  return {
    pubkey: ev.pubkey.toLowerCase(),
    read: Array.from(readSet),
    write: Array.from(writeSet),
    created_at: ev.created_at,
    fetchedAt,
  }
}

export interface RelayNip11Summary {
  name?: string
  software?: string
  authRequired: boolean
  paymentRequired: boolean
  restrictedWrites: boolean
  minPowDifficulty?: number
}

interface RelayHealthEntry {
  ewmaLatencyMs: number | null
  consecutiveFailures: number
  cooldownUntil: number
  lastRateLimitedAt: number
  lastCheckedAt: number | null
  lastError: string | null
  nip11: RelayNip11Summary | null
}

export interface RelayHealthSnapshot {
  url: string
  ewmaLatencyMs: number | null
  consecutiveFailures: number
  cooldownUntil: number
  lastRateLimitedAt: number
  lastCheckedAt: number | null
  lastError: string | null
  nip11: RelayNip11Summary | null
  inCooldown: boolean
  weight: number
}

export type RelayHealthTier =
  | 'fast'
  | 'ok'
  | 'slow'
  | 'degraded'
  | 'down'
  | 'checking'
  | 'idle'

export interface RelayHealthRating {
  tier: RelayHealthTier
  label: string
  score: number | null
  latencyLabel: string | null
  flags: string[]
  tooltip: string
}

const METADATA_ONLY_HOSTS = new Set(['purplepag.es'])

export function isMetadataOnlyRelayUrl(rawUrl: string): boolean {
  const key = sanitizeOutboxRelayUrl(rawUrl)
  if (!key) return false
  try {
    return METADATA_ONLY_HOSTS.has(new URL(key).hostname.toLowerCase())
  } catch {
    return false
  }
}

export function formatRelayLatency(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null
  if (ms >= 1000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.round(ms)}ms`
}

/**
 * Classifies a relay's live health from WebSocket status + local EWMA/failure/NIP-11 telemetry.
 * Pure and side-effect-free for Settings & DM relay rows.
 */
export function classifyRelayHealth(
  rawUrl: string,
  status: string | undefined,
  snapshot: RelayHealthSnapshot | null,
  now = Date.now(),
): RelayHealthRating {
  const flags: string[] = []
  if (isMetadataOnlyRelayUrl(rawUrl)) flags.push('Meta')
  const nip11 = snapshot?.nip11 ?? null
  if (nip11?.authRequired) flags.push('AUTH')
  if (nip11?.paymentRequired) flags.push('Paid')
  if (nip11?.minPowDifficulty && nip11.minPowDifficulty > 0) {
    flags.push(`PoW ${nip11.minPowDifficulty}`)
  } else if (nip11?.restrictedWrites) {
    flags.push('RO')
  }

  const parts: string[] = []
  const latencyLabel = formatRelayLatency(snapshot?.ewmaLatencyMs)
  const isRateLimited = Boolean(
    snapshot &&
      snapshot.lastRateLimitedAt > 0 &&
      now - snapshot.lastRateLimitedAt < RATE_LIMIT_PENALTY_WINDOW_MS,
  )

  let tier: RelayHealthTier = 'idle'
  let label = 'Idle'
  let score: number | null = null

  if (status === 'connecting') {
    tier = 'checking'
    label = 'Connecting'
    parts.push('Status: Connecting')
  } else if (snapshot?.inCooldown) {
    tier = 'down'
    label = 'Cooldown'
    score = 0
    const remainSec = Math.max(1, Math.ceil((snapshot.cooldownUntil - now) / 1000))
    parts.push(`Status: Cooldown (${remainSec}s left)`)
  } else if (
    status === 'error' ||
    (snapshot && snapshot.consecutiveFailures > 0 && status !== 'connected')
  ) {
    tier = 'down'
    label = 'Down'
    score = 0
    parts.push('Status: Unreachable')
  } else if (
    status === 'connected' ||
    (snapshot && snapshot.lastCheckedAt !== null && snapshot.consecutiveFailures === 0)
  ) {
    score = Math.round((snapshot?.weight ?? 0.9) * 100)
    if (isRateLimited) {
      tier = 'degraded'
      label = 'Limited'
      parts.push('Status: Rate-limited')
    } else if (snapshot?.ewmaLatencyMs !== null && snapshot?.ewmaLatencyMs !== undefined) {
      if (snapshot.ewmaLatencyMs <= 400) {
        tier = 'fast'
        label = 'Fast'
        parts.push('Status: Healthy (Fast)')
      } else if (snapshot.ewmaLatencyMs <= 1_200) {
        tier = 'ok'
        label = 'OK'
        parts.push('Status: Healthy')
      } else {
        tier = 'slow'
        label = 'Slow'
        parts.push('Status: High latency')
      }
    } else {
      tier = 'ok'
      label = 'OK'
      parts.push('Status: Connected')
    }
  } else {
    tier = 'idle'
    label = 'Idle'
    parts.push('Status: Not checked yet')
  }

  if (score !== null) parts.push(`Score: ${score}/100`)
  if (latencyLabel) parts.push(`EOSE RTT: ${latencyLabel}`)
  if (snapshot?.consecutiveFailures) {
    parts.push(`Failures: ${snapshot.consecutiveFailures}`)
  }
  if (snapshot?.lastError && tier === 'down') {
    parts.push(`Last error: ${snapshot.lastError}`)
  }
  if (nip11?.software) {
    parts.push(`Software: ${nip11.software}`)
  }
  if (flags.length > 0) {
    parts.push(`Flags: ${flags.join(', ')}`)
  }

  const displayLatency =
    tier === 'down'
      ? snapshot?.lastError === 'timeout'
        ? 'timeout'
        : null
      : latencyLabel

  return {
    tier,
    label,
    score,
    latencyLabel: displayLatency,
    flags,
    tooltip: parts.join(' · '),
  }
}

/**
 * Per-relay health circuit breaker and rolling latency scorer for outbox routing.
 */
export class RelayHealthTracker {
  private readonly entries = new Map<string, RelayHealthEntry>()
  private readonly listeners = new Set<() => void>()

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try {
        fn()
      } catch {
        // ignore listener errors
      }
    }
  }

  private getOrCreate(rawUrl: string): RelayHealthEntry | null {
    const key = sanitizeOutboxRelayUrl(rawUrl)
    if (!key) return null
    let entry = this.entries.get(key)
    if (!entry) {
      entry = {
        ewmaLatencyMs: null,
        consecutiveFailures: 0,
        cooldownUntil: 0,
        lastRateLimitedAt: 0,
        lastCheckedAt: null,
        lastError: null,
        nip11: null,
      }
      this.entries.set(key, entry)
    }
    return entry
  }

  recordSuccess(url: string, eoseLatencyMs?: number, now = Date.now()): void {
    const entry = this.getOrCreate(url)
    if (!entry) return
    entry.consecutiveFailures = 0
    entry.cooldownUntil = 0
    entry.lastCheckedAt = now
    entry.lastError = null

    if (typeof eoseLatencyMs === 'number' && Number.isFinite(eoseLatencyMs) && eoseLatencyMs >= 0) {
      entry.ewmaLatencyMs =
        entry.ewmaLatencyMs === null
          ? eoseLatencyMs
          : entry.ewmaLatencyMs * (1 - EWMA_ALPHA) + eoseLatencyMs * EWMA_ALPHA
    }
    this.emit()
  }

  recordFailure(url: string, now = Date.now(), reason?: string): void {
    const entry = this.getOrCreate(url)
    if (!entry) return
    entry.consecutiveFailures++
    entry.lastCheckedAt = now
    if (reason) entry.lastError = reason.slice(0, 80)
    const idx = Math.min(entry.consecutiveFailures - 1, COOLDOWN_SCHEDULE_MS.length - 1)
    entry.cooldownUntil = now + COOLDOWN_SCHEDULE_MS[idx]
    this.emit()
  }

  recordRateLimit(url: string, now = Date.now()): void {
    const entry = this.getOrCreate(url)
    if (!entry) return
    entry.lastRateLimitedAt = now
    entry.lastCheckedAt = now
    entry.lastError = 'rate-limited'
    entry.cooldownUntil = Math.max(entry.cooldownUntil, now + COOLDOWN_SCHEDULE_MS[0])
    this.emit()
  }

  recordNip11(url: string, summary: RelayNip11Summary): void {
    const entry = this.getOrCreate(url)
    if (!entry) return
    entry.nip11 = {
      ...(summary.name ? { name: summary.name.slice(0, 80) } : {}),
      ...(summary.software ? { software: summary.software.slice(0, 80) } : {}),
      authRequired: Boolean(summary.authRequired),
      paymentRequired: Boolean(summary.paymentRequired),
      restrictedWrites: Boolean(summary.restrictedWrites),
      ...(typeof summary.minPowDifficulty === 'number' && summary.minPowDifficulty > 0
        ? { minPowDifficulty: Math.min(64, Math.floor(summary.minPowDifficulty)) }
        : {}),
    }
    this.emit()
  }

  isInCooldown(url: string, now = Date.now()): boolean {
    const key = sanitizeOutboxRelayUrl(url)
    if (!key) return true
    const entry = this.entries.get(key)
    return Boolean(entry && entry.cooldownUntil > now)
  }

  getHealthWeight(url: string, now = Date.now()): number {
    const key = sanitizeOutboxRelayUrl(url)
    if (!key) return 0

    const entry = this.entries.get(key)
    if (!entry) return 0.9
    if (entry.cooldownUntil > now) return 0

    let weight = 1.0

    if (entry.ewmaLatencyMs !== null) {
      if (entry.ewmaLatencyMs <= 250) {
        weight = 1.0
      } else if (entry.ewmaLatencyMs >= 2_500) {
        weight = 0.35
      } else {
        const ratio = (entry.ewmaLatencyMs - 250) / (2_500 - 250)
        weight = 1.0 - ratio * 0.65
      }
    }

    if (entry.lastRateLimitedAt > 0 && now - entry.lastRateLimitedAt < RATE_LIMIT_PENALTY_WINDOW_MS) {
      weight *= 0.5
    }

    return Math.max(0.1, Math.min(1.0, Number(weight.toFixed(3))))
  }

  getSnapshot(url: string, now = Date.now()): RelayHealthSnapshot | null {
    const key = sanitizeOutboxRelayUrl(url)
    if (!key) return null
    const entry = this.entries.get(key)
    if (!entry) return null
    return {
      url: key,
      ewmaLatencyMs: entry.ewmaLatencyMs,
      consecutiveFailures: entry.consecutiveFailures,
      cooldownUntil: entry.cooldownUntil,
      lastRateLimitedAt: entry.lastRateLimitedAt,
      lastCheckedAt: entry.lastCheckedAt,
      lastError: entry.lastError,
      nip11: entry.nip11 ? { ...entry.nip11 } : null,
      inCooldown: entry.cooldownUntil > now,
      weight: this.getHealthWeight(key, now),
    }
  }

  clear(): void {
    this.entries.clear()
    this.emit()
  }
}

export const relayHealth = new RelayHealthTracker()
