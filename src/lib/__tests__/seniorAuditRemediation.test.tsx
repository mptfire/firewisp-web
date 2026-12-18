// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { Filter } from 'nostr-tools/filter'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SwcPairingConfirmModal } from '../../components/SwcPairingConfirmModal'
import { encodeLiveNaddr } from '../nostr/nip53'
import { nostrPool } from '../nostr/pool'
import { hexToBytes, pubkeyHex } from '../nostr/swc-core'
import { parseSwcPairingPush } from '../nostr/swcPairing'
import { useAuthStore } from '../store/useAuthStore'
import {
  mergeScrapAggregates,
  parseScrapAnnouncement,
  useLiveStore,
} from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const TXID = 'ab'.repeat(32)
const PAYTO: string[] = ['payto', 'scruple', 'xsl1qexamplescrapaddress0000000000000000000000000000000000000000']

function receiptEvent(
  sk: Uint8Array,
  tags: string[][],
  created_at = 1_700_000_300,
  content = '',
): Event {
  return finalizeEvent({ kind: 9323, created_at, tags, content }, sk)
}

function baseTags(aTag: string, hostPk: string, overrides: Record<string, string> = {}): string[][] {
  return [
    ['a', aTag],
    ['p', hostPk],
    ['txid', overrides.txid ?? TXID],
    ['vout', overrides.vout ?? '0'],
    ['amount', overrides.amount ?? '25000'],
    ...(overrides.noPayto ? [] : [PAYTO]),
  ]
}

interface CapturedSub {
  relays: string[]
  filters: Filter[]
  onevent: (ev: Readonly<Event>) => void
  oneose?: () => void
}

async function flush(rounds = 4) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 15))
}

describe('P1 #1 — showTopZappers persists to localStorage', () => {
  afterEach(() => {
    localStorage.clear()
    useSettingsStore.setState({ showTopZappers: true })
  })

  it('setShowTopZappers writes the persisted snapshot', () => {
    localStorage.clear()
    useSettingsStore.getState().setShowTopZappers(false)
    const raw = JSON.parse(localStorage.getItem('firewisp_settings_v1') || '{}') as {
      showTopZappers?: boolean
    }
    expect(raw.showTopZappers).toBe(false)
    expect(useSettingsStore.getState().showTopZappers).toBe(false)

    useSettingsStore.getState().setShowTopZappers(true)
    const raw2 = JSON.parse(localStorage.getItem('firewisp_settings_v1') || '{}') as {
      showTopZappers?: boolean
    }
    expect(raw2.showTopZappers).toBe(true)
  })
})

describe('P1 #2 — kind:9323 receipt validation, bounds and aggregation', () => {
  const sk = generateSecretKey()
  const pk = getPublicKey(sk)
  const aTag = `30311:${pk}:stream-x`

  it('accepts a well-formed receipt with payto/bounds', () => {
    const info = parseScrapAnnouncement(receiptEvent(sk, baseTags(aTag, pk)))
    expect(info).toEqual({ senderPubkey: pk, amountGrains: '25000', txid: TXID, vout: 0 })
  })

  it('rejects missing/invalid payto, zero/huge amount, oversized/non-numeric vout, bad txid', () => {
    const cases: string[][][] = [
      baseTags(aTag, pk, { noPayto: '1' }),
      [...baseTags(aTag, pk).filter((t) => t[0] !== 'payto'), ['payto', 'other', 'xsl1qabc']],
      [...baseTags(aTag, pk).filter((t) => t[0] !== 'payto'), ['payto', 'scruple', '  ']],
      baseTags(aTag, pk, { amount: '0' }),
      baseTags(aTag, pk, { amount: '1' + '0'.repeat(19) }), // 20 digits
      baseTags(aTag, pk, { vout: '1234567' }),
      baseTags(aTag, pk, { vout: '-1' }),
      baseTags(aTag, pk, { vout: '1.5' }),
      baseTags(aTag, pk, { txid: 'zz'.repeat(32) }),
    ]
    for (const tags of cases) {
      expect(parseScrapAnnouncement(receiptEvent(sk, tags))).toBeNull()
    }
    // 19-digit amount + 6-digit vout remain valid
    const ok = parseScrapAnnouncement(
      receiptEvent(sk, baseTags(aTag, pk, { amount: '9'.repeat(19), vout: '999999' })),
    )
    expect(ok?.amountGrains).toBe('9'.repeat(19))
    expect(ok?.vout).toBe(999999)
  })

  it('mergeScrapAggregates sums BigInt grains and ignores malformed values', () => {
    const first = mergeScrapAggregates('1000', {}, [
      { id: 'a', senderPubkey: 'pk1', grains: '25000', createdAt: 10 },
      { id: 'b', senderPubkey: 'pk2', grains: 'not-a-number', createdAt: 11 },
      { id: 'c', senderPubkey: 'pk2', grains: '0', createdAt: 12 },
    ])
    expect(first.totalGrains).toBe('26000')
    expect(first.zappers.pk1?.totalGrains).toBe('25000')
    expect(first.zappers.pk1?.scrapCount).toBe(1)
    expect(first.zappers.pk2).toBeUndefined()

    const second = mergeScrapAggregates(first.totalGrains, first.zappers, [
      { id: 'd', senderPubkey: 'pk1', grains: '5000', createdAt: 20 },
    ])
    expect(second.totalGrains).toBe('31000')
    expect(second.zappers.pk1?.totalGrains).toBe('30000')
    expect(second.zappers.pk1?.scrapCount).toBe(2)
    expect(second.zappers.pk1?.lastScrapAt).toBe(20)
  })
})

describe('P1 #2 / P2 #6 — store-level (txid,vout) dedupe + author-bound cross-post hiding', () => {
  let captured: CapturedSub[] = []

  beforeEach(() => {
    captured = []
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'queryFast').mockResolvedValue([])
    vi.spyOn(nostrPool, 'subscribe').mockImplementation(() => ({ close: () => {} }))
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, filters, handlers) => {
      const filterList = Array.isArray(filters) ? filters : [filters]
      captured.push({
        relays: [...relays],
        filters: filterList,
        onevent: handlers.onevent,
        oneose: handlers.oneose,
      })
      return { close: () => {} }
    })
    useAuthStore.getState().softLogout()
    useNostrStore.getState().resetUserSessionSoft()
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue(undefined)
    useLiveStore.setState({
      liveStreams: {},
      focusedChatATag: null,
      activeChatRelays: [],
      currentChatMessages: [],
      miniPlayers: [],
      miniChatByATag: {},
      miniChatRelaysByATag: {},
      audioOwner: 'main',
      lastMiniAudioATag: null,
      mainPlayerActive: false,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('dedupes duplicate (txid,vout) receipts, rejects missing-payto, and hides only author-matched cross-posts', async () => {
    const skHost = generateSecretKey()
    const hostPk = getPublicKey(skHost)
    const skSender = generateSecretKey()
    const senderPk = getPublicKey(skSender)
    const skThird = generateSecretKey()
    const thirdPk = getPublicKey(skThird)
    const aTag = `30311:${hostPk}:stream-dedupe`

    useLiveStore.setState({
      miniPlayers: [
        {
          aTag,
          naddr: encodeLiveNaddr(hostPk, 'stream-dedupe', []),
          streamUrl: 'https://cdn.example.com/live.m3u8',
          title: 'Dedupe Stream',
          hostName: 'Host',
          isLive: true,
        },
      ],
    })

    const unsub = useLiveStore.getState().subscribeMiniChat(hostPk, 'stream-dedupe', [])
    await flush()
    try {
      const chatSub = captured.find((s) =>
        s.filters.some((f) => f.kinds?.includes(9323) && f['#a']?.includes(aTag)),
      )
      expect(chatSub).toBeDefined()

      // 1) Valid receipt → alert + aggregation
      const r1 = receiptEvent(skSender, baseTags(aTag, hostPk, { amount: '25000' }), 1_700_000_300)
      // 2) Different event id, same (txid, vout), huge fake amount → must be ignored entirely
      const r2 = receiptEvent(skSender, baseTags(aTag, hostPk, { amount: '999999' }), 1_700_000_301)
      // 3) Missing payto tag → rejected
      const r3 = receiptEvent(
        skThird,
        baseTags(aTag, hostPk, { noPayto: '1', txid: 'cd'.repeat(32), amount: '7777' }),
        1_700_000_302,
      )
      chatSub!.onevent(r1)
      chatSub!.onevent(r2)
      chatSub!.onevent(r3)
      chatSub!.oneose?.()
      await flush()

      let msgs = useLiveStore.getState().miniChatByATag[aTag] || []
      expect(msgs.filter((m) => m.isScrapAnnouncement)).toHaveLength(1)
      expect(msgs.some((m) => m.id === `scrap-${r2.id}`)).toBe(false)
      expect(msgs.some((m) => m.id === `scrap-${r3.id}`)).toBe(false)
      expect(useLiveStore.getState().miniChatByATag[aTag]?.length).toBe(1)
      // Mini chat has no leaderboard, but focused store helpers used by it parse the same way.
      expect(parseScrapAnnouncement(r2)?.amountGrains).toBe('999999') // shape valid, dedupe happens at ingest

      // 4) Third party posts a message tagged scrap-alert=1 WITHOUT a kind:9323 receipt → visible
      const thirdPartyTagged = finalizeEvent(
        {
          kind: 1311,
          created_at: 1_700_000_305,
          tags: [['a', aTag], ['p', hostPk], ['scrap-alert', '1']],
          content: 'legit chat message with a spoofed tag',
        },
        skThird,
      )
      chatSub!.onevent(thirdPartyTagged)
      chatSub!.oneose?.()
      await flush()
      msgs = useLiveStore.getState().miniChatByATag[aTag] || []
      expect(msgs.some((m) => m.id === thirdPartyTagged.id)).toBe(true)

      // 5) Sender's own cross-post near their receipt → hidden (one Scrap alert only)
      const senderCrossPost = finalizeEvent(
        {
          kind: 1311,
          created_at: 1_700_000_302,
          tags: [['a', aTag], ['p', hostPk], ['scrap-alert', '1']],
          content: '℈ scrapped 25k grains — memo',
        },
        skSender,
      )
      chatSub!.onevent(senderCrossPost)
      chatSub!.oneose?.()
      await flush()
      msgs = useLiveStore.getState().miniChatByATag[aTag] || []
      expect(msgs.some((m) => m.id === senderCrossPost.id)).toBe(false)
      expect(msgs.some((m) => m.senderPubkey === senderPk && m.content.includes('memo'))).toBe(false)
      // and the third-party tagged message is still visible
      expect(msgs.some((m) => m.id === thirdPartyTagged.id)).toBe(true)
    } finally {
      unsub()
    }
  })
})

describe('P1 #3 — SWC pairing push validation + confirmation modal', () => {
  const walletPk = 'aa'.repeat(32)
  const secret = '11'.repeat(32)
  const validUri = `nostr+walletconnect://${walletPk}?relay=${encodeURIComponent('wss://relay.damus.io')}&secret=${secret}`
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    if (container) {
      container.remove()
      container = null
    }
    document.body.innerHTML = ''
  })

  it('parseSwcPairingPush validates NIP-47 structure, length, control chars, relay scheme', () => {
    const ok = parseSwcPairingPush(`  ${validUri}  `)
    expect(ok?.uri).toBe(validUri)
    expect(ok?.walletPubkey).toBe(walletPk)
    expect(ok?.relays).toEqual(['wss://relay.damus.io'])
    expect(ok?.clientPubkey).toBe(pubkeyHex(hexToBytes(secret)))

    expect(parseSwcPairingPush(123)).toBeNull()
    expect(parseSwcPairingPush('')).toBeNull()
    expect(parseSwcPairingPush('nostr+walletconnect://nothex?relay=wss%3A%2F%2Frelay.damus.io&secret=' + secret)).toBeNull()
    expect(parseSwcPairingPush(`nostr+walletconnect://${walletPk}?relay=wss%3A%2F%2Frelay.damus.io&secret=zz`)).toBeNull()
    expect(parseSwcPairingPush(`nostr+walletconnect://${walletPk}?relay=ws%3A%2F%2Frelay.damus.io&secret=${secret}`)).toBeNull()
    expect(parseSwcPairingPush(validUri.replace('nostr+walletconnect://', 'nostr+walletconnect://\u0007'))).toBeNull()
    expect(parseSwcPairingPush(validUri + '&x=' + 'a'.repeat(3000))).toBeNull()
  })

  it('modal shows the client fingerprint and fires confirm/cancel only on button click', async () => {
    const clientPk = pubkeyHex(hexToBytes(secret))
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <SwcPairingConfirmModal
          clientPubkey={clientPk}
          walletPubkey={walletPk}
          relays={['wss://relay.damus.io']}
          existingClientPubkey={null}
          onConfirm={onConfirm}
          onCancel={onCancel}
        />,
      )
    })
    const modal = document.querySelector('[data-testid="swc-pairing-confirm-modal"]')
    expect(modal).not.toBeNull()
    expect(document.querySelector('[data-testid="swc-pairing-client-fingerprint"]')?.textContent).toBe(
      `${clientPk.slice(0, 8)}…`,
    )
    expect(onConfirm).not.toHaveBeenCalled()
    await act(async () => {
      ;(document.querySelector('[data-testid="swc-pairing-confirm"]') as HTMLButtonElement).click()
    })
    expect(onConfirm).toHaveBeenCalledTimes(1)
    await act(async () => {
      ;(document.querySelector('[data-testid="swc-pairing-cancel"]') as HTMLButtonElement).click()
    })
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('modal flags replacement when a pairing is already saved', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <SwcPairingConfirmModal
          clientPubkey={'22'.repeat(32)}
          walletPubkey={walletPk}
          relays={['wss://relay.damus.io']}
          existingClientPubkey={'33'.repeat(32)}
          onConfirm={() => {}}
          onCancel={() => {}}
        />,
      )
    })
    expect(document.querySelector('[data-testid="swc-pairing-replace-note"]')?.textContent).toContain(
      'Client 33333333…',
    )
    expect(document.querySelector('[data-testid="swc-pairing-confirm"]')?.textContent).toContain('Replace pairing')
  })
})
