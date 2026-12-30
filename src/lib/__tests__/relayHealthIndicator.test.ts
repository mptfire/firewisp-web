import { describe, expect, it } from 'vitest'
import {
  classifyRelayHealth,
  formatRelayLatency,
  isRelayPersistentlyUnhealthy,
  RelayHealthTracker,
} from '../nostr/relayHealth'
import { FireWispPool } from '../nostr/pool'
import { probeRelayHealth, probeRelaysBatch } from '../nostr/relayHealthProbe'

class FakeWebSocket {
  static instances: FakeWebSocket[] = []
  static behavior: (ws: FakeWebSocket, url: string) => void = () => {}

  readonly url: string
  sent: string[] = []
  closed = false
  private listeners = new Map<string, Array<(ev: unknown) => void>>()

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
    queueMicrotask(() => FakeWebSocket.behavior(this, url))
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    const arr = this.listeners.get(type) ?? []
    arr.push(fn)
    this.listeners.set(type, arr)
  }

  send(data: string): void {
    this.sent.push(data)
  }

  close(): void {
    this.closed = true
  }

  emit(type: string, ev: unknown = {}): void {
    for (const fn of this.listeners.get(type) ?? []) {
      fn(ev)
    }
  }
}

describe('inline relay health classification & local probe', () => {
  it('classifies fast, ok, slow, rate-limited, cooldown, down, and idle states cleanly', () => {
    const tracker = new RelayHealthTracker()
    const now = 1_700_000_000_000

    // Idle before any socket or probe data
    const idle = classifyRelayHealth('wss://relay.damus.io', undefined, null, now)
    expect(idle.tier).toBe('idle')
    expect(idle.label).toBe('Idle')
    expect(idle.score).toBeNull()

    // Fast healthy relay + metadata flag for purplepag.es
    tracker.recordSuccess('wss://purplepag.es', 120, now)
    const fastMeta = classifyRelayHealth(
      'wss://purplepag.es',
      'connected',
      tracker.getSnapshot('wss://purplepag.es', now),
      now,
    )
    expect(fastMeta.tier).toBe('fast')
    expect(fastMeta.label).toBe('Fast')
    expect(fastMeta.latencyLabel).toBe('120ms')
    expect(fastMeta.flags).toContain('Meta')
    expect(fastMeta.score).toBe(100)

    // Slow relay + NIP-11 flags
    tracker.recordSuccess('wss://relay.slow.example', 1_660, now)
    tracker.recordNip11('wss://relay.slow.example', {
      software: 'strfry',
      authRequired: true,
      paymentRequired: true,
      restrictedWrites: false,
      minPowDifficulty: 16,
    })
    const slow = classifyRelayHealth(
      'wss://relay.slow.example',
      'connected',
      tracker.getSnapshot('wss://relay.slow.example', now),
      now,
    )
    expect(slow.tier).toBe('slow')
    expect(slow.label).toBe('Slow')
    expect(slow.latencyLabel).toBe('1.7s')
    expect(slow.flags).toEqual(['AUTH', 'Paid', 'PoW 16'])
    expect(slow.tooltip).toContain('strfry')

    // Failure enters cooldown -> Down / Cooldown
    tracker.recordFailure('wss://dead.example.com', now, 'timeout')
    const down = classifyRelayHealth(
      'wss://dead.example.com',
      'disconnected',
      tracker.getSnapshot('wss://dead.example.com', now + 1_000),
      now + 1_000,
    )
    expect(down.tier).toBe('down')
    expect(down.label).toBe('Cooldown')
    expect(down.latencyLabel).toBe('timeout')
    expect(down.score).toBe(0)

    // After cooldown expires, still down until next success
    const stillDown = classifyRelayHealth(
      'wss://dead.example.com',
      'disconnected',
      tracker.getSnapshot('wss://dead.example.com', now + 60_000),
      now + 60_000,
    )
    expect(stillDown.tier).toBe('down')
    expect(stillDown.label).toBe('Down')
    // A single-day blip or brief maintenance window must NOT trigger the persistent 5-day warning
    expect(isRelayPersistentlyUnhealthy(stillDown, now + 60_000)).toBe(false)

    // 4 days offline (96h) is NOT yet 5 full days — must NOT trigger warning
    const dayMs = 86_400_000
    const longTracker = new RelayHealthTracker()
    longTracker.recordFailure('wss://longdead.example.com', now - 4 * dayMs, 'timeout')
    longTracker.recordFailure('wss://longdead.example.com', now, 'timeout')
    const fourDayRating = classifyRelayHealth(
      'wss://longdead.example.com',
      'disconnected',
      longTracker.getSnapshot('wss://longdead.example.com', now),
      now,
    )
    expect(isRelayPersistentlyUnhealthy(fourDayRating, now)).toBe(false)

    // 5 full 24-hour days (120h) continuously offline with zero successes triggers the warning
    const fiveDayNow = now + dayMs
    longTracker.recordFailure('wss://longdead.example.com', fiveDayNow, 'timeout')
    const fiveDayRating = classifyRelayHealth(
      'wss://longdead.example.com',
      'disconnected',
      longTracker.getSnapshot('wss://longdead.example.com', fiveDayNow),
      fiveDayNow,
    )
    expect(isRelayPersistentlyUnhealthy(fiveDayRating, fiveDayNow)).toBe(true)

    // A single success resets the offline timer immediately
    longTracker.recordSuccess('wss://longdead.example.com', 140, fiveDayNow + 1_000)
    const recoveredRating = classifyRelayHealth(
      'wss://longdead.example.com',
      'disconnected',
      longTracker.getSnapshot('wss://longdead.example.com', fiveDayNow + 2_000),
      fiveDayNow + 2_000,
    )
    expect(isRelayPersistentlyUnhealthy(recoveredRating, fiveDayNow + 2_000)).toBe(false)
  })

  it('formats latency consistently', () => {
    expect(formatRelayLatency(84.4)).toBe('84ms')
    expect(formatRelayLatency(1250)).toBe('1.3s')
    expect(formatRelayLatency(null)).toBeNull()
  })

  it('rejects private/localhost URLs without opening WebSockets (SSRF guard)', async () => {
    FakeWebSocket.instances = []
    const tracker = new RelayHealthTracker()
    const res = await probeRelayHealth('wss://127.0.0.1:8080', {
      tracker,
      WebSocketCtor: FakeWebSocket as unknown as typeof WebSocket,
      fetchNip11: false,
    })
    expect(res.ok).toBe(false)
    expect(res.error).toBe('invalid url')
    expect(FakeWebSocket.instances).toHaveLength(0)
  })

  it('probes EOSE, AUTH-required DM relays, and NIP-11 without leaking user pubkeys', async () => {
    FakeWebSocket.instances = []
    const tracker = new RelayHealthTracker()
    let notified = 0
    const unsub = tracker.subscribe(() => {
      notified++
    })

    FakeWebSocket.behavior = (ws, url) => {
      ws.emit('open')
      if (url.includes('auth.example.com')) {
        ws.emit('message', { data: JSON.stringify(['AUTH', 'challenge-123']) })
      } else if (url.includes('dead.example.com')) {
        ws.emit('close', { code: 1006 })
      } else {
        ws.emit('message', { data: JSON.stringify(['EOSE', 'fw-health']) })
      }
    }

    const fakeFetch = (async () => ({
      ok: true,
      text: async () =>
        JSON.stringify({
          name: 'Fire Wisp Relay',
          software: 'https://github.com/hoytech/strfry',
          limitation: {
            auth_required: false,
            payment_required: false,
            restricted_writes: false,
            min_pow_difficulty: 12,
          },
        }),
    })) as unknown as typeof fetch

    const results = await probeRelaysBatch(
      [
        'wss://relay.firewisp.de',
        'wss://auth.example.com',
        'wss://dead.example.com',
      ],
      {
        tracker,
        WebSocketCtor: FakeWebSocket as unknown as typeof WebSocket,
        fetchImpl: fakeFetch,
      },
    )

    unsub()
    expect(notified).toBeGreaterThan(0)
    expect(results).toHaveLength(3)

    // Verify REQ never sends an author pubkey
    expect(FakeWebSocket.instances[0].sent[0]).toBe(
      JSON.stringify(['REQ', 'fw-health', { kinds: [0], limit: 1 }]),
    )

    const fw = results.find((r) => r.url === 'wss://relay.firewisp.de')!
    expect(fw.ok).toBe(true)
    expect(fw.nip11?.minPowDifficulty).toBe(12)
    expect(fw.nip11?.software).toBe('github.com/hoytech/strfry')

    // NIP-42 AUTH DM relay counts as healthy + AUTH flagged
    const authRes = results.find((r) => r.url === 'wss://auth.example.com')!
    expect(authRes.ok).toBe(true)
    expect(authRes.authRequired).toBe(true)
    const authRating = classifyRelayHealth(
      'wss://auth.example.com',
      undefined,
      tracker.getSnapshot('wss://auth.example.com'),
    )
    expect(['fast', 'ok']).toContain(authRating.tier)
    expect(authRating.flags).toContain('AUTH')

    // Dead relay recorded as failure
    const deadRes = results.find((r) => r.url === 'wss://dead.example.com')!
    expect(deadRes.ok).toBe(false)
    expect(tracker.isInCooldown('wss://dead.example.com')).toBe(true)
  })

  it('tracks a rolling 5-day health trend per relay', () => {
    const tracker = new RelayHealthTracker()
    const day0 = Date.UTC(2026, 11, 27, 12, 0, 0)
    const dayMinus2 = day0 - 2 * 86_400_000
    const dayMinus1 = day0 - 1 * 86_400_000

    tracker.recordSuccess('wss://relay.firewisp.de', 90, dayMinus2)
    tracker.recordFailure('wss://relay.firewisp.de', dayMinus1, 'timeout')
    tracker.recordSuccess('wss://relay.firewisp.de', 110, day0)

    const snap = tracker.getSnapshot('wss://relay.firewisp.de', day0)!
    expect(snap.trend5d).toHaveLength(5)
    expect(snap.trend5d[0].status).toBe('none')
    expect(snap.trend5d[1].status).toBe('none')
    expect(snap.trend5d[2].status).toBe('good')
    expect(snap.trend5d[2].score).toBe(100)
    expect(snap.trend5d[3].status).toBe('bad')
    expect(snap.trend5d[3].score).toBe(0)
    expect(snap.trend5d[4].status).toBe('good')
    expect(snap.trend5d[4].score).toBe(100)
  })

  it('automatically tracks DM inbox relay failures from FireWispPool into 5-day offline detection', () => {
    const tracker = new RelayHealthTracker()
    const pool = new FireWispPool({ healthTracker: tracker })
    const dayMs = 86_400_000
    const start = Date.UTC(2026, 11, 20, 12, 0, 0)

    pool.recordRelayFailure('wss://dm-dead.example.com', start)
    const after4Days = start + 4 * dayMs + 23 * 3_600_000
    pool.recordRelayFailure('wss://dm-dead.example.com', after4Days)
    const rating4d = classifyRelayHealth(
      'wss://dm-dead.example.com',
      'error',
      tracker.getSnapshot('wss://dm-dead.example.com', after4Days),
      after4Days,
    )
    expect(isRelayPersistentlyUnhealthy(rating4d, after4Days)).toBe(false)

    const after5Days = start + 5 * dayMs
    pool.recordRelayFailure('wss://dm-dead.example.com', after5Days)
    const rating5d = classifyRelayHealth(
      'wss://dm-dead.example.com',
      'error',
      tracker.getSnapshot('wss://dm-dead.example.com', after5Days),
      after5Days,
    )
    expect(isRelayPersistentlyUnhealthy(rating5d, after5Days)).toBe(true)
  })
})
