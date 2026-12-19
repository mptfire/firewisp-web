import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { decryptNcryptsecAsync, encryptNcryptsecAsync } from '../crypto/nip49'
import { NIP07_SIGN_TIMEOUT_MS, Nip07Signer } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useSettingsStore } from '../store/useSettingsStore'

function createMemStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('Step 3 auth, NIP-07/NIP-49 hardening & multi-account', () => {
  const origWindow = (globalThis as { window?: unknown }).window
  const origLs = (globalThis as { localStorage?: Storage }).localStorage
  const origSs = (globalThis as { sessionStorage?: Storage }).sessionStorage

  let ls: Storage
  let ss: Storage

  beforeEach(() => {
    vi.useFakeTimers()
    ls = createMemStorage()
    ss = createMemStorage()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: ls })
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: ss })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {},
    })
    useAuthStore.getState().hardLogout()
    useSettingsStore.getState().clearAllAccountSettings()
  })

  afterEach(() => {
    vi.useRealTimers()
    useAuthStore.getState().hardLogout()
    useSettingsStore.getState().clearAllAccountSettings()
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow })
    }
    if (origLs === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origLs })
    }
    if (origSs === undefined) {
      delete (globalThis as { sessionStorage?: Storage }).sessionStorage
    } else {
      Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: origSs })
    }
  })

  it('polls for late-injecting window.nostr and rejects expectedPubkey mismatch', async () => {
    const pkA = getPublicKey(generateSecretKey())
    const pkB = getPublicKey(generateSecretKey())

    const connectPromise = Nip07Signer.connect({ waitMs: 500 })
    setTimeout(() => {
      ;(globalThis.window as { nostr?: unknown }).nostr = {
        getPublicKey: async () => pkA,
        signEvent: async (tpl: Parameters<typeof finalizeEvent>[0]) =>
          finalizeEvent(tpl, generateSecretKey()),
      }
    }, 180)
    await vi.advanceTimersByTimeAsync(250)
    const signer = await connectPromise
    expect(signer.pubkey).toBe(pkA)

    await expect(
      Nip07Signer.connect({ waitMs: 100, expectedPubkey: pkB }),
    ).rejects.toThrow(/different account/i)
  })

  it('rejects signEvent if extension returns event for another pubkey or times out', async () => {
    const skA = generateSecretKey()
    const pkA = getPublicKey(skA)
    const skB = generateSecretKey()

    ;(globalThis.window as { nostr?: unknown }).nostr = {
      getPublicKey: async () => pkA,
      signEvent: async (tpl: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(tpl, skB),
    }

    const signer = await Nip07Signer.connect({ waitMs: 0 })
    await expect(
      signer.signEvent({ kind: 1, created_at: 1795700000, tags: [], content: 'hello' }),
    ).rejects.toThrow(/account changed/i)

    ;(globalThis.window as { nostr?: unknown }).nostr = {
      getPublicKey: async () => pkA,
      signEvent: () => new Promise(() => {}),
    }
    const hanging = signer.signEvent({ kind: 1, created_at: 1795700000, tags: [], content: 'wait' })
    const assertion = expect(hanging).rejects.toThrow(/timed out/i)
    await vi.advanceTimersByTimeAsync(NIP07_SIGN_TIMEOUT_MS + 50)
    await assertion
  })

  it('round-trips encryptNcryptsecAsync and decryptNcryptsecAsync cleanly', async () => {
    const sk = generateSecretKey()
    const enc = await encryptNcryptsecAsync(sk, 'correct-horse-battery-staple', 12)
    expect(enc.startsWith('ncryptsec1')).toBe(true)
    const dec = await decryptNcryptsecAsync(enc, 'correct-horse-battery-staple')
    expect(Buffer.from(dec).toString('hex')).toBe(Buffer.from(sk).toString('hex'))
    dec.fill(0)
  })

  it('softLogout locks session across restoreSession while keeping accounts/caches; hardLogout wipes all', async () => {
    const pk1 = getPublicKey(generateSecretKey())
    const pk2 = getPublicKey(generateSecretKey())
    ls.setItem('firewisp_bookmarks_v1', JSON.stringify(['e'.repeat(64)]))

    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pk1))
    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pk2))
    expect(useAuthStore.getState().accounts.map((a) => a.pubkey)).toEqual([pk2, pk1])

    useAuthStore.getState().softLogout()
    expect(useAuthStore.getState().pubkey).toBeNull()
    expect(useAuthStore.getState().accounts).toHaveLength(2)
    expect(ls.getItem('firewisp_bookmarks_v1')).not.toBeNull()

    // Simulated F5 restoreSession respects locked: true and stays browse-only
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState().pubkey).toBeNull()

    // Switch back cleanly without re-entering key
    await useAuthStore.getState().switchToAccount(pk1)
    expect(useAuthStore.getState().pubkey).toBe(pk1)

    // Hard logout wipes everything
    useAuthStore.getState().hardLogout()
    expect(useAuthStore.getState().pubkey).toBeNull()
    expect(useAuthStore.getState().accounts).toEqual([])
    expect(ls.getItem('firewisp_auth_meta_v1')).toBeNull()
    expect(ls.getItem('firewisp_accounts_v1')).toBeNull()
    expect(ls.getItem('firewisp_bookmarks_v1')).toBeNull()
  })

  it('opens the vault unlock prompt on reload only for an unlocked saved vault', async () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const enc = await encryptNcryptsecAsync(sk, 'vault-pass-12345', 12)
    const account = { pubkey: pk, method: 'vault' as const, ncryptsec: enc, addedAt: Date.now() }

    ls.setItem('firewisp_auth_meta_v1', JSON.stringify({ method: 'vault', pubkey: pk, locked: false }))
    useAuthStore.setState({
      accounts: [account],
      hasEncryptedVault: true,
      authModalOpen: false,
      vaultUnlockPrompt: false,
      pubkey: null,
      signer: null,
    })

    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState().vaultUnlockPrompt).toBe(true)
    expect(useAuthStore.getState().authModalOpen).toBe(true)
    expect(useAuthStore.getState().pubkey).toBeNull()
    expect(useAuthStore.getState().sessionRestored).toBe(true)

    useAuthStore.getState().closeAuthModal()
    expect(useAuthStore.getState().vaultUnlockPrompt).toBe(false)
    expect(useAuthStore.getState().authModalOpen).toBe(false)

    // softLogout-style locked meta: no auto prompt
    ls.setItem('firewisp_auth_meta_v1', JSON.stringify({ method: 'vault', pubkey: pk, locked: true }))
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState().vaultUnlockPrompt).toBe(false)
    expect(useAuthStore.getState().authModalOpen).toBe(false)

    // vault meta without any saved vault: no prompt
    ls.setItem('firewisp_auth_meta_v1', JSON.stringify({ method: 'vault', pubkey: pk, locked: false }))
    useAuthStore.setState({
      accounts: [],
      hasEncryptedVault: false,
      authModalOpen: false,
      vaultUnlockPrompt: false,
    })
    await useAuthStore.getState().restoreSession()
    expect(useAuthStore.getState().vaultUnlockPrompt).toBe(false)
    expect(useAuthStore.getState().authModalOpen).toBe(false)
  })

  it('isolates private mutes and per-pubkey NWC URIs when switching accounts', async () => {
    const pk1 = getPublicKey(generateSecretKey())
    const pk2 = getPublicKey(generateSecretKey())
    const nwc1 = `nostr+walletconnect://${'1a'.repeat(32)}?relay=wss://relay.one&secret=${'a'.repeat(64)}`
    const nwc2 = `nostr+walletconnect://${'2b'.repeat(32)}?relay=wss://relay.two&secret=${'b'.repeat(64)}`

    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pk1))
    useSettingsStore.getState().setNwcUri(nwc1, true)
    useSettingsStore.getState().mergePrivateMutes({ words: ['secret-a'] })
    expect(useSettingsStore.getState().nwcUri).toBe(nwc1)
    expect(useSettingsStore.getState().privateMutedWords).toEqual(['secret-a'])

    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pk2))
    expect(useSettingsStore.getState().nwcUri).toBe('')
    expect(useSettingsStore.getState().privateMutedWords).toEqual([])
    useSettingsStore.getState().setNwcUri(nwc2, true)

    await useAuthStore.getState().switchToAccount(pk1)
    expect(useSettingsStore.getState().nwcUri).toBe(nwc1)

    await useAuthStore.getState().switchToAccount(pk2)
    expect(useSettingsStore.getState().nwcUri).toBe(nwc2)
  })

  it('rejects bare 64-char hex keys (raw secret or raw pubkey) without persisting anything', async () => {
    const skHex = Buffer.from(generateSecretKey()).toString('hex')
    const pkHex = getPublicKey(generateSecretKey())

    await expect(useAuthStore.getState().loginWithKeyInput(skHex)).rejects.toThrow(/Bare 64-character hex/i)
    await expect(useAuthStore.getState().loginWithKeyInput(pkHex)).rejects.toThrow(/Bare 64-character hex/i)
    expect(useAuthStore.getState().pubkey).toBeNull()
    expect(useAuthStore.getState().accounts).toEqual([])
    expect(ls.getItem('firewisp_auth_meta_v1')).toBeNull()
    expect(ls.getItem('firewisp_accounts_v1')).toBeNull()
  })
})
