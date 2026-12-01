import { afterEach, describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import {
  isEventDeleted as checkDeletionHelper,
  makeScopedDeletionKey,
  MAX_PENDING_EVENT_DELETIONS,
} from '../nostr/deletions'
import { useNostrStore } from '../store/useNostrStore'

function signed(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = 1_795_800_000,
): Event {
  return finalizeEvent({ kind, content, tags, created_at: createdAt }, sk)
}

describe('Pubkey-Scoped Pending NIP-09 Deletion Tracking', () => {
  afterEach(() => {
    useNostrStore.getState().resetUserState()
  })

  it('blocks pre-arrival censorship: Bob kind:5 arriving BEFORE Alice note cannot delete Alice note', () => {
    const skAlice = generateSecretKey()
    const skBob = generateSecretKey()
    const bobPub = getPublicKey(skBob)

    const aliceNote = signed(skAlice, 1, 'Alice authentic post', [], 100)
    const bobForgedDel = signed(skBob, 5, 'censor', [['e', aliceNote.id]], 101)

    // Batch 1: Bob's forged kind:5 arrives first (target unseen)
    useNostrStore.getState().ingestEventsBatch([bobForgedDel])
    let state = useNostrStore.getState()
    expect(state.confirmedDeletedIds[aliceNote.id]).toBeUndefined()
    expect(state.pendingEventDeletions[makeScopedDeletionKey(bobPub, aliceNote.id)]).toBe(true)
    // Bare-ID lookup must return false (unconfirmed)
    expect(state.isEventDeleted(aliceNote.id)).toBe(false)
    // Full-event lookup for Alice must return false (pubkey mismatch)
    expect(state.isEventDeleted(aliceNote)).toBe(false)

    // Batch 2: Alice's real note arrives later -> accepted intact
    useNostrStore.getState().ingestEventsBatch([aliceNote])
    state = useNostrStore.getState()
    expect(state.events[aliceNote.id]?.content).toBe('Alice authentic post')
    expect(state.confirmedDeletedIds[aliceNote.id]).toBeUndefined()
  })

  it('honors legitimate pre-arrival kind:5 and promotes pending -> confirmed when target arrives', () => {
    const skAlice = generateSecretKey()
    const alicePub = getPublicKey(skAlice)

    const aliceNote = signed(skAlice, 1, 'regretted post', [], 100)
    const aliceDel = signed(skAlice, 5, 'delete', [['e', aliceNote.id]], 101)

    // Batch 1: Deletion arrives before original note
    useNostrStore.getState().ingestEventsBatch([aliceDel])
    let state = useNostrStore.getState()
    const scopedKey = makeScopedDeletionKey(alicePub, aliceNote.id)
    expect(state.pendingEventDeletions[scopedKey]).toBe(true)
    expect(state.isEventDeleted(aliceNote)).toBe(true)

    // Batch 2: Delayed original note arrives from slow relay -> dropped & promoted
    useNostrStore.getState().ingestEventsBatch([aliceNote])
    state = useNostrStore.getState()
    expect(state.events[aliceNote.id]).toBeUndefined()
    expect(state.confirmedDeletedIds[aliceNote.id]).toBe(true)
    expect(state.deletedEventIds[aliceNote.id]).toBe(true)
    expect(state.pendingEventDeletions[scopedKey]).toBeUndefined()
  })

  it('is order-independent within a single batch and prevents engagement pollution', () => {
    const skAlice = generateSecretKey()
    const parentNote = signed(skAlice, 1, 'parent', [], 100)
    const aliceReply = signed(skAlice, 1, 'reply', [['e', parentNote.id, '', 'reply']], 101)
    const aliceDel = signed(skAlice, 5, 'delete', [['e', aliceReply.id]], 102)

    useNostrStore.getState().ingestEventsBatch([parentNote, aliceReply, aliceDel])
    const orderA = {
      hasParent: Boolean(useNostrStore.getState().events[parentNote.id]),
      hasReply: Boolean(useNostrStore.getState().events[aliceReply.id]),
      replyCount: useNostrStore.getState().replyCounts[parentNote.id] ?? 0,
      confirmed: useNostrStore.getState().confirmedDeletedIds[aliceReply.id],
    }

    useNostrStore.getState().resetUserState()
    useNostrStore.getState().ingestEventsBatch([aliceDel, parentNote, aliceReply])
    const orderB = {
      hasParent: Boolean(useNostrStore.getState().events[parentNote.id]),
      hasReply: Boolean(useNostrStore.getState().events[aliceReply.id]),
      replyCount: useNostrStore.getState().replyCounts[parentNote.id] ?? 0,
      confirmed: useNostrStore.getState().confirmedDeletedIds[aliceReply.id],
    }

    for (const snap of [orderA, orderB]) {
      expect(snap.hasParent).toBe(true)
      expect(snap.hasReply).toBe(false)
      expect(snap.replyCount).toBe(0)
      expect(snap.confirmed).toBe(true)
    }
  })

  it('removes engagement counts and feed items when already-ingested events are later deleted by their author', () => {
    const skAlice = generateSecretKey()
    const skBob = generateSecretKey()

    const note = signed(skAlice, 1, 'post', [], 100)
    const bobLike = signed(skBob, 7, '+', [['e', note.id]], 101)
    const bobUnlike = signed(skBob, 5, 'unlike', [['e', bobLike.id]], 102)
    const aliceSelfDel = signed(skAlice, 5, 'delete note', [['e', note.id]], 103)

    useNostrStore.getState().ingestEventsBatch([note, bobLike])
    useNostrStore.setState({
      forYouFeedIds: [note.id],
      pendingFeedIds: {
        ...useNostrStore.getState().pendingFeedIds,
        foryou: [note.id],
      },
    })
    expect(useNostrStore.getState().events[bobLike.id]).toBeDefined()
    expect(useNostrStore.getState().reactionCounts[note.id]).toBe(1)

    // Delete reaction -> reaction purged & reactionCounts decremented to 0
    useNostrStore.getState().ingestEventsBatch([bobUnlike])
    expect(useNostrStore.getState().events[bobLike.id]).toBeUndefined()
    expect(useNostrStore.getState().reactionCounts[note.id]).toBe(0)
    expect(useNostrStore.getState().confirmedDeletedIds[bobLike.id]).toBe(true)

    // Delete note -> purged from events, forYouFeedIds, and pendingFeedIds.foryou
    useNostrStore.getState().ingestEventsBatch([aliceSelfDel])
    expect(useNostrStore.getState().events[note.id]).toBeUndefined()
    expect(useNostrStore.getState().forYouFeedIds).toEqual([])
    expect(useNostrStore.getState().pendingFeedIds.foryou).toEqual([])
  })

  it('enforces NIP-09 `a`-tag author ownership and created_at ceiling for addressable events', () => {
    const skAlice = generateSecretKey()
    const skBob = generateSecretKey()
    const alicePub = getPublicKey(skAlice)
    const coord = `30023:${alicePub}:my-article`

    const v1 = signed(skAlice, 30023, 'draft v1', [['d', 'my-article']], 100)
    const v2 = signed(skAlice, 30023, 'republished v2', [['d', 'my-article']], 200)
    const bobForgedAddrDel = signed(skBob, 5, 'forged', [['a', coord]], 150)
    const aliceAddrDel = signed(skAlice, 5, 'delete v1', [['a', coord]], 150)

    // Bob cannot delete Alice's addressable coordinate
    useNostrStore.getState().ingestEventsBatch([bobForgedAddrDel, v1])
    expect(useNostrStore.getState().events[v1.id]).toBeDefined()
    expect(useNostrStore.getState().addressDeletions[coord]).toBeUndefined()

    // Alice deletes coordinate at t=150 -> v1 (t=100) purged, v2 (t=200) allowed
    useNostrStore.getState().ingestEventsBatch([aliceAddrDel])
    expect(useNostrStore.getState().events[v1.id]).toBeUndefined()
    expect(useNostrStore.getState().addressDeletions[coord]).toBe(150)

    useNostrStore.getState().ingestEventsBatch([v2])
    expect(useNostrStore.getState().events[v2.id]?.content).toBe('republished v2')
  })

  it('prevents a kind:5 event from deleting another kind:5 event and caps pending spam', () => {
    const skAlice = generateSecretKey()
    const del1 = signed(skAlice, 5, 'first', [['e', 'a'.repeat(64)]], 100)
    const del2 = signed(skAlice, 5, 'delete-del1', [['e', del1.id]], 101)

    useNostrStore.getState().ingestEventsBatch([del1, del2])
    const s = useNostrStore.getState()
    expect(
      checkDeletionHelper(del1, {
        confirmedDeletedIds: s.confirmedDeletedIds,
        pendingEventDeletions: s.pendingEventDeletions,
        addressDeletions: s.addressDeletions,
      }),
    ).toBe(false)

    // FIFO cap check under heavy spam (30 events x 200 unique tags = 6,000 > 5,000 cap)
    const spamBatch: Event[] = []
    for (let i = 0; i < 30; i++) {
      const tags: string[][] = []
      for (let j = 0; j < 200; j++) {
        const idx = (i * 200 + j).toString(16).padStart(64, '0')
        tags.push(['e', idx])
      }
      spamBatch.push(signed(skAlice, 5, 'spam', tags, 200 + i))
    }
    useNostrStore.getState().ingestEventsBatch(spamBatch)
    expect(Object.keys(useNostrStore.getState().pendingEventDeletions).length).toBeLessThanOrEqual(
      MAX_PENDING_EVENT_DELETIONS,
    )
  })
})
