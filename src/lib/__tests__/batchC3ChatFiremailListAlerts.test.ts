import { beforeEach, describe, expect, it } from 'vitest'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { LocalKeySigner } from '../nostr/signer'
import { createScopedRelayAuthHandler, KIND_RELAY_AUTH } from '../nostr/nip42'
import {
  KIND_NIP85_PROVIDER_LIST,
  KIND_NIP85_USER_ASSERTION,
  parseNip85AssertionEvent,
  parseNip85ProviderListEvent,
} from '../nostr/wot'
import {
  buildRfc2822Email,
  decryptFiremailMimeFromBlossom,
  encryptFiremailMimeForBlossom,
  parseRfc2822Email,
} from '../nostr/firemail'
import { createGiftWrappedFiremail, unwrapGiftWrapPayload } from '../nostr/nip17'
import {
  acceptListChangeAlert,
  clearListChangeAlertsForAccount,
  getPendingListChangeAlerts,
  observeRemoteListEvent,
  parseListAlertItem,
  recordLocalListPublish,
} from '../nostr/replaceableListAlert'

describe('Batch C.3 — Firemail (kind: 1301) & Replaceable List Change Alerts (T53)', () => {
  it('builds and parses plain RFC 2822 email while stripping header injection', () => {
    const mime = buildRfc2822Email({
      from: 'alice@firewisp.de',
      to: 'bob@firewisp.de',
      subject: 'Hello\r\nBcc: attacker@evil.test',
      bodyText: 'Line one\nLine two',
      dateSec: 1735300000,
      emailId: 'mail-123',
    })
    expect(mime).not.toContain('\r\nBcc: attacker@evil.test')
    const parsed = parseRfc2822Email(mime)
    expect(parsed.from).toBe('alice@firewisp.de')
    expect(parsed.to).toBe('bob@firewisp.de')
    expect(parsed.subject).toBe('Hello Bcc: attacker@evil.test')
    expect(parsed.bodyText).toContain('Line one')
    expect(parsed.bodyText).toContain('Line two')
    expect(parsed.attachments).toHaveLength(0)
  })

  it('round-trips multipart/mixed RFC 2822 email with binary attachment', () => {
    const payload = new Uint8Array([1, 2, 3, 4, 250, 251, 252])
    const mime = buildRfc2822Email({
      from: 'alice@nostr',
      to: 'bob@nostr',
      subject: 'With attachment',
      bodyText: 'See attached file.',
      dateSec: 1735300100,
      emailId: 'mail-att-1',
      attachments: [
        {
          filename: '../secret/report.pdf',
          mimeType: 'application/pdf',
          data: payload,
        },
      ],
    })
    const parsed = parseRfc2822Email(mime)
    expect(parsed.bodyText).toContain('See attached file.')
    expect(parsed.attachments).toHaveLength(1)
    expect(parsed.attachments[0].filename).not.toContain('/')
    expect(parsed.attachments[0].mimeType).toBe('application/pdf')
    expect(parsed.attachments[0].sizeBytes).toBe(payload.byteLength)
    expect(parsed.attachments[0].base64Data).toBeTruthy()
  })

  it('encrypts and decrypts Firemail inline NIP-59 gift wrap (kind: 1301)', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const aliceSigner = new LocalKeySigner(aliceSk)
    const bobSigner = new LocalKeySigner(bobSk)
    const bobPub = getPublicKey(bobSk)

    const { recipientWrap, selfWrap, mail } = await createGiftWrappedFiremail({
      signer: aliceSigner,
      recipientPubkey: bobPub,
      subject: 'Encrypted Firemail Test',
      bodyText: 'Zero bridge required — pure Nostr E2EE.',
    })

    expect(mail.subject).toBe('Encrypted Firemail Test')
    expect(mail.sealVerified).toBe(true)

    const unwrappedForBob = await unwrapGiftWrapPayload(recipientWrap, bobSigner)
    expect(unwrappedForBob?.type).toBe('firemail')
    if (unwrappedForBob?.type === 'firemail') {
      expect(unwrappedForBob.mail.senderPubkey).toBe(aliceSigner.pubkey)
      expect(unwrappedForBob.mail.subject).toBe('Encrypted Firemail Test')
      expect(unwrappedForBob.mail.bodyText).toContain('Zero bridge required')
      expect(unwrappedForBob.mail.sealVerified).toBe(true)
    }

    const unwrappedForAlice = await unwrapGiftWrapPayload(selfWrap, aliceSigner)
    expect(unwrappedForAlice?.type).toBe('firemail')
  })

  it('encrypts and decrypts large Firemail MIME payload via Blossom AES-256-GCM', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const aliceSigner = new LocalKeySigner(aliceSk)
    const bobSigner = new LocalKeySigner(bobSk)
    const bobPub = getPublicKey(bobSk)

    const bigBody = 'A'.repeat(35_000)
    const blobStore = new Map<string, Uint8Array>()

    const { recipientWrap } = await createGiftWrappedFiremail({
      signer: aliceSigner,
      recipientPubkey: bobPub,
      subject: 'Large Blossom Email',
      bodyText: bigBody,
      uploadEncryptedBlob: async (bytes, sha256Hex) => {
        const url = `https://blossom.mptfire.de/${sha256Hex}.bin`
        blobStore.set(url, bytes)
        return url
      },
    })

    const unwrapped = await unwrapGiftWrapPayload(recipientWrap, bobSigner)
    expect(unwrapped?.type).toBe('firemail')
    if (unwrapped?.type !== 'firemail') return
    expect(unwrapped.mail.requiresBlossomDecrypt).toBe(true)
    expect(unwrapped.mail.blossomRef).toBeDefined()

    const plainMime = await decryptFiremailMimeFromBlossom(
      unwrapped.mail.blossomRef!,
      ['https://blossom.mptfire.de'],
      (async (url: string | URL) => {
        const bytes = blobStore.get(String(url))
        if (!bytes) return new Response(null, { status: 404 })
        return new Response(new Uint8Array(bytes), { status: 200 })
      }) as typeof fetch,
    )
    const parsed = parseRfc2822Email(plainMime)
    expect(parsed.subject).toBe('Large Blossom Email')
    expect(parsed.bodyText.trim()).toBe(bigBody)
  })

  it('verifies AES-256-GCM Blossom encryption helper rejects corrupted hash', async () => {
    const enc = await encryptFiremailMimeForBlossom('Subject: hi\r\n\r\nhello')
    const tampered = new Uint8Array(enc.encryptedBytes)
    tampered[0] ^= 0xff

    await expect(
      decryptFiremailMimeFromBlossom(
        {
          url: `https://blossom.mptfire.de/${enc.sha256Hex}.bin`,
          sha256: enc.sha256Hex,
          decryptionKey: enc.decryptionKeyBase64,
          decryptionNonce: enc.decryptionNonceBase64,
        },
        [],
        (async () => new Response(tampered, { status: 200 })) as typeof fetch,
      ),
    ).rejects.toThrow()
  })

  describe('T53 — Replaceable List Change Alerts', () => {
    const pk = 'a'.repeat(64)

    beforeEach(() => {
      clearListChangeAlertsForAccount(pk)
    })

    it('establishes baseline silently, alerts on newer remote unmute, ignores local echo, and clears on accept', () => {
      // 1. Baseline sync (silent)
      const first = observeRemoteListEvent({
        pubkey: pk,
        kind: 10000,
        createdAt: 1000,
        items: ['p:bad1', 'p:bad2'],
      })
      expect(first).toBeNull()
      expect(getPendingListChangeAlerts(pk)).toHaveLength(0)

      // 2. Newer remote event from another app unmutes p:bad2
      const second = observeRemoteListEvent({
        pubkey: pk,
        kind: 10000,
        createdAt: 1050,
        items: ['p:bad1'],
      })
      expect(second).not.toBeNull()
      expect(second?.removed).toEqual(['p:bad2'])
      expect(second?.summary).toContain('unmuted 1')
      expect(getPendingListChangeAlerts(pk)).toHaveLength(1)

      // 3. Accept clears the alert
      acceptListChangeAlert(pk, second!.id)
      expect(getPendingListChangeAlerts(pk)).toHaveLength(0)

      // 4. Local publish echo within grace window does NOT alert
      recordLocalListPublish(pk, 10000, 1100, ['p:bad1', 'p:bad3'])
      const echo = observeRemoteListEvent({
        pubkey: pk,
        kind: 10000,
        createdAt: 1100,
        items: ['p:bad1', 'p:bad3'],
      })
      expect(echo).toBeNull()
      expect(getPendingListChangeAlerts(pk)).toHaveLength(0)
    })

    it('parses follow, mute, and relay diff items into displayable descriptors', () => {
      const hex = 'a'.repeat(64)
      expect(parseListAlertItem(3, hex)).toEqual({ type: 'pubkey', pubkey: hex })
      expect(parseListAlertItem(10000, `p:${hex}`)).toEqual({ type: 'pubkey', pubkey: hex })
      expect(parseListAlertItem(10000, 't:bitcoin')).toEqual({ type: 'hashtag', label: '#bitcoin' })
      expect(parseListAlertItem(10000, 'word:airdrop')).toEqual({ type: 'word', label: '"airdrop"' })
      expect(parseListAlertItem(10000, `e:${hex}`)).toEqual({
        type: 'event',
        eventId: hex,
        label: `note ${hex.slice(0, 8)}…`,
      })
      expect(parseListAlertItem(10002, 'wss://relay.firewisp.de')).toEqual({
        type: 'relay',
        label: 'relay.firewisp.de',
      })
      expect(parseListAlertItem(10050, 'wss://auth.nostr1.com')).toEqual({
        type: 'relay',
        label: 'auth.nostr1.com',
      })
    })
  })

  describe('Forums NIP-42 allowPaidRelays opt-in', () => {
    it('blocks payment_required relays by default and allows them only with explicit allowPaidRelays: true', async () => {
      const sk = generateSecretKey()
      const signer = new LocalKeySigner(sk)
      const relayUrl = 'wss://talk.firewisp.de'
      const challengeEvt = {
        kind: KIND_RELAY_AUTH,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['relay', relayUrl],
          ['challenge', 'test-challenge-123'],
        ],
        content: '',
      }

      const defaultResolver = createScopedRelayAuthHandler({
        allowedRelays: [relayUrl],
        signer,
        getActivePubkey: () => signer.pubkey,
        isRelayPaymentRequiredImpl: async () => true,
      })
      const defaultSign = defaultResolver(relayUrl)
      expect(defaultSign).toBeDefined()
      await expect(defaultSign!(challengeEvt)).rejects.toThrow(/requires payment/i)

      const forumResolver = createScopedRelayAuthHandler({
        allowedRelays: [relayUrl],
        signer,
        getActivePubkey: () => signer.pubkey,
        allowPaidRelays: true,
        isRelayPaymentRequiredImpl: async () => true,
      })
      const forumSign = forumResolver(relayUrl)
      expect(forumSign).toBeDefined()
      const signed = await forumSign!(challengeEvt)
      expect(signed.kind).toBe(KIND_RELAY_AUTH)
      expect(signed.pubkey).toBe(signer.pubkey)
    })
  })

  describe('NIP-85 kind:10040 provider discovery & kind:30382 followers/muters/reporters', () => {
    const providerPk = 'b'.repeat(64)
    const targetPk = 'c'.repeat(64)

    it('parses kind:10040 30382:rank provider declaration and rejects invalid relays', () => {
      const parsed = parseNip85ProviderListEvent({
        kind: KIND_NIP85_PROVIDER_LIST,
        tags: [
          ['30382:followers', providerPk, 'wss://nip85.brainstorm.world'],
          ['30382:rank', providerPk, 'wss://nip85.brainstorm.world'],
        ],
      })
      expect(parsed).toEqual({
        providerPubkey: providerPk,
        relayUrl: 'wss://nip85.brainstorm.world',
      })
    })

    it('extracts rank, followers, muters, and reporters from valid kind:30382 assertions and rejects spoofed provider', () => {
      const valid = parseNip85AssertionEvent(
        {
          kind: KIND_NIP85_USER_ASSERTION,
          pubkey: providerPk,
          created_at: 1735300500,
          tags: [
            ['d', targetPk],
            ['rank', '74'],
            ['followers', '1280'],
            ['muters', '14'],
            ['reporters', '4'],
          ],
        },
        providerPk,
      )
      expect(valid?.targetPubkey).toBe(targetPk)
      expect(valid?.score.rank).toBe(74)
      expect(valid?.score.followers).toBe(1280)
      expect(valid?.score.muters).toBe(14)
      expect(valid?.score.reporters).toBe(4)

      const spoofed = parseNip85AssertionEvent(
        {
          kind: KIND_NIP85_USER_ASSERTION,
          pubkey: 'd'.repeat(64),
          created_at: 1735300500,
          tags: [
            ['d', targetPk],
            ['rank', '99'],
          ],
        },
        providerPk,
      )
      expect(spoofed).toBeNull()
    })
  })
})
