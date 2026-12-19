// @vitest-environment jsdom
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { afterEach, describe, expect, it } from 'vitest'
import { verifyZapReceiptEnvelope } from '../nostr/nip57'
import { parseLiveZapReceipt } from '../nostr/zapsFeed'
import { useNostrStore } from '../store/useNostrStore'
import { clearStreamZapTotalsSeenForTests, useLiveStore } from '../store/useLiveStore'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'

/**
 * Audit run-2 Batch D — LB-8 receipt verification (7 medium confirmed + 1 fixture-validated):
 * - lb8.desc-amount-binding-optional: desc amount tag required whenever the invoice has no matching h
 * - lb8.desc-p-tag-binding-optional: expectedRecipientPubkey ⇒ signed desc must carry matching p
 * - lb8.inner-zap-request-signature-unverified: inner kind:9734 must verify (verifyEvent)
 * - lb8.parselivezapreceipt-weak-parser: parseLiveZapReceipt delegates to verifyZapReceiptEnvelope
 * - lb8.note-feed-zap-totals-unverified: note-feed totals credit only fully verified receipts
 * - lb8.poll-option-outer-tag-fallback: covered in zapPolls.test.ts (outer-only option rejected)
 * - lb8.ingest-dedupe-window-capped-chat: persistent seen-id set for stream totals (fixture below)
 * - lb8.default-callers-no-receipt-binding: call sites thread expectedRecipientPubkey
 */

const relaySk = generateSecretKey()
const recipientSk = generateSecretKey()
const recipientPk = getPublicKey(recipientSk)
const otherPk = getPublicKey(generateSecretKey())

function signedInner(opts: { tags: string[][]; content?: string; created_at?: number; sk?: Uint8Array }): Event {
  return finalizeEvent(
    {
      kind: 9734,
      created_at: opts.created_at ?? 1_750_000_000,
      content: opts.content ?? '',
      tags: opts.tags,
    },
    opts.sk ?? generateSecretKey(),
  )
}

function mkReceipt(opts: {
  inner: Event | string
  amountMsats?: number
  hashMode?: 'match' | 'none'
  outerRecipient?: string
  extraOuterTags?: string[][]
  created_at?: number
}): Event {
  const amountMsats = opts.amountMsats ?? 21_000
  const desc = typeof opts.inner === 'string' ? opts.inner : JSON.stringify(opts.inner)
  const descHash = bytesToHex(sha256(new TextEncoder().encode(desc)))
  const bolt11 = encodeBolt11ForTests(
    opts.hashMode === 'none'
      ? { amountMsats }
      : { amountMsats, descriptionHash: descHash },
  )
  return finalizeEvent(
    {
      kind: 9735,
      created_at: opts.created_at ?? 1_750_000_005,
      tags: [
        ['p', opts.outerRecipient ?? recipientPk],
        ...(opts.extraOuterTags ?? []),
        ['bolt11', bolt11],
        ['description', desc],
      ],
      content: '',
    },
    relaySk,
  )
}

afterEach(() => {
  clearStreamZapTotalsSeenForTests()
  useNostrStore.setState({ zapTotalsSats: {} })
  useLiveStore.setState({
    focusedChatATag: null,
    currentChatMessages: [],
    streamZapTotal: 0,
    streamZappers: {},
    miniPlayers: [],
    miniChatByATag: {},
  })
})

describe('Batch D — verifyZapReceiptEnvelope hardening', () => {
  it('requires the signed inner kind:9734 signature (unsigned JSON description rejected)', () => {
    const goodInner = signedInner({
      tags: [
        ['amount', '21000'],
        ['p', recipientPk],
      ],
    })
    const good = mkReceipt({ inner: goodInner })
    expect(
      verifyZapReceiptEnvelope(good, { expectedRecipientPubkey: recipientPk })?.sats,
    ).toBe(21)

    const unsignedDesc = JSON.stringify({
      kind: 9734,
      pubkey: getPublicKey(generateSecretKey()),
      created_at: 1_750_000_000,
      content: '',
      tags: [
        ['amount', '21000'],
        ['p', recipientPk],
      ],
    })
    const unsigned = mkReceipt({ inner: unsignedDesc })
    expect(verifyZapReceiptEnvelope(unsigned, { expectedRecipientPubkey: recipientPk })).toBeNull()
  })

  it('requires a matching desc p tag whenever expectedRecipientPubkey is supplied', () => {
    const noPTag = mkReceipt({
      inner: signedInner({ tags: [['amount', '21000']] }),
    })
    expect(verifyZapReceiptEnvelope(noPTag, { expectedRecipientPubkey: recipientPk })).toBeNull()
    // without an expected recipient, no p-tag requirement is imposed
    expect(verifyZapReceiptEnvelope(noPTag)?.sats).toBe(21)

    const wrongP = mkReceipt({
      inner: signedInner({
        tags: [
          ['amount', '21000'],
          ['p', otherPk],
        ],
      }),
    })
    expect(verifyZapReceiptEnvelope(wrongP, { expectedRecipientPubkey: recipientPk })).toBeNull()
  })

  it('requires the desc amount tag when the invoice has no matching description hash', () => {
    const innerNoAmount = signedInner({ tags: [['p', recipientPk]] })
    // description-only invoice (no h tag) + no desc amount tag → rejected
    const descriptionOnlyNoAmount = mkReceipt({ inner: innerNoAmount, hashMode: 'none' })
    expect(verifyZapReceiptEnvelope(descriptionOnlyNoAmount)).toBeNull()
    // …with the amount tag → accepted
    const descriptionOnlyWithAmount = mkReceipt({
      inner: signedInner({
        tags: [
          ['amount', '21000'],
          ['p', recipientPk],
        ],
      }),
      hashMode: 'none',
    })
    expect(verifyZapReceiptEnvelope(descriptionOnlyWithAmount)?.sats).toBe(21)
    // hash-bound invoice may omit the amount tag (live-sample compatible: 43/257 real receipts do)
    const hashBoundNoAmount = mkReceipt({ inner: innerNoAmount })
    expect(verifyZapReceiptEnvelope(hashBoundNoAmount)?.sats).toBe(21)
    // amount tag disagreeing with the invoice still fails
    const liar = mkReceipt({
      inner: signedInner({
        tags: [
          ['amount', '50000000'],
          ['p', recipientPk],
        ],
      }),
    })
    expect(verifyZapReceiptEnvelope(liar)).toBeNull()
  })
})

describe('Batch D — parseLiveZapReceipt uses the full envelope verifier', () => {
  const now = 1_800_000_000

  it('accepts a fully signed receipt and rejects an unsigned inner description', () => {
    const inner = signedInner({
      created_at: now - 100,
      content: 'gm',
      tags: [
        ['amount', '21000'],
        ['p', recipientPk],
      ],
    })
    const good = mkReceipt({ inner, created_at: now - 60 })
    const item = parseLiveZapReceipt(good, now)
    expect(item).not.toBeNull()
    expect(item?.sats).toBe(21)
    expect(item?.comment).toBe('gm')

    const unsigned = mkReceipt({
      inner: JSON.stringify({ pubkey: otherPk, content: 'x', tags: [['amount', '21000'], ['p', recipientPk]] }),
      created_at: now - 30,
    })
    expect(parseLiveZapReceipt(unsigned, now)).toBeNull()
  })
})

describe('Batch D — note-feed zap totals credit only verified receipts', () => {
  it('increments zapTotalsSats for a verified receipt and ignores an unverified one', () => {
    const targetId = 'e'.repeat(64)
    const good = mkReceipt({
      inner: signedInner({
        tags: [
          ['amount', '21000'],
          ['p', recipientPk],
          ['e', targetId],
        ],
      }),
      extraOuterTags: [['e', targetId]],
    })
    const bad = mkReceipt({
      inner: JSON.stringify({ pubkey: otherPk, tags: [['amount', '21000'], ['p', recipientPk]] }),
      extraOuterTags: [['e', targetId]],
    })
    useNostrStore.getState().ingestEventsBatch([bad, good])
    expect(useNostrStore.getState().zapTotalsSats[targetId]).toBe(21)
  })
})

describe('Batch D — stream zap totals dedupe survives the capped chat window (fixture)', () => {
  it('replaying a zap after its chat message was trimmed does not double-count the total', () => {
    const hostSk = generateSecretKey()
    const hostPk = getPublicKey(hostSk)
    const aTag = `30311:${hostPk}:batch-d-stream`
    const zap = mkReceipt({
      inner: signedInner({
        tags: [
          ['amount', '21000'],
          ['p', hostPk],
          ['a', aTag],
        ],
      }),
      outerRecipient: hostPk,
      extraOuterTags: [['a', aTag]],
    })

    useLiveStore.setState({
      focusedChatATag: aTag,
      currentChatMessages: [],
      streamZapTotal: 0,
      streamZappers: {},
    })
    useLiveStore.getState().ingestLiveZapEvents(aTag, [zap])
    expect(useLiveStore.getState().streamZapTotal).toBe(21)

    // Simulate the capped 1500-message chat array having dropped the zap message (older history).
    useLiveStore.setState({ currentChatMessages: [] })
    // Reconnect replay re-delivers the same receipt (#e subscription has no since).
    useLiveStore.getState().ingestLiveZapEvents(aTag, [zap])
    expect(useLiveStore.getState().streamZapTotal).toBe(21)
  })
})
