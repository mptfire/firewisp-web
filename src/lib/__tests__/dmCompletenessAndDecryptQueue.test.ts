import { generateSecretKey, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createGiftWrappedDm } from '../nostr/nip17'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner, type FireWispSigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

describe('NIP-17 DM completeness, bounded decrypt queue, and non-poisoning retries', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useNostrStore.getState().resetUserState()
  })

  it('prioritizes kind:10050 DM relays ahead of read relays, skips purplepag.es, and uses limit 500', () => {
    const me = new LocalKeySigner(generateSecretKey())
    useAuthStore.setState({ signer: me, pubkey: me.pubkey, method: 'local' })
    useSettingsStore.setState({
      strictRelayOnly: false,
      relays: [
        { url: 'wss://purplepag.es', read: true, write: false },
        { url: 'wss://r1.example.com', read: true, write: true },
        { url: 'wss://r2.example.com', read: true, write: true },
      ],
    })
    useNostrStore.setState({
      userReadRelays: Array.from({ length: 12 }, (_, i) => `wss://read${i}.example.com`),
      userDmRelays: ['wss://auth.nostr1.com', 'wss://poster.place/relay'],
      dms: [],
    })

    let capturedRelays: readonly string[] = []
    let capturedFilters: Filter[] = []
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, filters) => {
      capturedRelays = relays
      capturedFilters = Array.isArray(filters) ? filters : [filters]
      return { close: () => {} }
    })
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])

    const unsub = useNostrStore.getState().subscribeDms()
    unsub()

    expect(capturedRelays[0]).toBe('wss://auth.nostr1.com')
    expect(capturedRelays[1]).toBe('wss://poster.place/relay')
    expect(capturedRelays).not.toContain('wss://purplepag.es')
    expect(capturedRelays.length).toBeLessThanOrEqual(14)
    expect(capturedFilters[0]).toMatchObject({ kinds: [1059], '#p': [me.pubkey], limit: 500 })
  })

  it('bounds concurrent nip44Decrypt calls to <= 4 and retries transiently failed wraps on refreshDms', async () => {
    const sender = new LocalKeySigner(generateSecretKey())
    const realMe = new LocalKeySigner(generateSecretKey())

    let inFlight = 0
    let maxInFlight = 0
    let failFirstWrap = true

    const wraps: Event[] = []
    for (let i = 0; i < 8; i++) {
      const { recipientWrap } = await createGiftWrappedDm(sender, realMe.pubkey, `msg-${i}`)
      wraps.push(recipientWrap)
    }
    const flakyWrapId = wraps[0].id
    const flakyWrapContent = wraps[0].content

    const flakySigner: FireWispSigner = {
      method: 'nip07',
      pubkey: realMe.pubkey,
      canSign: true,
      canEncrypt: true,
      signEvent: (tpl) => realMe.signEvent(tpl),
      nip44Encrypt: (pk, pt) => realMe.nip44Encrypt(pk, pt),
      nip44Decrypt: async (pk, ct) => {
        inFlight += 1
        if (inFlight > maxInFlight) maxInFlight = inFlight
        await new Promise((r) => setTimeout(r, 15))
        try {
          if (failFirstWrap && ct === flakyWrapContent) {
            failFirstWrap = false
            throw new Error('Extension NIP-44 decryption timed out.')
          }
          return await realMe.nip44Decrypt(pk, ct)
        } finally {
          inFlight -= 1
        }
      },
      destroy: () => realMe.destroy(),
    }

    useAuthStore.setState({ signer: flakySigner, pubkey: realMe.pubkey, method: 'nip07' })
    useSettingsStore.setState({ strictRelayOnly: false })
    useNostrStore.setState({
      userReadRelays: ['wss://relay.firewisp.de'],
      userDmRelays: ['wss://relay.firewisp.de'],
      dms: [],
    })

    const subHook: { emit: ((ev: Readonly<Event>) => void) | null } = { emit: null }
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, _filters, handlers) => {
      subHook.emit = handlers.onevent
      return { close: () => {} }
    })
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue()

    const unsub = useNostrStore.getState().subscribeDms()
    for (const w of wraps) subHook.emit?.(w)

    // Wait for bounded decrypt queue to drain
    await new Promise((r) => setTimeout(r, 250))
    unsub()

    expect(maxInFlight).toBeLessThanOrEqual(4)
    // 7 of 8 succeeded; the 1 transient timeout was NOT poisoned in seenDmWraps
    expect(useNostrStore.getState().dms).toHaveLength(7)

    // Now Refresh re-delivers the failed wrap -> succeeds on retry
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, _filters, handlers) => {
      setTimeout(() => {
        const failedWrap = wraps.find((w) => w.id === flakyWrapId)!
        handlers.onevent(failedWrap)
        handlers.oneose?.()
      }, 0)
      return { close: () => {} }
    })

    const res = await useNostrStore.getState().refreshDms()
    expect(res.foundCount).toBe(1)
    expect(useNostrStore.getState().dms).toHaveLength(8)
  })
})
