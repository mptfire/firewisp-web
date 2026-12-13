// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import * as nip19 from 'nostr-tools/nip19'
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GatedMedia } from '../../components/GatedMedia'
import { Nip05Badge } from '../../components/Nip05Badge'
import { saveChatMeta } from '../nostr/dmView'
import { clearNip05CacheForTests } from '../nostr/nip05'
import { nostrPool } from '../nostr/pool'
import { recordReplaceableBaseline } from '../nostr/replaceableBaseline'
import {
  addSearchHistoryItem,
  EXTRA_NIP50_SEARCH_RELAYS,
  getSearchRelays,
  loadSearchHistory,
} from '../nostr/searchHelpers'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function flushUi(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

describe('Wave 2 Batch 2 Privacy & Account Isolation (W2.3 + W2.5)', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    clearNip05CacheForTests()
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    vi.spyOn(nostrPool, 'publish').mockResolvedValue([])
    useAuthStore.getState().hardLogout()
    useSettingsStore.getState().clearAllAccountSettings()
    useSettingsStore.setState({
      inlineMediaPlayback: true,
      mobileDataSaving: false,
      strictRelayOnly: false,
      allowPublicNip50Search: false,
      autoVerifyNip05: false,
    })

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
    vi.restoreAllMocks()
    useAuthStore.getState().hardLogout()
    useSettingsStore.getState().clearAllAccountSettings()
    clearNip05CacheForTests()
    localStorage.clear()
    sessionStorage.clear()
  })

  it('W2.3a: isolates public mutes, search history, and bookmarks per account and clears them on softLogout', async () => {
    const pkA = getPublicKey(generateSecretKey()).toLowerCase()
    const pkB = getPublicKey(generateSecretKey()).toLowerCase()
    const targetMuteA = getPublicKey(generateSecretKey()).toLowerCase()
    const targetMuteB = getPublicKey(generateSecretKey()).toLowerCase()
    const noteIdA = 'a'.repeat(64)
    const noteIdB = 'b'.repeat(64)

    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pkA))
    useSettingsStore.getState().mutePubkey(targetMuteA)
    useSettingsStore.getState().muteHashtag('spam-a')
    useSettingsStore.getState().addMutedWord('shill-a')
    addSearchHistoryItem('bitcoin-a', pkA)
    await useNostrStore.getState().toggleBookmark(noteIdA)

    expect(useSettingsStore.getState().mutedPubkeys).toEqual([targetMuteA])
    expect(useNostrStore.getState().bookmarks).toEqual([noteIdA])
    expect(loadSearchHistory(pkA)).toEqual(['bitcoin-a'])

    // Switch to Account B -> zero bleed from Account A
    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pkB))
    expect(useSettingsStore.getState().mutedPubkeys).toEqual([])
    expect(useSettingsStore.getState().mutedHashtags).toEqual([])
    expect(useSettingsStore.getState().mutedWords).toEqual([])
    expect(useNostrStore.getState().bookmarks).toEqual([])
    expect(loadSearchHistory(pkB)).toEqual([])

    useSettingsStore.getState().mutePubkey(targetMuteB)
    addSearchHistoryItem('nostr-b', pkB)
    await useNostrStore.getState().toggleBookmark(noteIdB)

    // Switch back to Account A -> Account A items restored intact
    await useAuthStore.getState().switchToAccount(pkA)
    expect(useSettingsStore.getState().mutedPubkeys).toEqual([targetMuteA])
    expect(useSettingsStore.getState().mutedHashtags).toEqual(['spam-a'])
    expect(useSettingsStore.getState().mutedWords).toEqual(['shill-a'])
    expect(useNostrStore.getState().bookmarks).toEqual([noteIdA])
    expect(loadSearchHistory(pkA)).toEqual(['bitcoin-a'])

    // softLogout clears active RAM mutes and bookmarks
    useAuthStore.getState().softLogout()
    expect(useSettingsStore.getState().mutedPubkeys).toEqual([])
    expect(useSettingsStore.getState().mutedHashtags).toEqual([])
    expect(useSettingsStore.getState().mutedWords).toEqual([])
    expect(useNostrStore.getState().bookmarks).toEqual([])
  })

  it('W2.3b: softLogout removes active bunker session secrets from sessionStorage while keeping accounts intact', async () => {
    const pkA = getPublicKey(generateSecretKey()).toLowerCase()
    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pkA))
    sessionStorage.setItem(
      'firewisp_bunker_sessions_v1',
      JSON.stringify({
        [pkA]: {
          pubkey: pkA,
          remotePubkey: 'c'.repeat(64),
          relays: ['wss://relay.nsec.app'],
          clientSecretHex: 'd'.repeat(64),
        },
      }),
    )

    useAuthStore.getState().softLogout()
    const raw = sessionStorage.getItem('firewisp_bunker_sessions_v1')
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
    expect(parsed[pkA]).toBeUndefined()
    expect(useAuthStore.getState().accounts.some((a) => a.pubkey === pkA)).toBe(true)
  })

  it('W2.3c: removeSavedAccount scrubs residual legacy vault and account-scoped storage while keeping sibling accounts', async () => {
    const skA = generateSecretKey()
    const pkA = getPublicKey(skA).toLowerCase()
    const pkB = getPublicKey(generateSecretKey()).toLowerCase()

    await useAuthStore.getState().loginWithKeyInput(nip19.nsecEncode(skA))
    useAuthStore.getState().saveEncryptedVault('correct-horse-battery')
    const savedEnc = localStorage.getItem('firewisp_ncryptsec_vault_v1')
    expect(savedEnc).toMatch(/^ncryptsec1/)

    saveChatMeta(pkA, { lastReadByPeer: { [pkB]: 1700000000 }, acceptedPeers: [pkB] })
    addSearchHistoryItem('private-query-a', pkA)
    await useNostrStore.getState().toggleBookmark('e'.repeat(64))
    recordReplaceableBaseline(pkA, 3, 12)
    useSettingsStore.getState().mutePubkey(pkB)

    // Add second read-only account B
    await useAuthStore.getState().loginWithKeyInput(nip19.npubEncode(pkB))
    addSearchHistoryItem('keep-query-b', pkB)

    // Remove Account A
    useAuthStore.getState().removeSavedAccount(pkA)

    expect(localStorage.getItem('firewisp_ncryptsec_vault_v1')).toBeNull()
    expect(useAuthStore.getState().hasEncryptedVault).toBe(false)
    expect(localStorage.getItem(`firewisp_chat_meta_v1:${pkA}`)).toBeNull()
    expect(localStorage.getItem(`firewisp_bookmarks_v1:${pkA}`)).toBeNull()
    expect(localStorage.getItem(`firewisp_search_history_v1:${pkA}`)).toBeNull()
    const mutesRaw = localStorage.getItem('firewisp_account_mutes_v1')
    expect(mutesRaw ? JSON.parse(mutesRaw)[pkA] : undefined).toBeUndefined()
    expect(loadSearchHistory(pkB)).toEqual(['keep-query-b'])
    expect(useAuthStore.getState().accounts.map((a) => a.pubkey)).toEqual([pkB])
  })

  it('W2.3d: hardLogout wipes all account-scoped localStorage and sessionStorage state', async () => {
    const skA = generateSecretKey()
    const pkA = getPublicKey(skA).toLowerCase()
    const pkB = getPublicKey(generateSecretKey()).toLowerCase()

    await useAuthStore.getState().loginWithKeyInput(nip19.nsecEncode(skA))
    useAuthStore.getState().saveEncryptedVault('strong-passphrase-123')
    saveChatMeta(pkA, { lastReadByPeer: { [pkB]: 1700000000 }, acceptedPeers: [pkB] })
    addSearchHistoryItem('wipe-me', pkA)
    await useNostrStore.getState().toggleBookmark('f'.repeat(64))
    useSettingsStore.getState().mutePubkey(pkB)
    localStorage.setItem('firewisp_public_lists_v1', JSON.stringify({ pubkey: pkA, lists: [] }))
    localStorage.setItem('firewisp_public_nip51_sets_v1', JSON.stringify({ pubkey: pkA, sets: [] }))
    recordReplaceableBaseline(pkA, 3, 25)
    sessionStorage.setItem('firewisp_bunker_sessions_v1', JSON.stringify({ [pkA]: { demo: true } }))

    useAuthStore.getState().hardLogout()

    expect(localStorage.getItem('firewisp_account_mutes_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_account_relays_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_account_archival_relays_v1')).toBeNull()
    expect(localStorage.getItem(`firewisp_chat_meta_v1:${pkA}`)).toBeNull()
    expect(localStorage.getItem(`firewisp_bookmarks_v1:${pkA}`)).toBeNull()
    expect(localStorage.getItem(`firewisp_search_history_v1:${pkA}`)).toBeNull()
    expect(localStorage.getItem('firewisp_search_history_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_public_lists_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_public_nip51_sets_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_replaceable_baselines_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_ncryptsec_vault_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_accounts_v1')).toBeNull()
    expect(localStorage.getItem('firewisp_auth_meta_v1')).toBeNull()
    expect(sessionStorage.getItem('firewisp_bunker_sessions_v1')).toBeNull()
  })

  it('W2.5a: defaults allowPublicNip50Search and autoVerifyNip05 to false and gates getSearchRelays cleanly', () => {
    const base = ['wss://relay.firewisp.de', 'wss://relay.damus.io']
    const st = useSettingsStore.getState()
    expect(st.allowPublicNip50Search).toBe(false)
    expect(st.autoVerifyNip05).toBe(false)

    const privateOnly = getSearchRelays(base, false, 12, false)
    expect(privateOnly).toEqual(base)
    for (const relay of EXTRA_NIP50_SEARCH_RELAYS) {
      expect(privateOnly).not.toContain(relay)
    }

    const optedIn = getSearchRelays(base, false, 12, true)
    for (const relay of EXTRA_NIP50_SEARCH_RELAYS) {
      expect(optedIn).toContain(relay)
    }
  })

  it('W2.5b: GatedMedia mounts zero remote media tags until explicit user click when Privacy Mode or Data Saver is on', async () => {
    await act(async () => {
      useSettingsStore.setState({ inlineMediaPlayback: false, mobileDataSaving: false })
      root?.render(
        <GatedMedia url="https://cdn.example.com/secret.webp" kind="image">
          <img src="https://cdn.example.com/secret.webp" alt="Secret" />
        </GatedMedia>,
      )
    })

    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('cdn.example.com')

    const btn = container.querySelector('button')
    expect(btn).not.toBeNull()
    await act(async () => {
      btn?.click()
    })

    const mountedImg = container.querySelector('img')
    expect(mountedImg).not.toBeNull()
    expect(mountedImg?.getAttribute('src')).toBe('https://cdn.example.com/secret.webp')

    // Also gates when mobileDataSaving is enabled even if inlineMediaPlayback is true
    await act(async () => {
      useSettingsStore.setState({ inlineMediaPlayback: true, mobileDataSaving: true })
      root?.render(
        <GatedMedia url="https://media.example.org/clip.mp4" kind="video" variant="tile">
          <video src="https://media.example.org/clip.mp4" />
        </GatedMedia>,
      )
    })
    expect(container.querySelector('video')).toBeNull()
    expect(container.textContent).toContain('media.example.org')
  })

  it('W2.5c: Nip05Badge performs zero background fetches when autoVerifyNip05 is false and verifies only on click or opt-in', async () => {
    const alicePk = getPublicKey(generateSecretKey()).toLowerCase()
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ names: { alice: alicePk } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    vi.stubGlobal('fetch', fetchSpy)

    await act(async () => {
      useSettingsStore.setState({ autoVerifyNip05: false })
      root?.render(<Nip05Badge nip05="alice@example.com" pubkey={alicePk} />)
    })
    await flushUi()
    expect(fetchSpy).not.toHaveBeenCalled()

    const clickBtn = container.querySelector('button')
    expect(clickBtn).not.toBeNull()
    await act(async () => {
      clickBtn?.click()
    })
    await flushUi()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[title="NIP-05 verified"]')).not.toBeNull()

    // Now test auto-verify when enabled with fresh handle
    clearNip05CacheForTests()
    fetchSpy.mockClear()
    await act(async () => {
      useSettingsStore.setState({ autoVerifyNip05: true })
      root?.render(<Nip05Badge nip05="alice@auto.example.org" pubkey={alicePk} />)
    })
    await flushUi()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(container.querySelector('[title="NIP-05 verified"]')).not.toBeNull()
  })
})
