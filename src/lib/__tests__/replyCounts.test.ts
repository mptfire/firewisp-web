import { afterEach, describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

function signed(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = 1_796_256_160,
): Event {
  return finalizeEvent({ kind, content, tags, created_at: createdAt }, sk)
}

function resetStores() {
  useNostrStore.getState().resetUserState()
  useNostrStore.setState({ events: {}, replyCounts: {}, follows: [] })
  useAuthStore.setState({ pubkey: null })
  useSettingsStore.setState({
    spamFilterEnabled: true,
    mutedPubkeys: [],
    mutedHashtags: [],
    mutedWords: [],
    privateMutedPubkeys: [],
    privateMutedHashtags: [],
    privateMutedWords: [],
  })
}

describe('replyCounts spam/mute filtering and getCachedReplies index', () => {
  afterEach(() => {
    resetStores()
  })

  it('excludes homoglyph ETH airdrop spam replies from replyCounts when spamFilterEnabled is true', () => {
    const skAuthor = generateSecretKey()
    const skSpam1 = generateSecretKey()
    const skSpam2 = generateSecretKey()
    const authorPub = getPublicKey(skAuthor)

    const parent = signed(skAuthor, 1, 'The new player is totally rebuilt and rocks!', [], 100)
    const spam1 = signed(
      skSpam1,
      1,
      '🪂 FreΕ ETΗ for Αctive WАllets — AI Audit Passed\n\nEntᎬr your ЕtᎻereum address',
      [
        ['e', parent.id, '', 'root'],
        ['p', authorPub],
      ],
      101,
    )
    const spam2 = signed(
      skSpam2,
      1,
      '💰 MАx ClАim: AI GaᏚ & AcТiviΤy Bond Drop\n\nᎬntΕr your EthΕrᎬuΜ address',
      [
        ['e', parent.id, '', 'root'],
        ['p', authorPub],
      ],
      102,
    )

    useNostrStore.getState().ingestEventsBatch([parent, spam1, spam2])
    const s = useNostrStore.getState()

    expect(s.replyCounts[parent.id] ?? 0).toBe(0)
    // Raw events remain cached for inspection, but excluded from replyCounts
    expect(s.events[spam1.id]).toBeDefined()
    expect(s.events[spam2.id]).toBeDefined()
  })

  it('excludes muted pubkeys and muted word replies from replyCounts', () => {
    const skAuthor = generateSecretKey()
    const skMutedPk = generateSecretKey()
    const skMutedWord = generateSecretKey()
    const mutedPub = getPublicKey(skMutedPk)

    useSettingsStore.setState({
      mutedPubkeys: [mutedPub],
      mutedWords: ['forbiddenphrase'],
    })

    const parent = signed(skAuthor, 1, 'Parent post', [], 100)
    const byMutedPk = signed(skMutedPk, 1, 'Looks cool', [['e', parent.id, '', 'reply']], 101)
    const byMutedWord = signed(
      skMutedWord,
      1,
      'Check out this ForbiddenPhrase right now',
      [['e', parent.id, '', 'reply']],
      102,
    )

    useNostrStore.getState().ingestEventsBatch([parent, byMutedPk, byMutedWord])
    expect(useNostrStore.getState().replyCounts[parent.id] ?? 0).toBe(0)
  })

  it('counts legitimate, followed, and own replies and returns cached replies sorted ascending', () => {
    const skMe = generateSecretKey()
    const skFollowed = generateSecretKey()
    const skStranger = generateSecretKey()
    const myPub = getPublicKey(skMe)
    const followedPub = getPublicKey(skFollowed)

    useAuthStore.setState({ pubkey: myPub })
    useNostrStore.setState({ follows: [followedPub] })

    const parent = signed(skMe, 1, 'Release thread', [], 100)
    const replyLate = signed(skStranger, 1, 'Nice work!', [['e', parent.id, '', 'reply']], 130)
    // Followed reply contains spam-like phrase but is exempt because author is followed
    const replyFollowed = signed(
      skFollowed,
      1,
      'free eth joke from your follow',
      [['e', parent.id, '', 'reply']],
      110,
    )
    const replyMine = signed(
      skMe,
      1,
      'wallet audit self note',
      [['e', parent.id, '', 'reply']],
      120,
    )

    useNostrStore.getState().ingestEventsBatch([parent, replyLate, replyFollowed, replyMine])
    const s = useNostrStore.getState()

    expect(s.replyCounts[parent.id]).toBe(3)
    expect(s.getCachedReplies(parent.id).map((r) => r.id)).toEqual([
      replyFollowed.id,
      replyMine.id,
      replyLate.id,
    ])
  })

  it('does not decrement replyCounts when a previously-excluded spam reply is deleted via kind:5', () => {
    const skAuthor = generateSecretKey()
    const skSpam = generateSecretKey()
    const skReal = generateSecretKey()

    const parent = signed(skAuthor, 1, 'Thread root', [], 100)
    const realReply = signed(skReal, 1, 'Genuine reply here', [['e', parent.id, '', 'reply']], 101)
    const spamReply = signed(
      skSpam,
      1,
      '🪂 FreΕ ETΗ for Αctive WАllets — AI Audit Passed',
      [['e', parent.id, '', 'root']],
      102,
    )
    const spamDel = signed(skSpam, 5, 'retract', [['e', spamReply.id]], 103)

    useNostrStore.getState().ingestEventsBatch([parent, realReply, spamReply])
    expect(useNostrStore.getState().replyCounts[parent.id]).toBe(1)
    expect(useNostrStore.getState().getCachedReplies(parent.id).map((r) => r.id)).toEqual([
      realReply.id,
      spamReply.id,
    ])

    useNostrStore.getState().ingestEventsBatch([spamDel])
    expect(useNostrStore.getState().replyCounts[parent.id]).toBe(1)
    expect(useNostrStore.getState().getCachedReplies(parent.id).map((r) => r.id)).toEqual([
      realReply.id,
    ])
  })

  it('decrements replyCounts and removes from getCachedReplies when a legitimate reply is deleted', () => {
    const skAuthor = generateSecretKey()
    const skBob = generateSecretKey()

    const parent = signed(skAuthor, 1, 'Root post', [], 100)
    const bobReply = signed(skBob, 1, 'Hello world', [['e', parent.id, '', 'reply']], 101)
    const bobDel = signed(skBob, 5, 'delete', [['e', bobReply.id]], 102)

    useNostrStore.getState().ingestEventsBatch([parent, bobReply])
    expect(useNostrStore.getState().replyCounts[parent.id]).toBe(1)
    expect(useNostrStore.getState().getCachedReplies(parent.id).map((r) => r.id)).toEqual([
      bobReply.id,
    ])

    useNostrStore.getState().ingestEventsBatch([bobDel])
    expect(useNostrStore.getState().replyCounts[parent.id]).toBe(0)
    expect(useNostrStore.getState().getCachedReplies(parent.id)).toEqual([])
  })

  it('counts non-muted replies normally when spamFilterEnabled is false', () => {
    const skAuthor = generateSecretKey()
    const skBot = generateSecretKey()

    useSettingsStore.setState({ spamFilterEnabled: false })

    const parent = signed(skAuthor, 1, 'Post', [], 100)
    const botReply = signed(
      skBot,
      1,
      '🪂 FreΕ ETΗ for Αctive WАllets — AI Audit Passed',
      [['e', parent.id, '', 'root']],
      101,
    )

    useNostrStore.getState().ingestEventsBatch([parent, botReply])
    expect(useNostrStore.getState().replyCounts[parent.id]).toBe(1)
  })
})
