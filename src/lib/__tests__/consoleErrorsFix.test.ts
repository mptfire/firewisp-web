import { describe, expect, it } from 'vitest'
import { extractBlossomSha256, isBlossomHexUrl, parseNoteContent } from '../nostr/content'
import { FireWispPool } from '../nostr/pool'

const HEX64_TX = 'cbd98c20dba982509570310d93802d04532d901958f9e95f736488bfc59bc09d'
const HEX64_BLOB = '4e43f1de254cef32aebb3ef977cfbbf80ea3c5f665a9774e4fe34d454d3cdd3e'

describe('isBlossomHexUrl & extractBlossomSha256 explorer exclusions', () => {
  it('rejects Bitcoin explorers, git commits, and Nostr viewer URLs ending in 64 hex chars', () => {
    const nonBlossom = [
      `https://mutinynet.com/tx/${HEX64_TX}`,
      `https://mempool.space/block/${HEX64_TX}`,
      `https://mempool.space/testnet4/tx/${HEX64_TX}`,
      `https://github.com/bitcoin/bitcoin/commit/${HEX64_TX}`,
      `https://example.org/tx/${HEX64_TX}`,
      `https://example.org/events/${HEX64_TX}`,
      `https://primal.net/e/${HEX64_TX}`,
      `https://njump.me/${HEX64_TX}`,
    ]
    for (const url of nonBlossom) {
      expect(isBlossomHexUrl(url)).toBe(false)
      expect(extractBlossomSha256(url)).toBeNull()
    }
  })

  it('accepts genuine extensionless Blossom hosts and neutral media paths', () => {
    const validBlossom = [
      `https://blossom.primal.net/${HEX64_BLOB}`,
      `https://blossom.mypathtofire.de/${HEX64_BLOB}`,
      `https://cdn.example.com/media/${HEX64_BLOB}`,
      `https://cdn.example.com/${HEX64_BLOB}?xs=foo`,
    ]
    for (const url of validBlossom) {
      expect(isBlossomHexUrl(url)).toBe(true)
      expect(extractBlossomSha256(url)).toBe(HEX64_BLOB)
    }
  })

  it('leaves non-Blossom /tx/ links as normal link segments without attaching imeta SHA-256 guesses', () => {
    const txUrl = `https://mutinynet.com/tx/${HEX64_TX}`
    const parsed = parseNoteContent({
      content: `Check tx ${txUrl}`,
      tags: [],
    })
    expect(parsed.media).toHaveLength(0)
    expect(parsed.segments.some((s) => s.type === 'link' && s.url === txUrl)).toBe(true)
  })
})

describe('FireWispPool per-relay failure backoff', () => {
  it('escalates cooldown 30s -> 60s -> 120s and resets cleanly on clearRelayCooldown', () => {
    const pool = new FireWispPool({
      subscribeRelayImpl: async () => ({ close: () => {} }),
    })
    const relay = 'wss://relay.damus.io'
    const t0 = 1_750_000_000_000

    expect(pool.isRelayCoolingDown(relay, t0)).toBe(false)

    // Failure 1: 30s cooldown
    pool.recordRelayFailure(relay, t0)
    expect(pool.isRelayCoolingDown(relay, t0 + 1_000)).toBe(true)
    expect(pool.isRelayCoolingDown(relay, t0 + 29_999)).toBe(true)
    expect(pool.isRelayCoolingDown(relay, t0 + 30_000)).toBe(false)

    // Failure 2: 60s cooldown
    const t1 = t0 + 30_000
    pool.recordRelayFailure(relay, t1)
    expect(pool.isRelayCoolingDown(relay, t1 + 59_999)).toBe(true)
    expect(pool.isRelayCoolingDown(relay, t1 + 60_000)).toBe(false)

    // Failure 3: capped 120s cooldown
    const t2 = t1 + 60_000
    pool.recordRelayFailure(relay, t2)
    expect(pool.isRelayCoolingDown(relay, t2 + 119_999)).toBe(true)
    expect(pool.isRelayCoolingDown(relay, t2 + 120_000)).toBe(false)

    // Reset on recovery / network online event
    pool.recordRelayFailure(relay, t2 + 120_000)
    expect(pool.isRelayCoolingDown(relay, t2 + 121_000)).toBe(true)
    pool.clearRelayCooldown(relay)
    expect(pool.isRelayCoolingDown(relay, t2 + 121_000)).toBe(false)
  })
})
