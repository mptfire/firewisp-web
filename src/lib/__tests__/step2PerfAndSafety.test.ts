import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { verifyEventPow } from '../crypto/nip13'
import {
  clearContentCachesForTests,
  encodeNpubCached,
  parseNoteContent,
} from '../nostr/content'
import { containsNsecSecret } from '../nostr/nsecGuard'
import {
  checkReplaceableOverwrite,
  confirmReplaceableOverwrite,
  recordReplaceableBaseline,
  resetReplaceableBaselinesForTests,
} from '../nostr/replaceableBaseline'
import {
  createGuardedWebSocket,
  getPendingSocketCount,
  resetPendingSocketsForTests,
  WS_MAX_PENDING,
} from '../nostr/wsGuard'

describe('Step 2 perf, reliability & safety', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetPendingSocketsForTests()
    resetReplaceableBaselinesForTests()
    clearContentCachesForTests()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('wsGuard', () => {
    class MockWebSocket {
      readyState = 0
      closed = false
      private listeners = new Map<string, Array<() => void>>()
      constructor(_url: string | URL, _protocols?: string | string[]) {}
      addEventListener(type: 'open' | 'close' | 'error', fn: () => void) {
        const list = this.listeners.get(type) ?? []
        list.push(fn)
        this.listeners.set(type, list)
      }
      emit(type: 'open' | 'close' | 'error') {
        if (type === 'open') this.readyState = 1
        if (type === 'close') this.readyState = 3
        for (const fn of this.listeners.get(type) ?? []) fn()
      }
      close() {
        this.closed = true
        this.emit('close')
      }
    }

    it('closes stuck CONNECTING sockets after deadline and ignores already-OPEN sockets', () => {
      const Guarded = createGuardedWebSocket(MockWebSocket, 1000)!
      const stuck = new Guarded('wss://dead.example') as unknown as MockWebSocket
      const healthy = new Guarded('wss://live.example') as unknown as MockWebSocket
      expect(getPendingSocketCount()).toBe(2)

      healthy.emit('open')
      expect(getPendingSocketCount()).toBe(1)

      vi.advanceTimersByTime(1000)
      expect(stuck.closed).toBe(true)
      expect(healthy.closed).toBe(false)
      expect(getPendingSocketCount()).toBe(0)
    })

    it('reaps oldest pending socket when MAX_PENDING is reached', () => {
      const Guarded = createGuardedWebSocket(MockWebSocket, 15_000)!
      const created: MockWebSocket[] = []
      for (let i = 0; i < WS_MAX_PENDING + 2; i++) {
        created.push(new Guarded(`wss://relay-${i}.example`) as unknown as MockWebSocket)
      }
      expect(created[0].closed).toBe(true)
      expect(created[1].closed).toBe(true)
      expect(created[WS_MAX_PENDING + 1].closed).toBe(false)
      expect(getPendingSocketCount()).toBeLessThanOrEqual(WS_MAX_PENDING)
    })
  })

  describe('replaceableBaseline', () => {
    const pk = 'a'.repeat(64)

    it('warns on >=50% shrink with >=10 lost entries, ignores small unfollows', () => {
      recordReplaceableBaseline(pk, 3, 100)
      expect(checkReplaceableOverwrite(pk, 3, 95)).toBeNull()

      const shrink = checkReplaceableOverwrite(pk, 3, 40)
      expect(shrink?.reason).toBe('shrink')
      expect(shrink?.prevCount).toBe(100)
      expect(shrink?.nextCount).toBe(40)
    })

    it('warns on >=100 and >=2x follow spike and on blank profile overwrite', () => {
      recordReplaceableBaseline(pk, 3, 30)
      const spike = checkReplaceableOverwrite(pk, 3, 250)
      expect(spike?.reason).toBe('spike')
      expect(confirmReplaceableOverwrite(null)).toBe(true)
      expect(confirmReplaceableOverwrite(spike)).toBe(true)

      recordReplaceableBaseline(pk, 0, 5)
      const blank = checkReplaceableOverwrite(pk, 0, 0)
      expect(blank?.reason).toBe('blank-profile')
      expect(checkReplaceableOverwrite(pk, 0, 2)).toBeNull()
    })
  })

  describe('nsecGuard', () => {
    it('blocks nsec1 secrets while allowing public Bech32 identifiers and ncryptsec', () => {
      const sk = generateSecretKey()
      const pk = getPublicKey(sk)
      const nsec = nip19.nsecEncode(sk)
      const npub = nip19.npubEncode(pk)
      const note = nip19.noteEncode('b'.repeat(64))
      const nevent = nip19.neventEncode({ id: 'b'.repeat(64) })
      const naddr = nip19.naddrEncode({ kind: 30311, pubkey: pk, identifier: 'live' })

      expect(containsNsecSecret(nsec)).toBe(true)
      expect(containsNsecSecret(`here is my key: ${nsec.toUpperCase()}!`)).toBe(true)
      expect(containsNsecSecret(npub)).toBe(false)
      expect(containsNsecSecret(note)).toBe(false)
      expect(containsNsecSecret(nevent)).toBe(false)
      expect(containsNsecSecret(naddr)).toBe(false)
      expect(containsNsecSecret(`ncryptsec1${'q'.repeat(58)}`)).toBe(false)
    })
  })

  describe('content parsing, imeta dim & LRU caches', () => {
    it('parses valid imeta dim, ignores invalid dim, and caches by event id', () => {
      const evId = 'c'.repeat(64)
      const first = parseNoteContent({
        id: evId,
        content: 'Look at https://cdn.example.com/photo.jpg and https://cdn.example.com/bad.jpg',
        tags: [
          ['imeta', 'url https://cdn.example.com/photo.jpg', 'dim 1920x1080', 'alt nice pic'],
          ['imeta', 'url https://cdn.example.com/bad.jpg', 'dim 999999x0'],
        ],
      })
      expect(first.media[0]).toMatchObject({
        url: 'https://cdn.example.com/photo.jpg',
        width: 1920,
        height: 1080,
        alt: 'nice pic',
      })
      expect(first.media[1].width).toBeUndefined()
      expect(first.media[1].height).toBeUndefined()

      // Calling again with same 64-hex id returns the cached parsed object reference
      const second = parseNoteContent({
        id: evId,
        content: 'Look at https://cdn.example.com/photo.jpg and https://cdn.example.com/bad.jpg',
        tags: [],
      })
      expect(second).toBe(first)
    })

    it('caches encodeNpubCached and verifyEventPow cleanly', () => {
      const pk = getPublicKey(generateSecretKey())
      expect(encodeNpubCached(pk)).toBe(nip19.npubEncode(pk))
      expect(encodeNpubCached(pk.toUpperCase())).toBe(nip19.npubEncode(pk))
      expect(verifyEventPow('0000' + 'a'.repeat(60), [['nonce', '1', '16']])).toBe(16)
      expect(verifyEventPow('0000' + 'a'.repeat(60), [['nonce', '1', '16']])).toBe(16)
    })
  })
})
