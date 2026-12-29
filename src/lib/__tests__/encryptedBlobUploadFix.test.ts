import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  BLOSSOM_OCTET_STREAM_UNSUPPORTED_CODE,
  ENCRYPTED_BLOB_FALLBACK_SERVER,
  clearBlossomServerCapabilitiesForTests,
  isDefaultBlossomServerList,
  isEncryptedBlobUploadUnsupportedError,
  sha256Hex,
  uploadToBlossom,
} from '../nostr/blossom'
import {
  createGiftWrappedGroupDm,
  parseNip17FileMeta,
  unwrapGiftWrapPayload,
} from '../nostr/nip17'
import { DEFAULT_BLOSSOM_SERVERS } from '../constants'
import { LocalKeySigner } from '../nostr/signer'

/**
 * 2026-12-19 fix: E2E-encrypted DM attachments (AES-GCM ciphertext, application/octet-stream) were
 * rejected 415 by default Blossom servers, so pasting an image in a 1:1 DM failed (and an upstream
 * 415 without CORS caused the toast to show only "Failed to fetch").
 * - default (uncustomised) server list + octet-stream => append the octet-stream-capable fallback
 * - custom user server list is NEVER extended
 * - all-fail octet-stream throws a specific error the UI uses for a "Retry as Plain" consent action
 */
function makeSigner() {
  return new LocalKeySigner(generateSecretKey())
}

describe('encrypted (application/octet-stream) Blossom upload fix', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    clearBlossomServerCapabilitiesForTests()
  })

  it('isDefaultBlossomServerList: true for empty/default pair in any order, false for customs', () => {
    expect(isDefaultBlossomServerList([])).toBe(true)
    expect(isDefaultBlossomServerList([...DEFAULT_BLOSSOM_SERVERS])).toBe(true)
    expect(isDefaultBlossomServerList([...DEFAULT_BLOSSOM_SERVERS].reverse())).toBe(true)
    expect(isDefaultBlossomServerList(['https://blossom.nostr.build'])).toBe(false)
    expect(isDefaultBlossomServerList(['https://my.blossom.example', DEFAULT_BLOSSOM_SERVERS[1]])).toBe(false)
  })

  it('default server list + octet-stream: appends blossom.ditto.pub and succeeds there', async () => {
    const signer = makeSigner()
    const payload = new Blob([new Uint8Array(64).fill(7)], { type: 'application/octet-stream' })
    const hash = await sha256Hex(await payload.arrayBuffer())
    const urls: string[] = []
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      urls.push(url)
      if (url.startsWith(ENCRYPTED_BLOB_FALLBACK_SERVER)) {
        return new Response(
          JSON.stringify({
            url: `${ENCRYPTED_BLOB_FALLBACK_SERVER}/${hash}.bin`,
            sha256: hash,
            size: payload.size,
            type: 'application/octet-stream',
          }),
          { status: 200 },
        )
      }
      return new Response('File type not allowed, unsupported', { status: 415 })
    }
    try {
      const res = await uploadToBlossom(payload, 'application/octet-stream', signer, DEFAULT_BLOSSOM_SERVERS, fakeFetch)
      expect(res.server).toBe(ENCRYPTED_BLOB_FALLBACK_SERVER)
      expect(urls).toEqual([
        `${DEFAULT_BLOSSOM_SERVERS[0]}/upload`,
        `${DEFAULT_BLOSSOM_SERVERS[1]}/upload`,
        `${ENCRYPTED_BLOB_FALLBACK_SERVER}/upload`,
      ])
    } finally {
      signer.destroy()
    }
  })

  it('custom user server list: octet-stream upload never gets the fallback appended', async () => {
    const signer = makeSigner()
    const payload = new Blob([new Uint8Array(32).fill(9)], { type: 'application/octet-stream' })
    const urls: string[] = []
    const fakeFetch: typeof fetch = async (input) => {
      urls.push(String(input))
      return new Response('unsupported', { status: 415 })
    }
    try {
      await expect(
        uploadToBlossom(payload, 'application/octet-stream', signer, ['https://my.blossom.example'], fakeFetch),
      ).rejects.toMatchObject({ code: BLOSSOM_OCTET_STREAM_UNSUPPORTED_CODE })
      expect(urls).toEqual(['https://my.blossom.example/upload'])
      expect(urls.some((u) => u.includes('ditto.pub'))).toBe(false)
    } finally {
      signer.destroy()
    }
  })

  it('image/png on the default list: no octet-stream fallback server is added', async () => {
    const signer = makeSigner()
    const payload = new Blob(['png-bytes'], { type: 'image/png' })
    const urls: string[] = []
    const fakeFetch: typeof fetch = async (input) => {
      urls.push(String(input))
      return new Response('nope', { status: 415 })
    }
    try {
      await expect(uploadToBlossom(payload, 'image/png', signer, DEFAULT_BLOSSOM_SERVERS, fakeFetch)).rejects.toThrow()
      expect(urls.some((u) => u.includes('ditto.pub'))).toBe(false)
    } finally {
      signer.destroy()
    }
  })

  it('all candidates failing octet-stream throws the clear unsupported-encrypted-upload error', async () => {
    const signer = makeSigner()
    const payload = new Blob([new Uint8Array(40).fill(3)], { type: 'application/octet-stream' })
    const fakeFetch: typeof fetch = async () => new Response('File type not allowed', { status: 415 })
    try {
      let caught: unknown
      try {
        await uploadToBlossom(payload, 'application/octet-stream', signer, DEFAULT_BLOSSOM_SERVERS, fakeFetch)
      } catch (e) {
        caught = e
      }
      expect(caught).toBeInstanceOf(Error)
      expect((caught as Error).message).toContain('do not accept encrypted binary uploads')
      // diagnostic detail: every candidate tried is listed with what it answered
      expect((caught as Error).message).toContain('Tried:')
      expect((caught as Error).message).toContain('blossom.nostr.build')
      expect((caught as Error).message).toContain('blossom.primal.net')
      expect((caught as Error).message).toContain('blossom.ditto.pub')
      expect((caught as Error).message).toContain('File type not allowed')
      expect((caught as { code?: string }).code).toBe(BLOSSOM_OCTET_STREAM_UNSUPPORTED_CODE)
      expect((caught as { failures?: Array<{ server: string }> }).failures?.length).toBe(3)
      expect(isEncryptedBlobUploadUnsupportedError(caught)).toBe(true)
      expect(isEncryptedBlobUploadUnsupportedError(new Error('x'))).toBe(false)
    } finally {
      signer.destroy()
    }
  })

  it('parseNip17FileMeta parses AES-GCM decryption metadata from kind:14 top-level tags or imeta tags', () => {
    const keyHex = '11'.repeat(32)
    const nonceHex = '22'.repeat(12)
    const url = `https://media.example.invalid/${'a'.repeat(64)}.`

    const fromTopLevel = parseNip17FileMeta(`Check this out ${url}`, [
      ['encryption-algorithm', 'aes-gcm'],
      ['decryption-key', keyHex],
      ['decryption-nonce', nonceHex],
      ['file-type', 'image/webp'],
    ])
    expect(fromTopLevel).not.toBeNull()
    expect(fromTopLevel?.url).toBe(url)
    expect(fromTopLevel?.mimeType).toBe('image/webp')
    expect(fromTopLevel?.decryptionKey).toBe(keyHex)
    expect(fromTopLevel?.decryptionNonce).toBe(nonceHex)

    const fromImeta = parseNip17FileMeta('Caption without URL', [
      [
        'imeta',
        `url ${url}`,
        'm image/jpeg',
        'encryption-algorithm aes-gcm',
        `decryption-key ${keyHex}`,
        `decryption-nonce ${nonceHex}`,
      ],
    ])
    expect(fromImeta).not.toBeNull()
    expect(fromImeta?.url).toBe(url)
    expect(fromImeta?.mimeType).toBe('image/jpeg')

    // Missing decryption key must still fail closed
    expect(
      parseNip17FileMeta(url, [
        ['encryption-algorithm', 'aes-gcm'],
        ['decryption-nonce', nonceHex],
      ]),
    ).toBeNull()
  })

  it('unwrapGiftWrapPayload attaches encryptedFile when a kind:14 rumor includes AES-GCM imeta tags', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const alice = new LocalKeySigner(aliceSk)
    const bob = new LocalKeySigner(bobSk)
    const keyHex = '33'.repeat(32)
    const nonceHex = '44'.repeat(12)
    const url = `https://media.example.invalid/${'b'.repeat(64)}.bin`
    try {
      const { recipientWraps } = await createGiftWrappedGroupDm(alice, [getPublicKey(bobSk)], url, {
        extraTags: [
          [
            'imeta',
            `url ${url}`,
            'm image/png',
            'encryption-algorithm aes-gcm',
            `decryption-key ${keyHex}`,
            `decryption-nonce ${nonceHex}`,
          ],
        ],
      })
      const unwrapped = await unwrapGiftWrapPayload(recipientWraps[0].wrap, bob)
      expect(unwrapped?.type).toBe('dm')
      if (unwrapped?.type === 'dm') {
        expect(unwrapped.dm.kind).toBe(14)
        expect(unwrapped.dm.encryptedFile?.url).toBe(url)
        expect(unwrapped.dm.encryptedFile?.mimeType).toBe('image/png')
        expect(unwrapped.dm.encryptedFile?.decryptionKey).toBe(keyHex)
      }
    } finally {
      alice.destroy()
      bob.destroy()
    }
  })
})
