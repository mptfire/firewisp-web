// @vitest-environment jsdom
import { finalizeEvent, generateSecretKey, getEventHash } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  aggregateChatReactions,
  formatReplyPreviewText,
  isGroupedWithPrevious,
} from '../nostr/chatUi'
import {
  createGiftWrappedDm,
  createGiftWrappedDmReaction,
  KIND_DM_REACTION,
  KIND_DM_RUMOR,
  KIND_GIFT_WRAP,
  KIND_SEAL,
  unwrapGiftWrapPayload,
} from '../nostr/nip17'
import {
  KIND_GROUP_CHAT_MESSAGE,
  KIND_GROUP_REACTION,
  parseGroupMessageEvent,
  parseGroupReactionEvent,
} from '../nostr/nip29'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useGroupsStore } from '../store/useGroupsStore'

describe('Wave C1 — Chat Replies, Reactions, and Thread Ergonomics', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useGroupsStore.getState().resetGroups()
  })

  it('round-trips NIP-17 replyToId + NIP-30 tags through createGiftWrappedDm and unwrapGiftWrapPayload', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const alice = new LocalKeySigner(aliceSk)
    const bob = new LocalKeySigner(bobSk)
    const parentId = 'a'.repeat(64)

    const { recipientWrap, selfWrap, dm } = await createGiftWrappedDm(
      alice,
      bob.pubkey,
      'Agreed :lfg:',
      {
        replyToId: parentId,
        extraTags: [
          ['emoji', 'lfg', 'https://firewisp.de/emotes/lfg.webp'],
          ['p', 'b'.repeat(64)], // must be ignored in 1:1 DM builder
        ],
      },
    )

    expect(dm.replyToId).toBe(parentId)
    expect(dm.tags).toEqual([
      ['p', bob.pubkey],
      ['e', parentId],
      ['emoji', 'lfg', 'https://firewisp.de/emotes/lfg.webp'],
    ])

    const unwrappedPeer = await unwrapGiftWrapPayload(recipientWrap, bob)
    expect(unwrappedPeer?.type).toBe('dm')
    if (unwrappedPeer?.type === 'dm') {
      expect(unwrappedPeer.dm.id).toBe(dm.id)
      expect(unwrappedPeer.dm.replyToId).toBe(parentId)
      expect(unwrappedPeer.dm.content).toBe('Agreed :lfg:')
      expect(unwrappedPeer.dm.tags).toEqual([
        ['p', bob.pubkey],
        ['e', parentId],
        ['emoji', 'lfg', 'https://firewisp.de/emotes/lfg.webp'],
      ])
    }

    const unwrappedSelf = await unwrapGiftWrapPayload(selfWrap, alice)
    expect(unwrappedSelf?.type).toBe('dm')
    if (unwrappedSelf?.type === 'dm') {
      expect(unwrappedSelf.dm.replyToId).toBe(parentId)
      expect(unwrappedSelf.dm.peerPubkey).toBe(bob.pubkey)
    }
  })

  it('round-trips NIP-17 kind:7 reactions and rejects spoofed rumor authors fail-closed', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const mallorySk = generateSecretKey()
    const alice = new LocalKeySigner(aliceSk)
    const bob = new LocalKeySigner(bobSk)
    const targetMsgId = 'c'.repeat(64)

    const { recipientWrap, reaction } = await createGiftWrappedDmReaction(
      alice,
      bob.pubkey,
      targetMsgId,
      ':firewisp:',
      { emojiUrl: 'https://firewisp.de/emotes/firewisp.webp' },
    )

    expect(reaction.emoji).toBe(':firewisp:')
    expect(reaction.emojiUrl).toBe('https://firewisp.de/emotes/firewisp.webp')
    expect(reaction.targetMessageId).toBe(targetMsgId)

    const unwrapped = await unwrapGiftWrapPayload(recipientWrap, bob)
    expect(unwrapped?.type).toBe('reaction')
    if (unwrapped?.type === 'reaction') {
      expect(unwrapped.reaction.targetMessageId).toBe(targetMsgId)
      expect(unwrapped.reaction.senderPubkey).toBe(alice.pubkey)
      expect(unwrapped.reaction.emoji).toBe(':firewisp:')
      expect(unwrapped.reaction.emojiUrl).toBe('https://firewisp.de/emotes/firewisp.webp')
    }

    // Negative control: seal signed by Mallory wrapping a kind:7 rumor claiming Alice's pubkey
    const spoofedRumor = {
      kind: KIND_DM_REACTION,
      pubkey: alice.pubkey,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['p', bob.pubkey],
        ['e', targetMsgId],
      ],
      content: '❤️',
    }
    const spoofedRumorWithId = { ...spoofedRumor, id: getEventHash(spoofedRumor) }
    const mallorySigner = new LocalKeySigner(mallorySk)
    const encryptedRumor = await mallorySigner.nip44Encrypt(
      bob.pubkey,
      JSON.stringify(spoofedRumorWithId),
    )
    const spoofedSeal = await mallorySigner.signEvent({
      kind: KIND_SEAL,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: encryptedRumor,
    })
    const ephemSk = generateSecretKey()
    const convKey = nip44.v2.utils.getConversationKey(ephemSk, bob.pubkey)
    const forgedWrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', bob.pubkey]],
        content: nip44.v2.encrypt(JSON.stringify(spoofedSeal), convKey),
      },
      ephemSk,
    )
    expect(await unwrapGiftWrapPayload(forgedWrap, bob)).toBeNull()

    // Sanity ensure normal kind:14 empty rumor sig rejection still holds
    const badSigRumor = {
      kind: KIND_DM_RUMOR,
      pubkey: mallorySigner.pubkey,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['p', bob.pubkey]],
      content: 'hi',
      sig: 'deadbeef',
    }
    const badSeal = await mallorySigner.signEvent({
      kind: KIND_SEAL,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: await mallorySigner.nip44Encrypt(bob.pubkey, JSON.stringify(badSigRumor)),
    })
    const ephem2 = generateSecretKey()
    const badWrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', bob.pubkey]],
        content: nip44.v2.encrypt(
          JSON.stringify(badSeal),
          nip44.v2.utils.getConversationKey(ephem2, bob.pubkey),
        ),
      },
      ephem2,
    )
    expect(await unwrapGiftWrapPayload(badWrap, bob)).toBeNull()
  })

  it('parses NIP-29 group replyToId (q / e) and group reactions (kind:7), and publishes q tags on reply', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const relay = 'wss://groups.example.com'
    const parentId = 'd'.repeat(64)
    const parentPubkey = 'e'.repeat(64)

    const qReplyEv = finalizeEvent(
      {
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['h', 'bitcoin-dev'],
          ['q', parentId, relay, parentPubkey],
        ],
        content: 'Nice catch',
      },
      sk,
    )
    expect(parseGroupMessageEvent(qReplyEv, relay)?.replyToId).toBe(parentId)

    const eReplyEv = finalizeEvent(
      {
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['h', 'bitcoin-dev'],
          ['e', parentId],
        ],
        content: 'Fallback e tag',
      },
      sk,
    )
    expect(parseGroupMessageEvent(eReplyEv, relay)?.replyToId).toBe(parentId)

    const reactionEv = finalizeEvent(
      {
        kind: KIND_GROUP_REACTION,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['h', 'bitcoin-dev'],
          ['e', parentId],
          ['emoji', 'hodl', 'https://firewisp.de/emotes/hodl.webp'],
        ],
        content: ':hodl:',
      },
      sk,
    )
    const parsedReaction = parseGroupReactionEvent(reactionEv, relay)
    expect(parsedReaction).toMatchObject({
      groupId: 'bitcoin-dev',
      targetMessageId: parentId,
      emoji: ':hodl:',
      emojiUrl: 'https://firewisp.de/emotes/hodl.webp',
    })

    // Test useGroupsStore.sendGroupMessage includes ['q', ...]
    useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
    let publishedEvent: any = null
    vi.spyOn(nostrPool, 'publish').mockImplementation(async (_relays, ev) => {
      publishedEvent = ev
      return [{ relay, ok: true }]
    })

    const sent = await useGroupsStore
      .getState()
      .sendGroupMessage(
        { id: 'bitcoin-dev', relay },
        'Reply inside group',
        { replyTo: { id: parentId, pubkey: parentPubkey } },
      )
    expect(sent.replyToId).toBe(parentId)
    expect(publishedEvent.tags).toContainEqual(['q', parentId, relay, parentPubkey])
  })

  it('groups consecutive messages, aggregates deduplicated reactions, and formats reply previews', () => {
    const alice = 'a'.repeat(64)
    const bob = 'b'.repeat(64)

    expect(
      isGroupedWithPrevious(
        { sender: alice, createdAt: 1000 },
        { sender: alice, createdAt: 1120 },
        true,
      ),
    ).toBe(true)
    expect(
      isGroupedWithPrevious(
        { sender: alice, createdAt: 1000 },
        { sender: alice, createdAt: 1300 },
        true,
      ),
    ).toBe(false)
    expect(
      isGroupedWithPrevious(
        { sender: alice, createdAt: 1000 },
        { sender: alice, createdAt: 1050 },
        false,
      ),
    ).toBe(false)
    expect(
      isGroupedWithPrevious(
        { sender: alice, createdAt: 1000 },
        { sender: bob, createdAt: 1020 },
        true,
      ),
    ).toBe(false)

    const agg = aggregateChatReactions(
      [
        { senderPubkey: alice, emoji: '🔥' },
        { senderPubkey: alice, emoji: '🔥' }, // duplicate by Alice must be ignored
        { senderPubkey: bob, emoji: '🔥' },
        { senderPubkey: bob, emoji: '❤️' },
      ],
      alice,
    )
    expect(agg).toEqual([
      { emoji: '🔥', count: 2, reactedByMe: true, senders: [alice, bob] },
      { emoji: '❤️', count: 1, reactedByMe: false, senders: [bob] },
    ])

    expect(formatReplyPreviewText('https://cdn.example.com/photo.png')).toBe('Media attachment')
    expect(formatReplyPreviewText('line 1\n  line 2', 40)).toBe('line 1 line 2')
    expect(formatReplyPreviewText('abcdefghij', 6)).toBe('abcde…')
  })
})
