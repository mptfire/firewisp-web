import { describe, it, expect, vi, beforeEach } from 'vitest'
import { generateSecretKey, getPublicKey, finalizeEvent, type Event, type EventTemplate } from 'nostr-tools/pure'
import { useNostrStore } from '../store/useNostrStore'
import { useAuthStore } from '../store/useAuthStore'
import { nostrPool } from '../nostr/pool'

describe('T53 — Safe cross-client kind:3 follow sync', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('refreshes newest kind:3 from relays before publishing even when rawFollowsEvent is already cached', async () => {
    const sk = generateSecretKey()
    const pubkey = getPublicKey(sk)
    const pk1 = '1'.repeat(64)
    const pk2 = '2'.repeat(64)
    const mobileAddedPk = '3'.repeat(64)
    const webNewPk = '4'.repeat(64)

    const staleTabEvent = finalizeEvent(
      {
        kind: 3,
        created_at: 1_798_400_000,
        tags: [
          ['p', pk1],
          ['p', pk2],
        ],
        content: '',
      },
      sk,
    )

    const newerMobileEvent = finalizeEvent(
      {
        kind: 3,
        created_at: 1_798_466_074,
        tags: [
          ['p', pk1],
          ['p', pk2],
          ['p', mobileAddedPk],
        ],
        content: '{"wss://relay.example.invalid":{"read":true}}',
      },
      sk,
    )

    const publishedEvents: Array<{ tags: string[][]; content: string; created_at: number }> = []

    useAuthStore.setState({
      signer: {
        pubkey,
        canSign: true,
        signEvent: async (tmpl: EventTemplate) => finalizeEvent(tmpl, sk),
      } as never,
    })

    useNostrStore.setState({
      follows: [pk1, pk2],
      rawFollowsEvent: staleTabEvent,
      followsLoaded: true,
      userReadRelays: ['wss://stale.invalid', 'wss://fresh.invalid'],
      userWriteRelays: ['wss://fresh.invalid'],
    })

    vi.spyOn(nostrPool, 'query').mockResolvedValue([staleTabEvent, newerMobileEvent])
    vi.spyOn(nostrPool, 'publish').mockImplementation(async (_relays: string[], ev: Event) => {
      publishedEvents.push(ev)
      return []
    })

    await useNostrStore.getState().toggleFollow(webNewPk)

    expect(publishedEvents).toHaveLength(1)
    const publishedPs = publishedEvents[0]!.tags
      .filter((t) => t[0] === 'p')
      .map((t) => t[1])
    expect(new Set(publishedPs)).toEqual(new Set([pk1, pk2, mobileAddedPk, webNewPk]))
    expect(publishedEvents[0]!.content).toBe(newerMobileEvent.content)
    expect(publishedEvents[0]!.created_at).toBeGreaterThan(newerMobileEvent.created_at)
  })
})
