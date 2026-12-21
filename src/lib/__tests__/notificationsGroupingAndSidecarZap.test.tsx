// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Event } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  groupNotificationsByNote,
  isNotificationAddressedToPubkey,
  type NotificationEntryForGrouping,
} from '../nostr/notificationGrouping'
import { buildNotificationsInboxQuery } from '../nostr/publishOutbox'
import { classifyNotification, getNotificationActionText } from '../nostr/notificationClassifier'
import { notificationLinkTarget } from '../nostr/notificationLink'
import { buildMainFirewispLiveUrl, isLiveOnlyHost } from '../liveHostMode'
import * as nip19 from 'nostr-tools/nip19'
import { getBuiltinEmoteByShortcode } from '../nostr/customEmotes'
import { NOTE_REACTION_QUICK_EMOJIS } from '../emotes/catalog'
import { ZapSignerError } from '../nostr/nip57'
import { StreamZapBar } from '../../components/StreamZapBar'
import { useAuthStore } from '../store/useAuthStore'
import { useSettingsStore } from '../store/useSettingsStore'

const zapMocks = vi.hoisted(() => ({
  requestZapInvoice: vi.fn(),
  payInvoiceWithNwc: vi.fn(),
  payInvoiceWithWebln: vi.fn(),
}))

vi.mock('../nostr/nip57', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/nip57')>()
  return {
    ...actual,
    requestZapInvoice: zapMocks.requestZapInvoice,
    payInvoiceWithNwc: zapMocks.payInvoiceWithNwc,
    payInvoiceWithWebln: zapMocks.payInvoiceWithWebln,
  }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ME = '1'.repeat(64)
const OTHER = '2'.repeat(64)
const ALICE = 'a'.repeat(64)
const BOB = 'b'.repeat(64)
const NOTE_1 = 'c'.repeat(64)
const NOTE_2 = 'd'.repeat(64)

function makeEvent(partial: Partial<Event> & { id: string; kind: number }): Event {
  return {
    pubkey: ALICE,
    created_at: 1_700_000_000,
    tags: [['p', ME]],
    content: '',
    sig: '0'.repeat(128),
    ...partial,
  }
}

describe('Notifications p-tag guard & mobile-parity grouping', () => {
  it('rejects stray kind:1/6/7/1111 events missing a matching p tag for the signed-in user', () => {
    expect(isNotificationAddressedToPubkey(makeEvent({ id: '1', kind: 1, tags: [['p', OTHER]] }), ME)).toBe(false)
    expect(isNotificationAddressedToPubkey(makeEvent({ id: '2', kind: 7, tags: [] }), ME)).toBe(false)
    expect(isNotificationAddressedToPubkey(makeEvent({ id: '3', kind: 6, tags: [['p', ME.toUpperCase()]] }), ME)).toBe(true)
    expect(isNotificationAddressedToPubkey(makeEvent({ id: '4', kind: 9735, tags: [] }), ME)).toBe(true)
    expect(isNotificationAddressedToPubkey(makeEvent({ id: '5', kind: 9323, tags: [] }), ME)).toBe(true)

    // kind:1311 live-chat messages: accept explicit @mention or direct e-tag reply, reject routine host-tag broadcasts
    const meNpub = nip19.npubEncode(ME)
    expect(
      isNotificationAddressedToPubkey(
        makeEvent({ id: '6', kind: 1311, content: `hey nostr:${meNpub}`, tags: [['p', ME], ['a', `30311:${ALICE}:show`]] }),
        ME,
      ),
    ).toBe(true)
    expect(
      isNotificationAddressedToPubkey(
        makeEvent({ id: '7', kind: 1311, content: 'nice!', tags: [['p', ME], ['e', NOTE_1], ['a', `30311:${ALICE}:show`]] }),
        ME,
      ),
    ).toBe(true)
    expect(
      isNotificationAddressedToPubkey(
        makeEvent({ id: '8', kind: 1311, content: 'On air — tune in!', tags: [['p', ME], ['a', `30311:${ALICE}:show`]] }),
        ME,
      ),
    ).toBe(false)
  })

  it('excludes purplepag.es from notifications inbox, caps at 12 relays, and includes kinds 16 & 1311', () => {
    const relays = [
      'wss://relay.firewisp.de',
      'wss://relay.damus.io',
      'wss://relay.primal.net',
      'wss://nos.lol',
      'wss://purplepag.es',
      'wss://canoe.rtard.de',
      'wss://relay.mptfire.de',
      'wss://nostr.mom',
      'wss://relay.satlantis.io',
    ]
    const q = buildNotificationsInboxQuery({ ownPubkey: ME, userReadRelays: relays })
    expect(q.relays).not.toContain('wss://purplepag.es')
    expect(q.relays).toContain('wss://relay.mptfire.de')
    expect(q.relays).toContain('wss://nostr.mom')
    expect(q.filter.limit).toBe(150)
    expect(q.filter.kinds).toEqual([1, 6, 7, 16, 1111, 1311, 9323, 9735])

    const meNpub = nip19.npubEncode(ME)
    const chatMention = makeEvent({
      id: 'c1',
      kind: 1311,
      content: `hey nostr:${meNpub}`,
      tags: [
        ['p', ME],
        ['a', `30311:${ALICE}:show`],
      ],
    })
    const cls = classifyNotification(chatMention, { ownPubkey: ME, events: {} })
    expect(cls.type).toBe('mention')
    expect(getNotificationActionText(chatMention, cls)).toBe('mentioned you in live chat')
    expect(notificationLinkTarget(chatMention, cls, {}, ALICE)).toMatch(/^\/live\/naddr1/)
  })

  it('detects live.firewisp.de watch-only host and builds canonical firewisp.de links', () => {
    expect(isLiveOnlyHost('live.firewisp.de')).toBe(true)
    expect(isLiveOnlyHost('LIVE.FIREWISP.DE')).toBe(true)
    expect(isLiveOnlyHost('firewisp.de')).toBe(false)
    expect(buildMainFirewispLiveUrl('/')).toBe('https://firewisp.de/live')
    expect(buildMainFirewispLiveUrl('/live/naddr1abc')).toBe('https://firewisp.de/live/naddr1abc')
  })

  it('groups 2+ zaps/reposts/reactions per note while keeping replies, singletons, and zap polls separate', () => {
    const entries: NotificationEntryForGrouping[] = [
      {
        id: 'z1',
        event: makeEvent({ id: 'z1', kind: 9735, created_at: 100 }),
        targetEventId: NOTE_1,
        isZapPollVote: false,
        zapSats: 100,
        zapComment: 'gm',
        actorPubkey: ALICE,
      },
      {
        id: 'z2',
        event: makeEvent({ id: 'z2', kind: 9735, created_at: 120 }),
        targetEventId: NOTE_1,
        isZapPollVote: false,
        zapSats: 500,
        zapComment: 'great post',
        actorPubkey: BOB,
      },
      {
        id: 'r1',
        event: makeEvent({ id: 'r1', kind: 7, created_at: 110, content: '❤️' }),
        targetEventId: NOTE_1,
        isZapPollVote: false,
        zapSats: 0,
        zapComment: '',
        actorPubkey: ALICE,
      },
      {
        id: 'rep1',
        event: makeEvent({ id: 'rep1', kind: 1, created_at: 130, content: 'reply' }),
        targetEventId: NOTE_1,
        isZapPollVote: false,
        zapSats: 0,
        zapComment: '',
        actorPubkey: ALICE,
      },
      {
        id: 'single-like',
        event: makeEvent({ id: 'single-like', kind: 7, created_at: 90, content: '+' }),
        targetEventId: NOTE_2,
        isZapPollVote: false,
        zapSats: 0,
        zapComment: '',
        actorPubkey: BOB,
      },
      {
        id: 'poll-vote',
        event: makeEvent({ id: 'poll-vote', kind: 9735, created_at: 125 }),
        targetEventId: NOTE_1,
        isZapPollVote: true,
        zapSats: 21,
        zapComment: '',
        actorPubkey: BOB,
      },
    ]

    const rows = groupNotificationsByNote(entries)
    expect(rows).toHaveLength(4)
    expect(rows[0]).toMatchObject({ kind: 'single', id: 'rep1' })
    expect(rows[1]).toMatchObject({ kind: 'single', id: 'poll-vote' })
    expect(rows[2]).toMatchObject({
      kind: 'grouped',
      referencedEventId: NOTE_1,
      totalZapSats: 600,
    })
    if (rows[2].kind === 'grouped') {
      expect(rows[2].zaps.map((z) => z.id)).toEqual(['z2', 'z1'])
      expect(rows[2].reactions.map((r) => r.id)).toEqual(['r1'])
    }
    expect(rows[3]).toMatchObject({ kind: 'single', id: 'single-like' })
  })
})

describe('Scruple & Scroop emotes', () => {
  it('places Scruple ℈ at row 3 place 6 and bundles local lol_scroop webp', () => {
    expect(NOTE_REACTION_QUICK_EMOJIS).toHaveLength(18)
    expect(NOTE_REACTION_QUICK_EMOJIS[17]).toEqual({ emoji: '℈', label: 'Scruple' })
    const scroop = getBuiltinEmoteByShortcode('lol_scroop')
    expect(scroop?.localSrc).toBe('/emotes/standard/lol_scroop.webp')
    expect(scroop?.publicUrl).toBe('https://firewisp.de/emotes/standard/lol_scroop.webp')
  })
})

describe('StreamZapBar Sidecar NIP-07 signer fallback', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    zapMocks.requestZapInvoice.mockReset()
    zapMocks.payInvoiceWithNwc.mockReset()
    zapMocks.payInvoiceWithWebln.mockReset()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useSettingsStore.setState({
      nwcUri: 'nostr+walletconnect://aaaa?relay=wss://relay.example.com&secret=bbbb',
      preferredZapMethod: 'auto',
    })
    useAuthStore.setState({
      signer: {
        method: 'nip07',
        pubkey: ME,
        canSign: true,
        canEncrypt: true,
        signEvent: vi.fn(),
        nip44Encrypt: vi.fn(),
        nip44Decrypt: vi.fn(),
        destroy: vi.fn(),
      },
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it('offers one-click anonymous NWC fallback when NIP-07 signer throws ZapSignerError', async () => {
    zapMocks.requestZapInvoice
      .mockRejectedValueOnce(new ZapSignerError('NIP-07 extension signer failed: No active Sidecar account'))
      .mockResolvedValueOnce('lnbc210n1mock')
    zapMocks.payInvoiceWithNwc.mockResolvedValueOnce('preimage')

    await act(async () => {
      root.render(
        <StreamZapBar
          recipientPubkey={ALICE}
          recipientName="Alice"
          lud16="alice@example.com"
        />,
      )
    })

    const nwcBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Zap 21'),
    )
    expect(nwcBtn).toBeDefined()

    await act(async () => {
      nwcBtn!.click()
    })

    expect(container.textContent).toContain('NIP-07 extension signer failed: No active Sidecar account')
    const anonBtn = container.querySelector('[data-testid="stream-zap-anon-nwc-fallback"]') as HTMLButtonElement | null
    expect(anonBtn).not.toBeNull()

    await act(async () => {
      anonBtn!.click()
    })

    expect(zapMocks.requestZapInvoice).toHaveBeenCalledTimes(2)
    expect(zapMocks.requestZapInvoice.mock.calls[1][0].signer).toBeNull()
    expect(zapMocks.payInvoiceWithNwc).toHaveBeenCalledWith(
      'nostr+walletconnect://aaaa?relay=wss://relay.example.com&secret=bbbb',
      'lnbc210n1mock',
    )
  })
})
