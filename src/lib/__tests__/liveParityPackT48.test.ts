import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { sha256 } from '@noble/hashes/sha256'
import {
  buildLiveATag,
  buildLiveRaidEventTemplate,
  KIND_LIVE_ACTIVITY,
  KIND_LIVE_CLIP,
  KIND_LIVE_RAID,
  parseLiveActivity,
  parseLiveClip,
  parseLiveRaid,
} from '../nostr/nip53'
import {
  KIND_ZAP_GOAL,
  parseZapGoal,
  selectActiveProfileGoal,
  tallyZapGoalReceipts,
} from '../nostr/zapGoals'

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]

function bech32Polymod(values: number[]): number {
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk ^= BECH32_GEN[i]
    }
  }
  return chk >>> 0
}

function bech32Checksum(hrp: string, data: number[]): number[] {
  const exp: number[] = []
  for (let i = 0; i < hrp.length; i++) exp.push(hrp.charCodeAt(i) >>> 5)
  exp.push(0)
  for (let i = 0; i < hrp.length; i++) exp.push(hrp.charCodeAt(i) & 31)
  const mod = bech32Polymod([...exp, ...data, 0, 0, 0, 0, 0, 0]) ^ 1
  return Array.from({ length: 6 }, (_, p) => (mod >>> (5 * (5 - p))) & 31)
}

function to5BitWords(bytes: Uint8Array): number[] {
  let acc = 0
  let bits = 0
  const out: number[] = []
  for (const b of bytes) {
    acc = (acc << 8) | b
    bits += 8
    while (bits >= 5) {
      bits -= 5
      out.push((acc >>> bits) & 31)
    }
  }
  if (bits > 0) out.push((acc << (5 - bits)) & 31)
  return out
}

function makeTestBolt11(sats: number, descriptionJson: string, timestamp = 1_760_000_000): string {
  const hrp = `lnbc${sats * 10}n`
  const tsWords = Array.from({ length: 7 }, (_, i) => Math.floor(timestamp / 32 ** (6 - i)) & 31)
  const descHashWords = to5BitWords(sha256(new TextEncoder().encode(descriptionJson)))
  const tag23 = [23, descHashWords.length >>> 5, descHashWords.length & 31, ...descHashWords]
  const sigBytes = new Uint8Array(65)
  sigBytes[0] = 0x11
  sigBytes[64] = 0
  const sigWords = to5BitWords(sigBytes)
  const payload = [...tsWords, ...tag23, ...sigWords]
  const checksum = bech32Checksum(hrp, payload)
  return `${hrp}1${[...payload, ...checksum].map((w) => BECH32_CHARSET[w]).join('')}`
}

function makeSignedZapReceipt(params: {
  senderSk: Uint8Array
  providerSk: Uint8Array
  recipientPubkey: string
  goalEventId: string
  sats: number
  createdAt: number
}): Event {
  const zapReq = finalizeEvent(
    {
      kind: 9734,
      created_at: params.createdAt,
      tags: [
        ['p', params.recipientPubkey],
        ['e', params.goalEventId],
        ['amount', String(params.sats * 1000)],
        ['relays', 'wss://relay.firewisp.de'],
      ],
      content: 'Goal boost',
    },
    params.senderSk,
  )
  const desc = JSON.stringify(zapReq)
  const bolt11 = makeTestBolt11(params.sats, desc, params.createdAt)
  return finalizeEvent(
    {
      kind: 9735,
      created_at: params.createdAt,
      tags: [
        ['p', params.recipientPubkey],
        ['e', params.goalEventId],
        ['bolt11', bolt11],
        ['description', desc],
      ],
      content: '',
    },
    params.providerSk,
  )
}

describe('T48 — NIP-53 Raids (kind: 1312)', () => {
  const hostPk = 'a'.repeat(64)
  const streamerPk = 'b'.repeat(64)
  const targetHostPk = 'c'.repeat(64)
  const attackerPk = 'd'.repeat(64)
  const sourceATag = buildLiveATag(hostPk, 'main-stream')
  const targetATag = buildLiveATag(targetHostPk, 'raid-target')
  const nowSec = 1_760_000_500

  it('allows auto-raid when signed by hostPubkey and fresh', () => {
    const ev = {
      id: '1'.repeat(64),
      kind: KIND_LIVE_RAID,
      pubkey: hostPk,
      created_at: nowSec - 5,
      tags: [
        ['a', sourceATag, 'wss://relay.firewisp.de', 'root'],
        ['a', targetATag, 'wss://relay.damus.io', 'mention'],
        ['p', targetHostPk],
      ],
      content: 'Raiding now!',
    }
    const parsed = parseLiveRaid(
      ev,
      { aTag: sourceATag, hostPubkey: hostPk, streamerPubkey: streamerPk },
      { nowSec },
    )
    expect(parsed).not.toBeNull()
    expect(parsed?.direction).toBe('outgoing')
    expect(parsed?.canAutoRaid).toBe(true)
    expect(parsed?.targetATag).toBe(targetATag)
    expect(parsed?.targetNaddr).toMatch(/^naddr1/)
  })

  it('allows auto-raid when signed by streamerPubkey on service-hosted streams', () => {
    const ev = {
      id: '2'.repeat(64),
      kind: KIND_LIVE_RAID,
      pubkey: streamerPk,
      created_at: nowSec - 10,
      tags: [
        ['a', sourceATag, '', 'root'],
        ['a', targetATag, '', 'mention'],
      ],
      content: '',
    }
    const parsed = parseLiveRaid(
      ev,
      { aTag: sourceATag, hostPubkey: hostPk, streamerPubkey: streamerPk },
      { nowSec },
    )
    expect(parsed?.canAutoRaid).toBe(true)
  })

  it('blocks auto-raid when signed by an unauthorized pubkey (anti-hijack invariant)', () => {
    const ev = {
      id: '3'.repeat(64),
      kind: KIND_LIVE_RAID,
      pubkey: attackerPk,
      created_at: nowSec - 2,
      tags: [
        ['a', sourceATag, '', 'root'],
        ['a', targetATag, '', 'mention'],
      ],
      content: 'Hijack attempt',
    }
    const parsed = parseLiveRaid(
      ev,
      { aTag: sourceATag, hostPubkey: hostPk, streamerPubkey: streamerPk },
      { nowSec },
    )
    expect(parsed?.direction).toBe('outgoing')
    expect(parsed?.canAutoRaid).toBe(false)
  })

  it('blocks auto-raid for stale raid events and rejects self-raids', () => {
    const staleEv = {
      id: '4'.repeat(64),
      kind: KIND_LIVE_RAID,
      pubkey: hostPk,
      created_at: nowSec - 300,
      tags: [
        ['a', sourceATag, '', 'root'],
        ['a', targetATag, '', 'mention'],
      ],
      content: '',
    }
    expect(
      parseLiveRaid(staleEv, { aTag: sourceATag, hostPubkey: hostPk }, { nowSec })?.canAutoRaid,
    ).toBe(false)

    const selfEv = {
      ...staleEv,
      created_at: nowSec,
      tags: [
        ['a', sourceATag, '', 'root'],
        ['a', sourceATag, '', 'mention'],
      ],
    }
    expect(parseLiveRaid(selfEv, { aTag: sourceATag, hostPubkey: hostPk }, { nowSec })).toBeNull()
  })

  it('parses incoming raids with direction=incoming and canAutoRaid=false', () => {
    const ev = {
      id: '5'.repeat(64),
      kind: KIND_LIVE_RAID,
      pubkey: hostPk,
      created_at: nowSec - 3,
      tags: [
        ['a', sourceATag, '', 'root'],
        ['a', targetATag, '', 'mention'],
      ],
      content: 'Hello raiders!',
    }
    const parsed = parseLiveRaid(ev, { aTag: targetATag, hostPubkey: targetHostPk }, { nowSec })
    expect(parsed?.direction).toBe('incoming')
    expect(parsed?.canAutoRaid).toBe(false)
  })

  it('builds valid raid event templates and rejects self-raids', () => {
    const tpl = buildLiveRaidEventTemplate({
      sourceATag,
      sourceRelay: 'wss://relay.firewisp.de',
      targetATag,
      targetRelay: 'wss://relay.damus.io',
      targetHostPubkey: targetHostPk,
      message: 'Let us go!',
      createdAt: nowSec,
    })
    expect(tpl.kind).toBe(KIND_LIVE_RAID)
    expect(tpl.tags).toEqual([
      ['a', sourceATag, 'wss://relay.firewisp.de', 'root'],
      ['a', targetATag, 'wss://relay.damus.io', 'mention'],
      ['p', targetHostPk],
    ])
    expect(() =>
      buildLiveRaidEventTemplate({
        sourceATag,
        targetATag: sourceATag,
        targetHostPubkey: hostPk,
      }),
    ).toThrow()
  })
})

describe('T48 — NIP-75 Zap Goals (kind: 9041)', () => {
  const goalAuthorSk = generateSecretKey()
  const goalAuthorPk = getPublicKey(goalAuthorSk)
  const senderSk = generateSecretKey()
  const providerSk = generateSecretKey()
  const otherRecipientSk = generateSecretKey()
  const otherRecipientPk = getPublicKey(otherRecipientSk)
  const goalId = 'e'.repeat(64)
  const nowSec = 1_760_000_500

  it('parses valid kind:9041 goals and rejects invalid amounts', () => {
    const goal = parseZapGoal({
      id: goalId,
      kind: KIND_ZAP_GOAL,
      pubkey: goalAuthorPk,
      created_at: nowSec - 100,
      content: 'New stream microphone',
      tags: [
        ['amount', '100000000'], // 100,000 sats
        ['relays', 'wss://relay.firewisp.de', 'ws://localhost:7777'],
        ['closed_at', String(nowSec + 3600)],
        ['summary', 'Upgrade audio rig'],
      ],
    })
    expect(goal).not.toBeNull()
    expect(goal?.targetSats).toBe(100_000)
    expect(goal?.relays).toEqual(['wss://relay.firewisp.de'])

    expect(
      parseZapGoal({
        id: goalId,
        kind: KIND_ZAP_GOAL,
        pubkey: goalAuthorPk,
        created_at: nowSec,
        content: 'Bad amount',
        tags: [['amount', '0']],
      }),
    ).toBeNull()
  })

  it('extracts optional NIP-75 goal tag on kind:30311 live activities', () => {
    const act = parseLiveActivity({
      id: '9'.repeat(64),
      kind: KIND_LIVE_ACTIVITY,
      pubkey: goalAuthorPk,
      created_at: nowSec,
      tags: [
        ['d', 'show-1'],
        ['title', 'Radio Show'],
        ['status', 'live'],
        ['streaming', 'https://stream.firewisp.de/live.m3u8'],
        ['goal', goalId],
      ],
    })
    expect(act?.goalEventId).toBe(goalId)
  })

  it('tallies verified receipts, enforces recipient + closed_at cutoff, and deduplicates IDs', () => {
    const closedAt = nowSec + 60
    const goal = parseZapGoal({
      id: goalId,
      kind: KIND_ZAP_GOAL,
      pubkey: goalAuthorPk,
      created_at: nowSec - 100,
      content: 'Studio fund',
      tags: [
        ['amount', '5000000'], // 5,000 sats
        ['relays', 'wss://relay.firewisp.de'],
        ['closed_at', String(closedAt)],
      ],
    })!

    const valid1 = makeSignedZapReceipt({
      senderSk,
      providerSk,
      recipientPubkey: goalAuthorPk,
      goalEventId: goalId,
      sats: 2100,
      createdAt: nowSec,
    })
    const valid2 = makeSignedZapReceipt({
      senderSk,
      providerSk,
      recipientPubkey: goalAuthorPk,
      goalEventId: goalId,
      sats: 3000,
      createdAt: nowSec + 10,
    })
    const lateReceipt = makeSignedZapReceipt({
      senderSk,
      providerSk,
      recipientPubkey: goalAuthorPk,
      goalEventId: goalId,
      sats: 9000,
      createdAt: closedAt + 5,
    })
    const wrongRecipient = makeSignedZapReceipt({
      senderSk,
      providerSk,
      recipientPubkey: otherRecipientPk,
      goalEventId: goalId,
      sats: 4000,
      createdAt: nowSec + 15,
    })

    const progress = tallyZapGoalReceipts(
      goal,
      [valid1, valid1, valid2, lateReceipt, wrongRecipient],
      nowSec + 20,
    )
    expect(progress.raisedSats).toBe(5100)
    expect(progress.zapCount).toBe(2)
    expect(progress.progressPct).toBe(100)
    expect(progress.isReached).toBe(true)
    expect(progress.isClosed).toBe(false)
  })

  it('selects newest open goal over newer closed goals', () => {
    const openOlder = parseZapGoal({
      id: '1'.repeat(64),
      kind: KIND_ZAP_GOAL,
      pubkey: goalAuthorPk,
      created_at: nowSec - 500,
      content: 'Open goal',
      tags: [
        ['amount', '100000'],
        ['closed_at', String(nowSec + 500)],
      ],
    })!
    const closedNewer = parseZapGoal({
      id: '2'.repeat(64),
      kind: KIND_ZAP_GOAL,
      pubkey: goalAuthorPk,
      created_at: nowSec - 10,
      content: 'Closed goal',
      tags: [
        ['amount', '100000'],
        ['closed_at', String(nowSec - 5)],
      ],
    })!

    expect(selectActiveProfileGoal([closedNewer, openOlder], nowSec)?.id).toBe(openOlder.id)
    expect(selectActiveProfileGoal([closedNewer], nowSec)?.id).toBe(closedNewer.id)
  })
})

describe('T48 — NIP-53 Stream Clips (kind: 1313)', () => {
  const authorPk = 'f'.repeat(64)
  const parentATag = buildLiveATag(authorPk, 'friday-show')

  it('parses valid HTTPS clip with parent stream naddr', () => {
    const clip = parseLiveClip({
      id: '7'.repeat(64),
      kind: KIND_LIVE_CLIP,
      pubkey: authorPk,
      created_at: 1_760_000_100,
      content: 'Best moment of the night',
      tags: [
        ['r', 'https://blossom.mptfire.de/clip123.mp4'],
        ['title', 'Highlight Reel'],
        ['thumb', 'https://blossom.mptfire.de/thumb123.webp'],
        ['a', parentATag, 'wss://relay.firewisp.de'],
      ],
    })
    expect(clip).not.toBeNull()
    expect(clip?.title).toBe('Highlight Reel')
    expect(clip?.mediaUrl).toBe('https://blossom.mptfire.de/clip123.mp4')
    expect(clip?.thumbUrl).toBe('https://blossom.mptfire.de/thumb123.webp')
    expect(clip?.streamATag).toBe(parentATag)
    expect(clip?.streamNaddr).toMatch(/^naddr1/)
  })

  it('rejects unsafe or private clip media URLs', () => {
    for (const badUrl of [
      'http://blossom.mptfire.de/clip.mp4',
      'javascript:alert(1)',
      'https://127.0.0.1/clip.mp4',
      'https://192.168.1.50/clip.mp4',
    ]) {
      const clip = parseLiveClip({
        id: '8'.repeat(64),
        kind: KIND_LIVE_CLIP,
        pubkey: authorPk,
        created_at: 1_760_000_100,
        content: '',
        tags: [['r', badUrl]],
      })
      expect(clip).toBeNull()
    }
  })
})
