import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { sha256Hex } from '../nostr/blossom'
import {
  buildFailoverCandidateUrls,
  clearBlossomFailoverCacheForTests,
  resolveBlossomFailover,
} from '../nostr/blossomFailover'
import { extractImetaMap, parseNoteContent } from '../nostr/content'
import {
  extractHiddenWordsFromEvent,
  parseHiddenWordsListRef,
} from '../nostr/hiddenWordsLists'
import {
  createNwcBackupEvent,
  decryptNwcBackupEvent,
  KIND_NIP78_APP_DATA,
  NWC_BACKUP_D_TAG,
} from '../nostr/nwcBackup'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'
import { evaluateNoteSpam, isFastReplyBot } from '../nostr/spamFilter'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

function makeEvent(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  created_at = 1_700_000_000,
): Event {
  return finalizeEvent({ kind, content, tags, created_at }, sk)
}

describe('Fire Wisp non-bloat protocol features', () => {
  beforeEach(() => {
    clearBlossomFailoverCacheForTests()
    useSettingsStore.setState({
      subscribedWordLists: [],
      mutedWords: [],
      privateMutedWords: [],
      mutedPubkeys: [],
      privateMutedPubkeys: [],
      mutedHashtags: [],
      privateMutedHashtags: [],
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useNostrStore.setState({
      follows: [],
      rawFollowsEvent: null,
      userReadRelays: [],
      userWriteRelays: [],
    })
  })

  describe('Hide reply bots timing heuristic', () => {
    it('flags unfollowed fast replies within threshold and spares slow, followed, own, and DM events', () => {
      const parentSk = generateSecretKey()
      const botSk = generateSecretKey()
      const friendSk = generateSecretKey()
      const mySk = generateSecretKey()
      const friendPk = getPublicKey(friendSk)
      const myPk = getPublicKey(mySk)
      const parentTime = 1_700_000_000

      const fastBotReply = makeEvent(
        botSk,
        1,
        'Nice post!',
        [['e', 'a'.repeat(64), '', 'reply']],
        parentTime + 3,
      )
      expect(
        isFastReplyBot(fastBotReply, parentTime, {
          myPubkey: myPk,
          follows: new Set([friendPk]),
          maxSeconds: 5,
        }),
      ).toBe(true)

      const verdict = evaluateNoteSpam(fastBotReply, {
        myPubkey: myPk,
        follows: new Set([friendPk]),
        parentCreatedAt: parentTime,
        replyBotMaxSeconds: 5,
      })
      expect(verdict.isSpam).toBe(true)
      expect(verdict.reasons).toContain('fast reply bot')

      // Slow human reply (> 5s)
      const slowReply = makeEvent(
        botSk,
        1,
        'Thoughtful reply',
        [['e', 'a'.repeat(64), '', 'reply']],
        parentTime + 12,
      )
      expect(
        isFastReplyBot(slowReply, parentTime, { myPubkey: myPk, maxSeconds: 5 }),
      ).toBe(false)

      // Followed account replying in 1s is never hidden
      const friendFastReply = makeEvent(
        friendSk,
        1,
        'First!',
        [['e', 'a'.repeat(64), '', 'reply']],
        parentTime + 1,
      )
      expect(
        isFastReplyBot(friendFastReply, parentTime, {
          myPubkey: myPk,
          follows: new Set([friendPk]),
          maxSeconds: 5,
        }),
      ).toBe(false)

      // Own reply in 0s is never hidden
      const ownFastReply = makeEvent(
        mySk,
        1,
        'Adding context',
        [['e', 'a'.repeat(64), '', 'reply']],
        parentTime,
      )
      expect(
        isFastReplyBot(ownFastReply, parentTime, { myPubkey: myPk, maxSeconds: 5 }),
      ).toBe(false)

      // Top-level note and DMs are never flagged
      const topLevel = makeEvent(botSk, 1, 'Standalone note', [], parentTime + 1)
      expect(isFastReplyBot(topLevel, parentTime, { myPubkey: myPk, maxSeconds: 5 })).toBe(false)

      const dm = makeEvent(
        botSk,
        4,
        'secret',
        [['e', 'a'.repeat(64)]],
        parentTime + 1,
      )
      expect(isFastReplyBot(dm, parentTime, { myPubkey: myPk, maxSeconds: 5 })).toBe(false)

      // Disabled when maxSeconds is 0
      expect(
        isFastReplyBot(fastBotReply, parentTime, { myPubkey: myPk, maxSeconds: 0 }),
      ).toBe(false)
    })
  })

  describe('NIP-44 encrypted NWC relay backup (NIP-78)', () => {
    const validUri =
      'nostr+walletconnect://' +
      'b'.repeat(64) +
      '?relay=wss%3A%2F%2Frelay.firewisp.de&secret=' +
      'c'.repeat(64)

    it('encrypts and decrypts using the cross-platform kind-30078 d=nwc-wallet-backup format', async () => {
      const sk = generateSecretKey()
      const signer = new LocalKeySigner(sk)
      const ev = await createNwcBackupEvent(signer, validUri)

      expect(ev.kind).toBe(KIND_NIP78_APP_DATA)
      expect(ev.tags.find((t) => t[0] === 'd')?.[1]).toBe(NWC_BACKUP_D_TAG)
      expect(ev.tags.find((t) => t[0] === 'encryption')?.[1]).toBe('nip44')
      expect(ev.content).not.toContain('nostr+walletconnect://')

      const decrypted = await decryptNwcBackupEvent(signer, ev)
      expect(decrypted).toBe(validUri)
    })

    it('fails closed on wrong d-tag, foreign author, invalid signature, or non-NWC plaintext', async () => {
      const sk = generateSecretKey()
      const otherSk = generateSecretKey()
      const signer = new LocalKeySigner(sk)
      const otherSigner = new LocalKeySigner(otherSk)

      const ev = await createNwcBackupEvent(signer, validUri)
      expect(await decryptNwcBackupEvent(otherSigner, ev)).toBeNull()

      const tamperedSig: Event = { ...ev, sig: '0'.repeat(128) }
      expect(await decryptNwcBackupEvent(signer, tamperedSig)).toBeNull()

      const wrongDTag = await signer.signEvent({
        kind: KIND_NIP78_APP_DATA,
        created_at: 1_700_000_000,
        tags: [['d', 'other-tag']],
        content: ev.content,
      })
      expect(await decryptNwcBackupEvent(signer, wrongDTag)).toBeNull()

      const badPayload = await signer.signEvent({
        kind: KIND_NIP78_APP_DATA,
        created_at: 1_700_000_000,
        tags: [['d', NWC_BACKUP_D_TAG]],
        content: await signer.nip44Encrypt(signer.pubkey, 'https://not-nwc.example'),
      })
      expect(await decryptNwcBackupEvent(signer, badPayload)).toBeNull()
    })
  })

  describe('Blossom BUD-03 failover and imeta size extraction', () => {
    it('extracts size and sha256 from imeta tags', () => {
      const hash = 'd'.repeat(64)
      const url = `https://blossom.firewisp.de/${hash}.mp4`
      const imeta = extractImetaMap([
        ['imeta', `url ${url}`, 'm video/mp4', `x ${hash}`, 'size 13002342'],
      ])
      expect(imeta.get(url)?.size).toBe(13002342)
      expect(imeta.get(url)?.sha256).toBe(hash)

      const parsed = parseNoteContent({
        content: `Check video ${url}`,
        tags: [['imeta', `url ${url}`, 'm video/mp4', `x ${hash}`, 'size 13002342']],
      })
      expect(parsed.media[0]?.size).toBe(13002342)
      expect(parsed.media[0]?.sha256).toBe(hash)
    })

    it('recovers a valid SHA-256-matched blob from mirror Blossom servers and rejects tampered bytes', async () => {
      const payload = new TextEncoder().encode('authentic-image-bytes')
      const expectedHash = await sha256Hex(payload)
      const failedUrl = `https://dead.blossom.example/${expectedHash}.png`

      const candidates = buildFailoverCandidateUrls({
        failedUrl,
        sha256: expectedHash,
        authorServers: ['https://mirror1.example', 'https://dead.blossom.example'],
      })
      expect(candidates.some((u) => u.startsWith('https://dead.blossom.example'))).toBe(false)
      expect(candidates[0]).toBe(`https://mirror1.example/${expectedHash}.png`)

      const authorSk = generateSecretKey()
      const authorPk = getPublicKey(authorSk)
      const bud03Event = makeEvent(authorSk, 10063, '', [
        ['server', 'https://bad-hash.example'],
        ['server', 'https://good-mirror.example'],
      ])
      vi.spyOn(nostrPool, 'query').mockResolvedValueOnce([bud03Event])

      const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input)
        if (u.startsWith('https://bad-hash.example/')) {
          return new Response(new TextEncoder().encode('tampered-bytes'), {
            status: 200,
            headers: { 'content-type': 'image/png' },
          })
        }
        if (u.startsWith('https://good-mirror.example/')) {
          return new Response(payload, {
            status: 200,
            headers: { 'content-type': 'image/png' },
          })
        }
        return new Response(null, { status: 404 })
      })

      const recovered = await resolveBlossomFailover({
        failedUrl,
        sha256: expectedHash,
        authorPubkey: authorPk,
        readRelays: ['wss://relay.firewisp.de'],
        fetchImpl: fetchMock as unknown as typeof fetch,
      })

      expect(recovered).not.toBeNull()
      expect(recovered?.host).toBe('good-mirror.example')
      expect(recovered?.sha256).toBe(expectedHash)
    })
  })

  describe('Subscribable Hidden Words Lists', () => {
    it('parses naddr1 and coordinate refs, extracts words/domains, and mutes matching notes live', () => {
      const pk = 'e'.repeat(64)
      const naddr = nip19.naddrEncode({
        kind: 30001,
        pubkey: pk,
        identifier: 'scam-words',
      })
      const refFromNaddr = parseHiddenWordsListRef(naddr)
      expect(refFromNaddr).toEqual({
        kind: 30001,
        pubkey: pk,
        dTag: 'scam-words',
        coordinate: `30001:${pk}:scam-words`,
      })

      const refFromCoord = parseHiddenWordsListRef(`30001:${pk}:scam-words`)
      expect(refFromCoord?.coordinate).toBe(`30001:${pk}:scam-words`)

      const sk = generateSecretKey()
      const listEv = makeEvent(sk, 30001, '', [
        ['d', 'scam-words'],
        ['title', 'Anti-Scam Words'],
        ['word', 'pumpgroup'],
        ['r', 'https://scam.example.org/drop'],
      ])
      const extracted = extractHiddenWordsFromEvent(listEv)
      expect(extracted.title).toBe('Anti-Scam Words')
      expect(extracted.words).toContain('pumpgroup')
      expect(extracted.words).toContain('scam.example.org')

      useSettingsStore.getState().upsertSubscribedWordList({
        coordinate: `30001:${getPublicKey(sk)}:scam-words`,
        kind: 30001,
        pubkey: getPublicKey(sk),
        dTag: 'scam-words',
        title: extracted.title,
        words: extracted.words,
        updatedAt: listEv.created_at,
      })

      const noteWithSubscribedWord = makeEvent(
        generateSecretKey(),
        1,
        'Join our pumpgroup today!',
      )
      expect(useNostrStore.getState().isEventMuted(noteWithSubscribedWord)).toBe(true)
    })
  })

  describe('Diff-only NIP-65 save and bulk followMany', () => {
    it('skips publishing kind-10002 when read/write relay sets have not changed', async () => {
      const sk = generateSecretKey()
      const signer = new LocalKeySigner(sk)
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
      useNostrStore.setState({
        userReadRelays: ['wss://relay.firewisp.de'],
        userWriteRelays: ['wss://relay.firewisp.de'],
      })
      const pubSpy = vi.spyOn(nostrPool, 'publish')

      const res = await useNostrStore
        .getState()
        .publishRelayList([{ url: 'wss://relay.firewisp.de', read: true, write: true }])

      expect(res.skipped).toBe(true)
      expect(pubSpy).not.toHaveBeenCalled()
    })

    it('follows multiple new members in one kind-3 event via followMany', async () => {
      const sk = generateSecretKey()
      const signer = new LocalKeySigner(sk)
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })

      const existingPk = '1'.repeat(64)
      const newPk1 = '2'.repeat(64)
      const newPk2 = '3'.repeat(64)
      const baseKind3 = makeEvent(sk, 3, '', [['p', existingPk]], 1_700_000_000)
      useNostrStore.setState({
        follows: [existingPk],
        rawFollowsEvent: baseKind3,
        userWriteRelays: ['wss://relay.firewisp.de'],
      })

      const publishedEvents: Event[] = []
      vi.spyOn(nostrPool, 'query').mockResolvedValue([])
      vi.spyOn(nostrPool, 'publish').mockImplementation(async (_relays, ev) => {
        publishedEvents.push(ev)
        return [{ relay: 'wss://relay.firewisp.de', ok: true }]
      })

      const added = await useNostrStore
        .getState()
        .followMany([existingPk, newPk1, newPk2, signer.pubkey])

      expect(added).toBe(2)
      expect(publishedEvents).toHaveLength(1)
      expect(publishedEvents[0].kind).toBe(3)
      const pTags = publishedEvents[0].tags.filter((t) => t[0] === 'p').map((t) => t[1])
      expect(pTags).toEqual([existingPk, newPk1, newPk2])
      expect(useNostrStore.getState().follows).toEqual([existingPk, newPk1, newPk2])
    })
  })
})
