// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import {
  buildUpdatedFollowSetPayload,
  FAVORITES_LIST_DTAG,
  FAVORITES_LIST_TITLE,
} from '../nostr/followSets'
import {
  computeNegentropyFingerprint,
  decodeVarint,
  encodeInitialNegentropyMessage,
  encodeVarint,
  reconcileNegentropyMessage,
  type NegentropyItem,
} from '../nostr/negentropy'
import {
  buildUserStatusEventTemplate,
  isUserStatusActive,
  KIND_USER_STATUS,
  parseUserStatusEvent,
} from '../nostr/nip38'
import { planOutboxFeedRouting } from '../nostr/outboxRouter'
import { nostrPool } from '../nostr/pool'
import type { FireWispSigner } from '../nostr/signer'
import {
  buildCollectiveMuteCounts,
  buildWotGraphFromContactLists,
  computeHop3Entries,
  evaluateWotStatus,
  parseWotSnapshotJson,
  serializeWotSnapshot,
} from '../nostr/wot'
import { useAuthStore } from '../store/useAuthStore'
import { useListsStore } from '../store/useListsStore'
import { useNostrStore } from '../store/useNostrStore'
import { useStatusStore } from '../store/useStatusStore'

function makeNip44LocalSigner(sk: Uint8Array): FireWispSigner {
  const pubkey = getPublicKey(sk)
  return {
    method: 'local',
    pubkey,
    canSign: true,
    canEncrypt: true,
    nip44Encrypt: async (peerPubkey, plaintext) => {
      const ck = nip44.v2.utils.getConversationKey(sk, peerPubkey)
      return nip44.v2.encrypt(plaintext, ck)
    },
    nip44Decrypt: async (peerPubkey, ciphertext) => {
      const ck = nip44.v2.utils.getConversationKey(sk, peerPubkey)
      return nip44.v2.decrypt(ciphertext, ck)
    },
    destroy: () => {},
    signEvent: async (ev) =>
      finalizeEvent(
        {
          kind: ev.kind,
          created_at: ev.created_at,
          tags: ev.tags,
          content: ev.content,
        },
        sk,
      ),
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  useListsStore.getState().resetLists()
  useStatusStore.getState().resetStatuses()
  useAuthStore.getState().softLogout()
  useNostrStore.getState().resetUserState()
})

describe('Wave 1 Batch 3 — Favorites, Outbox Priority, WoT v1+v2, Negentropy & NIP-38', () => {
  it('creates FireWisp Favorites privately by default and coalesces rapid toggleFavorite bursts into one publish', async () => {
    const sk = generateSecretKey()
    const signer = makeNip44LocalSigner(sk)
    const ownerPk = signer.pubkey.toLowerCase()
    const fav1 = '1'.repeat(64)
    const fav2 = '2'.repeat(64)

    // Verify private-by-default NIP-44 payload helper behavior
    const privatePayload = buildUpdatedFollowSetPayload({
      dTag: FAVORITES_LIST_DTAG,
      title: FAVORITES_LIST_TITLE,
      members: [fav1],
      isPrivate: true,
    })
    expect(privatePayload.publicTags).toEqual([['d', FAVORITES_LIST_DTAG]])
    expect(privatePayload.privateTags).toEqual([
      ['title', FAVORITES_LIST_TITLE],
      ['p', fav1],
    ])

    const encryptSpy = vi.spyOn(signer, 'nip44Encrypt')
    const signSpy = vi.spyOn(signer, 'signEvent')
    const publishSpy = vi
      .spyOn(nostrPool, 'publish')
      .mockResolvedValue([{ relay: 'wss://relay.firewisp.de', ok: true }])

    useAuthStore.setState({ signer, pubkey: ownerPk, method: 'local' })

    vi.useFakeTimers()
    const p1 = useListsStore.getState().toggleFavorite(fav1, 'Alice')
    const p2 = useListsStore.getState().toggleFavorite(fav2, 'Bob')
    const p3 = useListsStore.getState().toggleFavorite(fav1, 'Alice')

    // Optimistic RAM update applies immediately while publish is still debounced
    const optimistic = useListsStore.getState().lists[FAVORITES_LIST_DTAG]
    expect(optimistic?.isPrivate).toBe(true)
    expect(optimistic?.members).toEqual([fav2])
    expect(publishSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1550)
    const results = await Promise.all([p1, p2, p3])
    expect(results).toEqual([true, true, true])

    // Single coalesced encrypt + sign + publish round-trip for all 3 toggles
    expect(encryptSpy).toHaveBeenCalledTimes(1)
    expect(signSpy).toHaveBeenCalledTimes(1)
    expect(publishSpy).toHaveBeenCalledTimes(1)

    const publishedList = useListsStore.getState().lists[FAVORITES_LIST_DTAG]
    expect(publishedList?.isPrivate).toBe(true)
    expect(publishedList?.publicMembers).toEqual([])
    expect(publishedList?.members).toEqual([fav2])
  })

  it('prioritizes favoriteFollows ahead of regular directFollows within maxSockets in planOutboxFeedRouting', () => {
    const fav = 'a'.repeat(64)
    const follow1 = 'b'.repeat(64)
    const follow2 = 'c'.repeat(64)

    const plan = planOutboxFeedRouting({
      favoriteFollows: [fav],
      directFollows: [follow1, follow2],
      extendedAuthors: [],
      mutedPubkeys: new Set(),
      relayLists: {
        [fav]: { pubkey: fav, read: [], write: ['wss://fav.example.com'], created_at: 100, fetchedAt: 100 },
        [follow1]: { pubkey: follow1, read: [], write: ['wss://f1.example.com'], created_at: 100, fetchedAt: 100 },
        [follow2]: { pubkey: follow2, read: [], write: ['wss://f2.example.com'], created_at: 100, fetchedAt: 100 },
      },
      fallbackReadRelays: [],
      getHealthWeight: () => 1,
      maxSockets: 1,
    })

    // With maxSockets = 1, higher weight (6 vs 3) guarantees the favorite's relay wins
    expect([...plan.livePlanByRelay.keys()]).toEqual(['wss://fav.example.com'])
    expect(plan.coveredAuthorsByRelay.get('wss://fav.example.com')?.has(fav)).toBe(true)
  })

  it('computes 2x favorite WoT weights, collective follow mutes, hop-3 exclusions, and preserves v1 snapshot extensions', () => {
    const owner = '0'.repeat(64)
    const fav = '1'.repeat(64)
    const followA = '2'.repeat(64)
    const followB = '3'.repeat(64)
    const hop2ByFav = '4'.repeat(64)
    const hop2Spammer = '5'.repeat(64)
    const hop3Candidate = '6'.repeat(64)

    const makeEv = (kind: number, pubkey: string, tags: string[][], created_at = 100): Event => ({
      id: `${pubkey.slice(0, 6)}${kind}${created_at}`.padEnd(64, 'a').slice(0, 64),
      kind,
      pubkey,
      created_at,
      tags,
      content: '',
      sig: '0'.repeat(128),
    })

    const contactEvents: Event[] = [
      makeEv(3, followA, [['p', hop2Spammer]]),
      makeEv(3, fav, [['p', hop2ByFav]]),
    ]

    const snap = buildWotGraphFromContactLists({
      ownerPubkey: owner,
      follows: [followA, followB],
      favorites: [fav],
      contactEvents,
    })

    // Favorite itself is treated as hop-1 (excluded from 2-hop) and vouch weight is 2x
    expect(snap.entries[fav]).toBeUndefined()
    expect(snap.entries[hop2ByFav]).toEqual({ vouches: 2, by: [fav] })
    expect(snap.entries[hop2Spammer]).toEqual({ vouches: 1, by: [followA] })

    // Collective follow mute lists (fav weighted 2x + followA weighted 1x = 3 mutes)
    const muteEvents: Event[] = [
      makeEv(10000, fav, [
        ['p', hop2Spammer],
        ['p', hop2Spammer], // duplicate ignored
        ['p', followB], // direct follow protected in evaluateWotStatus
      ]),
      makeEv(10000, followA, [['p', hop2Spammer]]),
    ]
    const { muteCounts, mutesCrawled } = buildCollectiveMuteCounts({
      ownerPubkey: owner,
      follows: [followA, followB],
      favorites: [fav],
      muteEvents,
    })
    expect(mutesCrawled).toBe(2)
    expect(muteCounts[hop2Spammer]).toBe(3)

    // Hop-3 excludes owner, hop-1 (follows + favorites), and hop-2
    const hop3Entries = computeHop3Entries({
      ownerPubkey: owner,
      follows: [followA, followB],
      favorites: [fav],
      hop2Entries: snap.entries,
      hop2ContactEvents: [
        makeEv(3, hop2ByFav, [
          ['p', owner],
          ['p', fav],
          ['p', followA],
          ['p', hop2Spammer],
          ['p', hop3Candidate],
        ]),
      ],
    })
    expect(Object.keys(hop3Entries)).toEqual([hop3Candidate])
    expect(hop3Entries[hop3Candidate]).toEqual({ vouches: 1, by: [hop2ByFav] })

    // evaluateWotStatus checks favorite hop-1 immunity, collective mute down-ranking, and hop-3
    const favEval = evaluateWotStatus({
      targetPubkey: fav,
      myPubkey: owner,
      followsSet: new Set([followA, followB]),
      favoritesSet: new Set([fav]),
      entries: snap.entries,
      hop3Entries,
      muteCounts: { [fav]: 99 },
      minVouches: 2,
      collectiveMuteDownrank: true,
      collectiveMuteThreshold: 3,
    })
    expect(favEval.trusted).toBe(true)
    expect(favEval.hop).toBe(1)
    expect(favEval.isFavorite).toBe(true)

    const spamEval = evaluateWotStatus({
      targetPubkey: hop2Spammer,
      myPubkey: owner,
      followsSet: new Set([followA, followB]),
      entries: snap.entries,
      hop3Entries,
      muteCounts,
      minVouches: 1,
      collectiveMuteDownrank: true,
      collectiveMuteThreshold: 3,
    })
    expect(spamEval.trusted).toBe(false)
    expect(spamEval.downrankedByMutes).toBe(true)
    expect(spamEval.mutedByFollows).toBe(3)

    const hop3Eval = evaluateWotStatus({
      targetPubkey: hop3Candidate,
      myPubkey: owner,
      followsSet: new Set([followA, followB]),
      entries: snap.entries,
      hop3Entries,
      muteCounts,
      minVouches: 1,
    })
    expect(hop3Eval.hop).toBe(3)
    expect(hop3Eval.vouches).toBe(1)

    // Snapshot v1 JSON round-trip preserves hop3Entries, muteCounts, mutesCrawled, and crawlMethod
    const serialized = serializeWotSnapshot({
      ...snap,
      hop3Entries,
      muteCounts,
      mutesCrawled,
      crawlMethod: 'negentropy',
    })
    const parsed = parseWotSnapshotJson(serialized, owner)
    expect(parsed?.crawlMethod).toBe('negentropy')
    expect(parsed?.mutesCrawled).toBe(2)
    expect(parsed?.muteCounts?.[hop2Spammer]).toBe(3)
    expect(parsed?.hop3Entries?.[hop3Candidate]?.vouches).toBe(1)
  })

  it('encodes/decodes NIP-77 Negentropy varints, fingerprints, and reconciles IdList and Fingerprint frames', async () => {
    for (const n of [0, 1, 127, 128, 16384, 1734000000]) {
      const enc = new Uint8Array(encodeVarint(n))
      const dec = decodeVarint(enc, 0)
      expect(dec.value).toBe(n)
      expect(dec.next).toBe(enc.length)
    }

    const itemA: NegentropyItem = { createdAt: 1700000100, id: '1'.repeat(64) }
    const itemB: NegentropyItem = { createdAt: 1700000200, id: '2'.repeat(64) }
    const itemC: NegentropyItem = { createdAt: 1700000300, id: '3'.repeat(64) }

    const fp1 = await computeNegentropyFingerprint([itemA, itemB])
    const fp2 = await computeNegentropyFingerprint([itemA, itemB])
    expect(fp1).toHaveLength(16)
    expect(fp1).toEqual(fp2)

    // Remote sends an IdList containing [itemB, itemC]; local has [itemA, itemB]
    const remoteInit = await encodeInitialNegentropyMessage([itemB, itemC])
    const rec = await reconcileNegentropyMessage([itemA, itemB], remoteInit)
    expect(rec.nextMsgHex).toBeNull()
    expect(rec.needIds).toEqual([itemC.id])
    expect(rec.haveIds).toEqual([itemA.id])

    // Identical fingerprint frame resolves immediately with Skip (nextMsgHex === null)
    const fpHex = Array.from(fp1, (b) => b.toString(16).padStart(2, '0')).join('')
    const fpFrameHex = `61000001${fpHex}`
    const fpMatch = await reconcileNegentropyMessage([itemA, itemB], fpFrameHex)
    expect(fpMatch.nextMsgHex).toBeNull()
    expect(fpMatch.needIds).toEqual([])
  })

  it('parses, validates, expires, clears, and builds NIP-38 kind:30315 user status events', () => {
    const pk = 'a'.repeat(64)
    const nowSec = 1_750_000_000

    const validMusic = parseUserStatusEvent({
      id: '1'.repeat(64),
      kind: KIND_USER_STATUS,
      pubkey: pk,
      created_at: nowSec - 10,
      tags: [
        ['d', 'music'],
        ['r', 'https://music.stevehodl.de/track/123'],
        ['expiration', String(nowSec + 600)],
      ],
      content: 'Satoshi Shuffle - nostrp3',
      sig: '0'.repeat(128),
    })
    expect(validMusic).toMatchObject({
      pubkey: pk,
      type: 'music',
      content: 'Satoshi Shuffle - nostrp3',
      url: 'https://music.stevehodl.de/track/123',
      expiration: nowSec + 600,
    })
    expect(isUserStatusActive(validMusic, nowSec)).toBe(true)
    expect(isUserStatusActive(validMusic, nowSec + 601)).toBe(false)

    // Unsafe r URLs are stripped fail-closed
    const unsafeUrl = parseUserStatusEvent({
      id: '2'.repeat(64),
      kind: KIND_USER_STATUS,
      pubkey: pk,
      created_at: nowSec,
      tags: [
        ['d', 'music'],
        ['r', 'javascript:alert(1)'],
      ],
      content: 'Track',
      sig: '0'.repeat(128),
    })
    expect(unsafeUrl?.url).toBeUndefined()

    const localIpUrl = parseUserStatusEvent({
      id: '3'.repeat(64),
      kind: KIND_USER_STATUS,
      pubkey: pk,
      created_at: nowSec,
      tags: [
        ['d', 'general'],
        ['r', 'http://127.0.0.1:8080/internal'],
      ],
      content: 'Testing',
      sig: '0'.repeat(128),
    })
    expect(localIpUrl?.url).toBeUndefined()

    // Empty-content status acts as a tombstone clearing older active status
    const activeGeneral: Event = {
      id: '4'.repeat(64),
      kind: KIND_USER_STATUS,
      pubkey: pk,
      created_at: nowSec - 50,
      tags: [['d', 'general']],
      content: 'Working on Fire Wisp',
      sig: '0'.repeat(128),
    }
    const clearGeneral: Event = {
      id: '5'.repeat(64),
      kind: KIND_USER_STATUS,
      pubkey: pk,
      created_at: nowSec,
      tags: [['d', 'general']],
      content: '',
      sig: '0'.repeat(128),
    }
    useStatusStore.getState().ingestStatusEvents([activeGeneral])
    expect(isUserStatusActive(useStatusStore.getState().statuses[pk]?.general, nowSec)).toBe(true)
    useStatusStore.getState().ingestStatusEvents([clearGeneral])
    expect(isUserStatusActive(useStatusStore.getState().statuses[pk]?.general, nowSec)).toBe(false)
    // Stale event cannot resurrect a cleared status
    useStatusStore.getState().ingestStatusEvents([activeGeneral])
    expect(isUserStatusActive(useStatusStore.getState().statuses[pk]?.general, nowSec)).toBe(false)

    const built = buildUserStatusEventTemplate({
      type: 'general',
      content: '  Online on Fire Wisp  ',
      url: 'https://firewisp.de',
      expirationSec: nowSec + 3600,
      createdAt: nowSec,
    })
    expect(built).toEqual({
      kind: KIND_USER_STATUS,
      created_at: nowSec,
      tags: [
        ['d', 'general'],
        ['r', 'https://firewisp.de/'],
        ['expiration', String(nowSec + 3600)],
      ],
      content: 'Online on Fire Wisp',
    })
  })
})
