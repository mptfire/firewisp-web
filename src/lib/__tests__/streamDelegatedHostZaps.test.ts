// @vitest-environment jsdom
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLiveActivity } from '../nostr/nip53'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { clearStreamZapTotalsSeenForTests, useLiveStore } from '../store/useLiveStore'

/**
 * Regression (live bug 2026-12-20, zap.stream / streamstr.net): the kind:30311 activity is authored
 * by a service account (`streamstr`) with the real host in a `p … host` tag → streamerPubkey.
 * Zaps pay the host, so receipts carry p = host. The verifier must bind expectedRecipientPubkey to
 * the stream's declared host (streamerPubkey) — not the activity/aTag author — otherwise every zap
 * on such a stream is dropped from Top Zappers and chat alerts.
 */

const SERVICE_SK = generateSecretKey()
const HOST_SK = generateSecretKey()
const HOST_PK = getPublicKey(HOST_SK)
const SENDER_SK = generateSecretKey()
const PROVIDER_SK = generateSecretKey()

function serviceActivityEvent(dTag = 'grind-stream'): Event {
  return finalizeEvent(
    {
      kind: 30311,
      created_at: 1_790_000_000,
      content: '',
      tags: [
        ['d', dTag],
        ['status', 'live'],
        ['title', 'The Sunday Grind'],
        ['streaming', 'https://streamstr.net/x/h'],
        ['p', HOST_PK, '', 'host'],
      ],
    },
    SERVICE_SK,
  )
}

function hostZapReceipt(aTag: string, amountMsats = 21_000): Event {
  const inner = finalizeEvent(
    {
      kind: 9734,
      created_at: 1_790_000_010,
      content: 'GrinderZap',
      tags: [
        ['amount', String(amountMsats)],
        ['p', HOST_PK],
        ['a', aTag],
      ],
    },
    SENDER_SK,
  )
  const desc = JSON.stringify(inner)
  const descHash = bytesToHex(sha256(new TextEncoder().encode(desc)))
  return finalizeEvent(
    {
      kind: 9735,
      created_at: 1_790_000_011,
      tags: [
        ['p', HOST_PK],
        ['a', aTag],
        ['bolt11', encodeBolt11ForTests({ amountMsats, descriptionHash: descHash })],
        ['description', desc],
      ],
      content: '',
    },
    PROVIDER_SK,
  )
}

afterEach(() => {
  clearStreamZapTotalsSeenForTests()
  useLiveStore.setState({
    focusedChatATag: null,
    currentChatMessages: [],
    streamZapTotal: 0,
    streamZappers: {},
    liveStreams: {},
    activeATag: null,
    activeActivity: null,
  })
})

describe('delegated-host live streams (streamstr.net / zap.stream) count host-paid zaps', () => {
  it('parseLiveActivity derives streamerPubkey from the p…host tag', () => {
    const activity = parseLiveActivity(serviceActivityEvent())
    expect(activity?.hostPubkey).toBe(getPublicKey(SERVICE_SK))
    expect(activity?.streamerPubkey).toBe(HOST_PK)
  })

  it('ingestLiveZapEvents binds the receipt to the declared host (not the service author)', () => {
    const ev = serviceActivityEvent()
    const activity = parseLiveActivity(ev)!
    const aTag = `30311:${activity.hostPubkey}:${activity.dTag}`
    useLiveStore.setState({
      focusedChatATag: aTag,
      currentChatMessages: [],
      streamZapTotal: 0,
      streamZappers: {},
      liveStreams: {
        [aTag]: { activity, aTagValue: aTag, chatters: [], lastChatAt: 0 },
      },
    })
    useLiveStore.getState().ingestLiveZapEvents(aTag, [hostZapReceipt(aTag)])
    expect(useLiveStore.getState().streamZapTotal).toBe(21)
    const zappers = useLiveStore.getState().streamZappers
    expect(Object.keys(zappers)).toContain(getPublicKey(SENDER_SK))
  })
})
