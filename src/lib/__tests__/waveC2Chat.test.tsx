// @vitest-environment jsdom
import { finalizeEvent, generateSecretKey, getEventHash } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatBlossomUploadToast, uploadToBlossom } from '../nostr/blossom'
import { findMatchingMessageIds } from '../nostr/chatUi'
import {
  clearAllChatMeta,
  clearChatMeta,
  groupDmConversations,
  loadChatMeta,
  loadChatPrefs,
  parseDmConversationRoute,
  saveChatMeta,
  saveChatPrefs,
} from '../nostr/dmView'
import {
  createGiftWrappedDmFile,
  createGiftWrappedGroupDm,
  createGiftWrappedGroupDmReaction,
  KIND_DM_FILE,
  KIND_DM_RUMOR,
  KIND_GIFT_WRAP,
  KIND_SEAL,
  makeDmRoomKey,
  unwrapGiftWrapPayload,
} from '../nostr/nip17'
import {
  classifySafeEncryptedPreview,
  decryptNip17FileBytes,
  encryptFileForNip17,
} from '../nostr/nip17File'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

describe('Wave C2 — Group DMs, NIP-17 Encrypted Files, Thread Search, Pin/Mute & Blossom Fallback', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    clearAllChatMeta()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useNostrStore.setState({
      dms: [],
      dmReactions: {},
      userDmRelays: [],
      userReadRelays: [],
      userWriteRelays: [],
      relayLists: {},
    })
  })

  it('round-trips 3-party NIP-17 Group DMs, subject, replies, and reactions with shared canonical room keys and spoof protection', async () => {
    const alice = new LocalKeySigner(generateSecretKey())
    const bob = new LocalKeySigner(generateSecretKey())
    const carol = new LocalKeySigner(generateSecretKey())
    const mallory = new LocalKeySigner(generateSecretKey())

    const { recipientWraps, selfWrap, dm } = await createGiftWrappedGroupDm(
      alice,
      [bob.pubkey, carol.pubkey],
      'Meet at block 950000',
      { subject: 'Builders Room' },
    )

    expect(recipientWraps).toHaveLength(2)
    expect(dm.isGroupDm).toBe(true)
    expect(dm.subject).toBe('Builders Room')

    const bobWrap = recipientWraps.find((w) => w.pubkey === bob.pubkey)?.wrap
    const carolWrap = recipientWraps.find((w) => w.pubkey === carol.pubkey)?.wrap
    expect(bobWrap).toBeDefined()
    expect(carolWrap).toBeDefined()

    const aliceUnwrapped = await unwrapGiftWrapPayload(selfWrap, alice)
    const bobUnwrapped = await unwrapGiftWrapPayload(bobWrap!, bob)
    const carolUnwrapped = await unwrapGiftWrapPayload(carolWrap!, carol)

    expect(aliceUnwrapped?.type).toBe('dm')
    expect(bobUnwrapped?.type).toBe('dm')
    expect(carolUnwrapped?.type).toBe('dm')

    if (
      aliceUnwrapped?.type === 'dm' &&
      bobUnwrapped?.type === 'dm' &&
      carolUnwrapped?.type === 'dm'
    ) {
      expect(aliceUnwrapped.dm.peerPubkey).toBe(makeDmRoomKey([bob.pubkey, carol.pubkey], alice.pubkey))
      expect(bobUnwrapped.dm.peerPubkey).toBe(makeDmRoomKey([alice.pubkey, carol.pubkey], bob.pubkey))
      expect(carolUnwrapped.dm.peerPubkey).toBe(makeDmRoomKey([alice.pubkey, bob.pubkey], carol.pubkey))
      expect(bobUnwrapped.dm.subject).toBe('Builders Room')
      expect(carolUnwrapped.dm.isGroupDm).toBe(true)
      expect(parseDmConversationRoute(aliceUnwrapped.dm.peerPubkey)).toBe(aliceUnwrapped.dm.peerPubkey)

      const aliceConvs = groupDmConversations([aliceUnwrapped.dm], new Set())
      expect(aliceConvs).toHaveLength(1)
      expect(aliceConvs[0].isGroup).toBe(true)
      expect(aliceConvs[0].subject).toBe('Builders Room')
    }

    // Group DM reaction from Bob to Alice + Carol
    const reactOut = await createGiftWrappedGroupDmReaction(
      bob,
      [alice.pubkey, carol.pubkey],
      dm.id,
      '🔥',
    )
    expect(reactOut.recipientWraps).toHaveLength(2)
    const aliceReactWrap = reactOut.recipientWraps.find((w) => w.pubkey === alice.pubkey)?.wrap
    const unwrappedReact = await unwrapGiftWrapPayload(aliceReactWrap!, alice)
    expect(unwrappedReact?.type).toBe('reaction')
    if (unwrappedReact?.type === 'reaction') {
      expect(unwrappedReact.reaction.peerPubkey).toBe(dm.peerPubkey)
      expect(unwrappedReact.reaction.targetMessageId).toBe(dm.id)
      expect(unwrappedReact.reaction.emoji).toBe('🔥')
    }

    // Negative control: Mallory tries to spoof Alice inside a Group DM seal to Bob
    const forgedRumor = {
      kind: KIND_DM_RUMOR,
      pubkey: alice.pubkey,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['p', bob.pubkey],
        ['p', carol.pubkey],
      ],
      content: 'Spoofed group message',
    }
    const forgedSeal = await mallory.signEvent({
      kind: KIND_SEAL,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: await mallory.nip44Encrypt(
        bob.pubkey,
        JSON.stringify({ ...forgedRumor, id: getEventHash(forgedRumor) }),
      ),
    })
    const ephemSk = generateSecretKey()
    const convKey = nip44.v2.utils.getConversationKey(ephemSk, bob.pubkey)
    const forgedWrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', bob.pubkey]],
        content: nip44.v2.encrypt(JSON.stringify(forgedSeal), convKey),
      },
      ephemSk,
    )
    expect(await unwrapGiftWrapPayload(forgedWrap, bob)).toBeNull()
  })

  it('encrypts, gift-wraps (kind:15), SHA-256-verifies, and decrypts files while rejecting tampering and unsafe previews', async () => {
    const alice = new LocalKeySigner(generateSecretKey())
    const bob = new LocalKeySigner(generateSecretKey())
    const rawText = 'Confidential Bitcoin specification PDF payload'
    const payload = new Blob([rawText], { type: 'application/pdf' })

    const encrypted = await encryptFileForNip17(payload, 'application/pdf', '../secret/spec.pdf')
    expect(encrypted.meta.encryptionAlgorithm).toBe('aes-gcm')
    expect(encrypted.meta.originalSha256).toHaveLength(64)
    expect(encrypted.meta.encryptedSha256).toHaveLength(64)
    expect(encrypted.meta.fileName).toBe('.._secret_spec.pdf')

    const fileMeta = {
      ...encrypted.meta,
      url: 'https://blossom.mypathtofire.de/deadbeef.bin',
    }
    const { recipientWraps, dm } = await createGiftWrappedDmFile(
      alice,
      [bob.pubkey],
      fileMeta,
    )
    expect(dm.kind).toBe(KIND_DM_FILE)
    expect(dm.encryptedFile?.fileName).toBe('.._secret_spec.pdf')

    const unwrapped = await unwrapGiftWrapPayload(recipientWraps[0].wrap, bob)
    expect(unwrapped?.type).toBe('dm')
    expect(unwrapped?.type === 'dm' && unwrapped.dm.kind).toBe(KIND_DM_FILE)
    if (unwrapped?.type === 'dm' && unwrapped.dm.encryptedFile) {
      const decrypted = await decryptNip17FileBytes(
        encrypted.ciphertextBytes,
        unwrapped.dm.encryptedFile,
      )
      expect(new TextDecoder().decode(decrypted.bytes)).toBe(rawText)

      // Tamper 1 byte of ciphertext -> x hash mismatch must fail closed
      const tampered = new Uint8Array(encrypted.ciphertextBytes)
      tampered[0] ^= 0xff
      await expect(
        decryptNip17FileBytes(tampered, unwrapped.dm.encryptedFile),
      ).rejects.toThrow(/Encrypted file hash mismatch/)

      // Tampered ox expected hash -> ox mismatch must fail closed
      await expect(
        decryptNip17FileBytes(encrypted.ciphertextBytes, {
          ...unwrapped.dm.encryptedFile,
          originalSha256: '0'.repeat(64),
        }),
      ).rejects.toThrow(/Decrypted file hash mismatch/)
    }

    // Active content types must never be treated as inline image previews
    expect(classifySafeEncryptedPreview('image/svg+xml')).toBe('file')
    expect(classifySafeEncryptedPreview('text/html')).toBe('file')
    expect(classifySafeEncryptedPreview('image/png')).toBe('image')
    expect(classifySafeEncryptedPreview('video/mp4')).toBe('video')
    expect(classifySafeEncryptedPreview('audio/mpeg')).toBe('audio')
  })

  it('supports in-thread message/filename search and account-isolated Pin/Mute preferences', () => {
    const matches = findMatchingMessageIds(
      [
        { id: 'm1', content: 'Hello Nostr world' },
        { id: 'm2', content: 'https://blossom.example/blob.bin', fileName: 'Bitcoin_Whitepaper.pdf' },
        { id: 'm3', content: 'NOSTR relays look fast' },
      ],
      'nostr',
    )
    expect(matches).toEqual(['m1', 'm3'])
    expect(
      findMatchingMessageIds(
        [{ id: 'm2', content: 'https://blossom.example/blob.bin', fileName: 'Bitcoin_Whitepaper.pdf' }],
        'whitepaper',
      ),
    ).toEqual(['m2'])
    expect(findMatchingMessageIds([{ id: 'm1', content: 'abc' }], '   ')).toEqual([])

    const alice = 'a'.repeat(64)
    const bob = 'b'.repeat(64)
    const carol = 'c'.repeat(64)
    const roomKey = makeDmRoomKey([bob, carol], alice)
    const nip29Key = "group:wss://groups.0xchat.com'bitcoin-dev"

    saveChatMeta(alice, {
      lastReadByPeer: { [roomKey]: 1700000123 },
      acceptedPeers: [roomKey],
    })
    saveChatPrefs(alice, {
      pinnedThreads: [bob, roomKey, nip29Key],
      mutedThreads: [roomKey, nip29Key],
    })
    saveChatPrefs(bob, {
      pinnedThreads: [carol],
      mutedThreads: [],
    })

    // Ensure loadChatMeta keeps exact { lastReadByPeer, acceptedPeers } contract
    expect(loadChatMeta(alice)).toEqual({
      lastReadByPeer: { [roomKey]: 1700000123 },
      acceptedPeers: [roomKey],
    })
    expect(loadChatPrefs(alice)).toEqual({
      pinnedThreads: [bob, roomKey, nip29Key],
      mutedThreads: [roomKey, nip29Key],
    })
    expect(loadChatPrefs(bob)).toEqual({
      pinnedThreads: [carol],
      mutedThreads: [],
    })

    clearChatMeta(alice)
    expect(loadChatMeta(alice)).toEqual({ lastReadByPeer: {}, acceptedPeers: [] })
    expect(loadChatPrefs(alice)).toEqual({ pinnedThreads: [], mutedThreads: [] })
    // Bob's account prefs remain untouched
    expect(loadChatPrefs(bob).pinnedThreads).toEqual([carol])
  })

  it('routes multi-recipient Group DMs and encrypted files per kind:10050 without leaking NIP-42 AUTH to recipients', async () => {
    const alice = new LocalKeySigner(generateSecretKey())
    const bobSigner = new LocalKeySigner(generateSecretKey())
    const carolSigner = new LocalKeySigner(generateSecretKey())

    useAuthStore.setState({ signer: alice, pubkey: alice.pubkey, method: 'local' })
    useSettingsStore.setState({ strictRelayOnly: false })
    useNostrStore.setState({
      userDmRelays: ['wss://alice-inbox.example'],
      userReadRelays: ['wss://read.example'],
      userWriteRelays: ['wss://write.example'],
    })

    const room = makeDmRoomKey([bobSigner.pubkey, carolSigner.pubkey], alice.pubkey)

    const bobRelayEv = await bobSigner.signEvent({
      kind: 10050,
      created_at: 2000,
      tags: [['relay', 'wss://bob-dm.example']],
      content: '',
    })
    const carolRelayEv = await carolSigner.signEvent({
      kind: 10050,
      created_at: 2000,
      tags: [['relay', 'wss://carol-dm.example']],
      content: '',
    })

    vi.spyOn(nostrPool, 'query').mockImplementation(async (_relays, filter) => {
      if (filter.kinds?.includes(10050)) {
        return [bobRelayEv, carolRelayEv]
      }
      return []
    })

    const publishCalls: Array<{ relays: string[]; hasOnAuth: boolean }> = []
    vi.spyOn(nostrPool, 'publish').mockImplementation(async (relays, _ev, opts) => {
      publishCalls.push({ relays, hasOnAuth: Boolean(opts?.onauth) })
      return relays.map((relay) => ({ relay, ok: true }))
    })

    const sent = await useNostrStore.getState().sendDm(room, 'Hello group!', { subject: 'Alpha' })
    expect(sent.isGroupDm).toBe(true)
    expect(sent.subject).toBe('Alpha')
    expect(publishCalls).toHaveLength(3)

    const bobCall = publishCalls.find((c) => c.relays.includes('wss://bob-dm.example'))
    const carolCall = publishCalls.find((c) => c.relays.includes('wss://carol-dm.example'))
    const selfCall = publishCalls.find((c) => c.relays.includes('wss://alice-inbox.example'))

    expect(bobCall?.hasOnAuth).toBe(false)
    expect(carolCall?.hasOnAuth).toBe(false)
    expect(selfCall?.hasOnAuth).toBe(true)

    // Verify sendDmFile also works for multi-recipient rooms and keeps NIP-42 isolated
    publishCalls.length = 0
    const enc = await encryptFileForNip17(new Blob(['hello']), 'text/plain', 'note.txt')
    const sentFile = await useNostrStore.getState().sendDmFile(room, {
      ...enc.meta,
      url: 'https://blossom.mypathtofire.de/abc123.bin',
    })
    expect(sentFile.kind).toBe(KIND_DM_FILE)
    expect(publishCalls.filter((c) => !c.hasOnAuth)).toHaveLength(2)
    expect(publishCalls.filter((c) => c.hasOnAuth)).toHaveLength(1)
  })

  it('surfaces exact primary Blossom failure reason on fallback upload toast', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    const payload = new Blob(['encrypted-or-media'], { type: 'application/octet-stream' })

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      if (url.startsWith('https://blossom.mypathtofire.de')) {
        return new Response('Unauthorized', {
          status: 401,
          headers: { 'X-Reason': 'Invalid signature' },
        })
      }
      return new Response(
        JSON.stringify({
          url: 'https://blossom.nostr.build/fallback.bin',
          size: payload.size,
          type: 'application/octet-stream',
        }),
        { status: 200 },
      )
    }

    const res = await uploadToBlossom(
      payload,
      'application/octet-stream',
      signer,
      ['https://blossom.mypathtofire.de', 'https://blossom.nostr.build'],
      fakeFetch,
    )
    expect(res.server).toBe('https://blossom.nostr.build')
    expect(res.fallbackFrom).toEqual({
      server: 'https://blossom.mypathtofire.de',
      host: 'blossom.mypathtofire.de',
      reason: '/upload: Invalid signature',
    })
    expect(formatBlossomUploadToast(res)).toBe(
      'blossom.mypathtofire.de failed (/upload: Invalid signature) — uploaded to blossom.nostr.build',
    )

    // Primary success has no fallbackFrom and formats cleanly
    const directRes = await uploadToBlossom(
      payload,
      'application/octet-stream',
      signer,
      ['https://blossom.nostr.build'],
      fakeFetch,
    )
    expect(directRes.fallbackFrom).toBeUndefined()
    expect(formatBlossomUploadToast(directRes)).toBe('Uploaded to blossom.nostr.build')
  })
})
