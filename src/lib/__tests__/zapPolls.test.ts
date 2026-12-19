import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { resetBlockHeightCacheForTests } from '../blockClock'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { requestZapInvoice } from '../nostr/nip57'
import { LocalKeySigner } from '../nostr/signer'
import {
  buildZapPollTags,
  formatPollTimeRemaining,
  KIND_ZAP_POLL,
  parseZapPollEvent,
  tallyZapPollVotes,
} from '../nostr/zapPolls'
import { useSettingsStore } from '../store/useSettingsStore'

function makeZapReceipt(params: {
  relaySk: Uint8Array
  senderSk: Uint8Array
  recipientPk: string
  pollEventId: string
  optionId: string
  amountMsats: number
  descAmountMsats: number
  createdAt: number
  descTagsExtra?: string[][]
  outerPollOption?: boolean
}) {
  const senderPk = getPublicKey(params.senderSk)
  const descTags: string[][] = [
    ['amount', String(params.descAmountMsats)],
    ['p', params.recipientPk],
    ['e', params.pollEventId],
    ...(params.outerPollOption ? [] : [['poll_option', params.optionId]]),
    ...(params.descTagsExtra ?? []),
  ]
  // Batch D: inner kind:9734 zap request must be a validly signed event (verifyEvent required).
  const descJson = JSON.stringify(
    finalizeEvent(
      {
        kind: 9734,
        created_at: params.createdAt - 1,
        content: '',
        tags: descTags,
      },
      params.senderSk,
    ),
  )
  const descHash = bytesToHex(sha256(new TextEncoder().encode(descJson)))
  const tags: string[][] = [
    ['p', params.recipientPk],
    ['P', senderPk],
    ['e', params.pollEventId],
    ['bolt11', encodeBolt11ForTests({ amountMsats: params.amountMsats, descriptionHash: descHash })],
    ...(params.outerPollOption ? [['poll_option', params.optionId]] : []),
    ['description', descJson],
  ]

  return finalizeEvent(
    {
      kind: 9735,
      created_at: params.createdAt,
      tags,
      content: '',
    },
    params.relaySk,
  )
}

describe('NIP-69 Zap Polls (kind 6969)', () => {
  beforeEach(() => {
    resetBlockHeightCacheForTests()
    useSettingsStore.setState({ blockHeightTagEnabled: true })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    resetBlockHeightCacheForTests()
    useSettingsStore.setState({ blockHeightTagEnabled: true })
  })

  it('parses valid kind-6969 poll events, dedupes options, and rejects non-6969 or <2 options', () => {
    const authorSk = generateSecretKey()
    const now = 1_750_000_000

    const nonPoll = finalizeEvent(
      {
        kind: 1,
        created_at: now,
        tags: [
          ['poll_option', '0', 'Yes'],
          ['poll_option', '1', 'No'],
        ],
        content: 'Not a poll',
      },
      authorSk,
    )
    expect(parseZapPollEvent(nonPoll)).toBeNull()

    const oneOption = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: now,
        tags: [
          ['poll_option', '0', 'Only one'],
          ['poll_option', '0', 'Duplicate id ignored'],
          ['poll_option', '1', '   '],
        ],
        content: 'Invalid poll',
      },
      authorSk,
    )
    expect(parseZapPollEvent(oneOption)).toBeNull()

    const validPoll = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: now,
        tags: [
          ['poll_option', '0', 'Sovereign relays'],
          ['poll_option', '1', 'Hosted gateways'],
          ['poll_option', '1', 'Duplicate ignored'],
          ['value_minimum', '21'],
          ['value_maximum', '1000'],
          ['expiration', String(now + 7200)],
          ['polltype', 'multiplechoice'],
        ],
        content: 'Which model wins?',
      },
      authorSk,
    )

    const parsed = parseZapPollEvent(validPoll)
    expect(parsed).toEqual({
      eventId: validPoll.id,
      authorPubkey: getPublicKey(authorSk),
      createdAt: now,
      question: 'Which model wins?',
      options: [
        { id: '0', label: 'Sovereign relays' },
        { id: '1', label: 'Hosted gateways' },
      ],
      valueMinimum: 21,
      valueMaximum: 1000,
      closedAt: now + 7200,
      pollType: 'multiplechoice',
    })

    // closed_at takes precedence over expiration when both exist
    const withClosedAt = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: now,
        tags: [
          ['poll_option', 'a', 'Alpha'],
          ['poll_option', 'b', 'Beta'],
          ['closed_at', String(now + 3600)],
          ['expiration', String(now + 7200)],
          ['value_minimum', '500'],
          ['value_maximum', '100'], // inverted max dropped
        ],
        content: 'Precedence check',
      },
      authorSk,
    )
    const parsedClosed = parseZapPollEvent(withClosedAt)
    expect(parsedClosed?.closedAt).toBe(now + 3600)
    expect(parsedClosed?.valueMinimum).toBe(500)
    expect(parsedClosed?.valueMaximum).toBeNull()
    expect(parsedClosed?.pollType).toBe('singlechoice')
  })

  it('builds valid NIP-69 tags and validates option count and sat bounds', () => {
    expect(() => buildZapPollTags({ options: ['Only one', ''] })).toThrow(
      'at least 2 options',
    )
    expect(() =>
      buildZapPollTags({
        options: ['A', 'B'],
        valueMinimum: 500,
        valueMaximum: 100,
      }),
    ).toThrow('cannot exceed')

    const tags = buildZapPollTags({
      options: [' Yes ', '', 'No'],
      valueMinimum: 21,
      valueMaximum: 1000,
      closedAt: 1_750_086_400,
      pollType: 'singlechoice',
    })
    expect(tags).toEqual([
      ['poll_option', '0', 'Yes'],
      ['poll_option', '1', 'No'],
      ['value_minimum', '21'],
      ['value_maximum', '1000'],
      ['closed_at', '1750086400'],
      ['polltype', 'singlechoice'],
    ])
  })

  it('tallies verified votes accurately while rejecting invalid signatures, spoofed amounts, out-of-range zaps, and post-close votes', () => {
    const authorSk = generateSecretKey()
    const recipientPk = getPublicKey(authorSk)
    const lnurlRelaySk = generateSecretKey()
    const voter1Sk = generateSecretKey()
    const voter1Pk = getPublicKey(voter1Sk)
    const voter2Sk = generateSecretKey()
    const voter2Pk = getPublicKey(voter2Sk)
    const voter3Sk = generateSecretKey()
    const voter3Pk = getPublicKey(voter3Sk)
    const now = 1_750_000_000

    const pollEvent = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: now,
        tags: [
          ['poll_option', '0', 'Bitcoin'],
          ['poll_option', '1', 'Fiat'],
          ['value_minimum', '21'],
          ['value_maximum', '500'],
          ['closed_at', String(now + 3600)],
        ],
        content: 'Hardest money?',
      },
      authorSk,
    )
    const poll = parseZapPollEvent(pollEvent)!

    // Valid 21 sat vote from voter1 on option 0
    const valid1 = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: voter1Sk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '0',
      amountMsats: 21_000,
      descAmountMsats: 21_000,
      createdAt: now + 100,
    })

    // Valid 100 sat vote from voter2 on option 1
    const valid2 = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: voter2Sk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '1',
      amountMsats: 100_000,
      descAmountMsats: 100_000,
      createdAt: now + 200,
    })

    // Batch D (lb8.poll-option-outer-tag-fallback): a receipt whose ONLY poll_option is the
    // unbound outer tag (absent from the signed zap request) must NOT be counted.
    const outerOnlyVoterSk = generateSecretKey()
    const outerOnly = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: outerOnlyVoterSk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '1',
      amountMsats: 42_000,
      descAmountMsats: 42_000,
      createdAt: now + 210,
      outerPollOption: true,
    })

    // Tampered signature (fail-closed drop, cloned as wire JSON without nostr-tools verified symbol cache)
    const tamperedBase = JSON.parse(
      JSON.stringify(
        makeZapReceipt({
          relaySk: lnurlRelaySk,
          senderSk: voter3Sk,
          recipientPk,
          pollEventId: pollEvent.id,
          optionId: '1',
          amountMsats: 500_000,
          descAmountMsats: 500_000,
          createdAt: now + 250,
        }),
      ),
    ) as ReturnType<typeof makeZapReceipt>
    const tampered = {
      ...tamperedBase,
      sig: '0'.repeat(128),
    }

    // Spoofed amount mismatch between bolt11 (21 sats) and description (500 sats)
    const spoofedAmount = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: voter3Sk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '1',
      amountMsats: 21_000,
      descAmountMsats: 500_000,
      createdAt: now + 300,
    })

    // Below minimum (5 sats < 21 sats)
    const belowMin = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: voter3Sk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '0',
      amountMsats: 5_000,
      descAmountMsats: 5_000,
      createdAt: now + 350,
    })

    // Above maximum (1000 sats > 500 sats)
    const aboveMax = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: voter3Sk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '0',
      amountMsats: 1_000_000,
      descAmountMsats: 1_000_000,
      createdAt: now + 400,
    })

    // Cast after closed_at
    const afterClose = makeZapReceipt({
      relaySk: lnurlRelaySk,
      senderSk: voter3Sk,
      recipientPk,
      pollEventId: pollEvent.id,
      optionId: '1',
      amountMsats: 100_000,
      descAmountMsats: 100_000,
      createdAt: now + 3601,
    })

    const tally = tallyZapPollVotes(
      poll,
      [valid1, valid1, valid2, outerOnly, tampered, spoofedAmount, belowMin, aboveMax, afterClose],
      voter1Pk,
    )

    expect(tally.totalSats).toBe(121)
    expect(tally.totalVoters).toBe(2)
    expect(tally.myVotedOptions).toEqual(['0'])
    expect(tally.options).toEqual([
      {
        id: '0',
        label: 'Bitcoin',
        sats: 21,
        voters: 1,
        satsPct: 17,
        votersPct: 50,
      },
      {
        id: '1',
        label: 'Fiat',
        sats: 100,
        voters: 1,
        satsPct: 83,
        votersPct: 50,
      },
    ])
  })

  it('deduplicates singlechoice latest vote per voter while counting multiplechoice per option', () => {
    const authorSk = generateSecretKey()
    const recipientPk = getPublicKey(authorSk)
    const relaySk = generateSecretKey()
    const voter1Sk = generateSecretKey()
    const voter1Pk = getPublicKey(voter1Sk)
    const now = 1_750_000_000

    const singleEvent = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: now,
        tags: [
          ['poll_option', '0', 'Option A'],
          ['poll_option', '1', 'Option B'],
          ['polltype', 'singlechoice'],
        ],
        content: 'Single choice test',
      },
      authorSk,
    )
    const singlePoll = parseZapPollEvent(singleEvent)!

    // voter1 votes 100 sats for A, then switches to B with 21 sats + tops up B with 100 sats
    const vA = makeZapReceipt({
      relaySk,
      senderSk: voter1Sk,
      recipientPk,
      pollEventId: singleEvent.id,
      optionId: '0',
      amountMsats: 100_000,
      descAmountMsats: 100_000,
      createdAt: now + 10,
    })
    const vB1 = makeZapReceipt({
      relaySk,
      senderSk: voter1Sk,
      recipientPk,
      pollEventId: singleEvent.id,
      optionId: '1',
      amountMsats: 21_000,
      descAmountMsats: 21_000,
      createdAt: now + 20,
    })
    const vB2 = makeZapReceipt({
      relaySk,
      senderSk: voter1Sk,
      recipientPk,
      pollEventId: singleEvent.id,
      optionId: '1',
      amountMsats: 100_000,
      descAmountMsats: 100_000,
      createdAt: now + 30,
    })

    const singleTally = tallyZapPollVotes(singlePoll, [vB2, vA, vB1], voter1Pk)
    expect(singleTally.totalVoters).toBe(1)
    expect(singleTally.totalSats).toBe(121)
    expect(singleTally.myVotedOptions).toEqual(['1'])
    expect(singleTally.options[0]).toMatchObject({ sats: 0, voters: 0 })
    expect(singleTally.options[1]).toMatchObject({ sats: 121, voters: 1 })

    const multiEvent = finalizeEvent(
      {
        kind: KIND_ZAP_POLL,
        created_at: now,
        tags: [
          ['poll_option', '0', 'Option A'],
          ['poll_option', '1', 'Option B'],
          ['polltype', 'multiplechoice'],
        ],
        content: 'Multi choice test',
      },
      authorSk,
    )
    const multiPoll = parseZapPollEvent(multiEvent)!

    const mA = makeZapReceipt({
      relaySk,
      senderSk: voter1Sk,
      recipientPk,
      pollEventId: multiEvent.id,
      optionId: '0',
      amountMsats: 100_000,
      descAmountMsats: 100_000,
      createdAt: now + 10,
    })
    const mB = makeZapReceipt({
      relaySk,
      senderSk: voter1Sk,
      recipientPk,
      pollEventId: multiEvent.id,
      optionId: '1',
      amountMsats: 21_000,
      descAmountMsats: 21_000,
      createdAt: now + 20,
    })

    const multiTally = tallyZapPollVotes(multiPoll, [mA, mB], voter1Pk)
    expect(multiTally.totalVoters).toBe(1)
    expect(multiTally.totalSats).toBe(121)
    expect(multiTally.myVotedOptions).toEqual(['0', '1'])
    expect(multiTally.options[0]).toMatchObject({ sats: 100, voters: 1, votersPct: 100 })
    expect(multiTally.options[1]).toMatchObject({ sats: 21, voters: 1, votersPct: 100 })
  })

  it('signs poll_option alongside blockheight in requestZapInvoice and fails closed when requireNostrZap lacks Nostr zap support', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const recipient = getPublicKey(generateSecretKey())
    const pollEventId = 'a'.repeat(64)

    const capturedUrls: string[] = []
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const url = String(input)
      capturedUrls.push(url)
      if (url.includes('/.well-known/lnurlp/')) {
        return {
          ok: true,
          json: async () => ({
            callback: 'https://wallet.example.com/lnurlp/cb',
            minSendable: 1000,
            maxSendable: 100_000_000,
            allowsNostr: true,
          }),
        } as Response
      }
      const nostrParam = new URL(url).searchParams.get('nostr') || ''
      const descriptionHash = bytesToHex(sha256(new TextEncoder().encode(nostrParam)))
      return {
        ok: true,
        json: async () => ({
          pr: encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash }),
        }),
      } as Response
    })

    await requestZapInvoice({
      lud16: 'alice@example.com',
      amountSats: 21,
      recipientPubkey: recipient,
      eventId: pollEventId,
      extraTags: [['poll_option', '1']],
      requireNostrZap: true,
      relays: ['wss://relay.firewisp.de'],
      signer,
      fetchImpl: mockFetch,
      blockHeight: 978310,
    })

    const cbUrl = new URL(capturedUrls[1])
    const zapReq = JSON.parse(cbUrl.searchParams.get('nostr') || '{}') as {
      kind: number
      tags: string[][]
    }
    expect(zapReq.kind).toBe(9734)
    expect(zapReq.tags).toContainEqual(['e', pollEventId])
    expect(zapReq.tags).toContainEqual(['poll_option', '1'])
    expect(zapReq.tags).toContainEqual(['blockheight', '978310'])

    await expect(
      requestZapInvoice({
        lud16: 'alice@example.com',
        amountSats: 21,
        recipientPubkey: recipient,
        eventId: pollEventId,
        extraTags: [['poll_option', '1']],
        requireNostrZap: true,
        relays: ['wss://relay.firewisp.de'],
        signer: null,
        fetchImpl: mockFetch,
      }),
    ).rejects.toThrow('Sign in with a signing method')

    const noNostrFetch: typeof fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        callback: 'https://wallet.example.com/lnurlp/cb',
        minSendable: 1000,
        maxSendable: 100_000_000,
        allowsNostr: false,
      }),
    }) as Response)

    await expect(
      requestZapInvoice({
        lud16: 'alice@example.com',
        amountSats: 21,
        recipientPubkey: recipient,
        eventId: pollEventId,
        extraTags: [['poll_option', '1']],
        requireNostrZap: true,
        relays: ['wss://relay.firewisp.de'],
        signer,
        fetchImpl: noNostrFetch,
      }),
    ).rejects.toThrow('does not support Nostr Zaps')
  })

  it('formats remaining poll time states cleanly', () => {
    const now = 1_750_000_000
    expect(formatPollTimeRemaining(null, now)).toEqual({ closed: false, label: 'Open' })
    expect(formatPollTimeRemaining(now - 1, now)).toEqual({ closed: true, label: 'Closed' })
    expect(formatPollTimeRemaining(now + 2 * 86400 + 3 * 3600, now)).toEqual({
      closed: false,
      label: 'Ends in 2d 3h',
    })
    expect(formatPollTimeRemaining(now + 4 * 3600 + 15 * 60, now)).toEqual({
      closed: false,
      label: 'Ends in 4h 15m',
    })
    expect(formatPollTimeRemaining(now + 12 * 60, now)).toEqual({
      closed: false,
      label: 'Ends in 12m',
    })
    expect(formatPollTimeRemaining(now + 25, now)).toEqual({
      closed: false,
      label: 'Ends in <1m',
    })
  })
})
