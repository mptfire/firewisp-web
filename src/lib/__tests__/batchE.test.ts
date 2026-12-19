// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearUnscopedLegacyWalletUri,
  claimUnscopedLegacyWalletUri,
  peekUnscopedLegacyWalletUri,
  useSettingsStore,
} from '../store/useSettingsStore'
import {
  INSPECTION_TTL_MS,
  clearNwcInspectionCacheForTests,
  getCachedNwcInspection,
  seedNwcInspectionCacheForTests,
} from '../nostr/scrupleSwc'

/**
 * Audit run-2 Batch E — LB-12 wallet settings & storage (6 changes; SWC backup deferred):
 * - lb12.save-stored-uri-partial-failure-failopen: other-storage removal first, independent of setItem,
 *   boolean save result surfaced in UI
 * - lb12.setnwcuri-unvalidated-store-api: store-boundary validation in setNwcUri / setSwcUri
 * - lb12.swc-field-validated-with-lightning-parser: SWC validated with the strict SWC parser
 * - lb12.13194-cache-stale-rail-window: inspection TTL shortened to 60 s
 * - lb12.13194-inspection-egress-ungated-on-mount: WalletSection effect gating (structural; see note)
 * - lb12.unscoped-secret-first-login-claim: legacy unscoped URI is no longer silently claimed
 */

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

const NWC_KEY = 'firewisp_nwc_v1'
const SWC_KEY = 'firewisp_swc_v1'
const PK = 'ab'.repeat(32)
const validNwc = (pk = 'cd'.repeat(32), relay = 'wss://relay.damus.io', secret = 'ef'.repeat(32)) =>
  `nostr+walletconnect://${pk}?relay=${encodeURIComponent(relay)}&secret=${secret}`

describe('Batch E — LB-12 wallet settings & storage', () => {
  const origLs = (globalThis as { localStorage?: Storage }).localStorage
  const origSs = (globalThis as { sessionStorage?: Storage }).sessionStorage
  let ls: Storage
  let ss: Storage

  beforeEach(() => {
    ls = createMemStorage()
    ss = createMemStorage()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: ls })
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: ss })
    useSettingsStore.setState({
      nwcUri: '',
      nwcRememberDevice: true,
      swcUri: '',
      swcRememberDevice: true,
      activeAccountPubkey: null,
    })
    clearNwcInspectionCacheForTests()
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origLs })
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: origSs })
    vi.useRealTimers()
  })

  it('partial storage failure removes the persistent copy first (no fail-open secret copy)', () => {
    const uriA = validNwc('cd'.repeat(32))
    const uriB = validNwc('ce'.repeat(32))
    expect(useSettingsStore.getState().setNwcUri(uriA, true)).toBe(true)
    expect(ls.getItem(NWC_KEY)).toBe(uriA)
    // sessionStorage quota/private-mode failure while switching to session-only
    const originalSet = ss.setItem.bind(ss)
    ss.setItem = () => {
      throw new Error('QuotaExceededError')
    }
    const ok = useSettingsStore.getState().setNwcUri(uriB, false)
    ss.setItem = originalSet
    expect(ok).toBe(false)
    // the persistent (localStorage) copy was removed BEFORE the failing setItem → no stale secret
    expect(ls.getItem(NWC_KEY)).toBeNull()
  })

  it('setNwcUri rejects invalid URIs at the store boundary (state unchanged)', () => {
    const ok = useSettingsStore.getState().setNwcUri('not-a-wallet-uri', true)
    expect(ok).toBe(false)
    expect(useSettingsStore.getState().nwcUri).toBe('')
    // ws:// or LAN relays on the funds path are rejected too
    expect(useSettingsStore.getState().setNwcUri(validNwc('cd'.repeat(32), 'ws://localhost:7777'), true)).toBe(
      false,
    )
    expect(useSettingsStore.getState().setNwcUri(validNwc('cd'.repeat(32), 'wss://192.168.1.20'), true)).toBe(
      false,
    )
    expect(useSettingsStore.getState().nwcUri).toBe('')
  })

  it('setSwcUri validates with the strict SWC parser (wss public relays only)', () => {
    expect(
      useSettingsStore.getState().setSwcUri(validNwc('cd'.repeat(32), 'ws://localhost:7777'), true),
    ).toBe(false)
    expect(
      useSettingsStore.getState().setSwcUri(validNwc('cd'.repeat(32), 'wss://169.254.169.254'), true),
    ).toBe(false)
    const good = validNwc('cd'.repeat(32))
    expect(useSettingsStore.getState().setSwcUri(good, true)).toBe(true)
    expect(useSettingsStore.getState().swcUri).toBe(good)
  })

  it('an unscoped legacy wallet URI is NOT silently claimed by the first login; explicit claim moves it', () => {
    const legacy = validNwc('cd'.repeat(32))
    ls.setItem(NWC_KEY, legacy) // saved while signed out (unscoped)
    useSettingsStore.getState().switchSettingsAccount(PK)
    // no silent inheritance
    expect(useSettingsStore.getState().nwcUri).toBe('')
    expect(peekUnscopedLegacyWalletUri('nwc')?.uri).toBe(legacy)
    // explicit user confirmation claims it for this account
    expect(claimUnscopedLegacyWalletUri('nwc', PK)).toBe(true)
    expect(ls.getItem(`${NWC_KEY}:${PK}`)).toBe(legacy)
    expect(ls.getItem(NWC_KEY)).toBeNull()
    useSettingsStore.getState().switchSettingsAccount(PK)
    expect(useSettingsStore.getState().nwcUri).toBe(legacy)
    // discard path clears the legacy value
    ls.setItem(SWC_KEY, legacy)
    clearUnscopedLegacyWalletUri('swc')
    expect(peekUnscopedLegacyWalletUri('swc')).toBeNull()
  })

  it('inspection cache TTL is shortened to 60 s', () => {
    expect(INSPECTION_TTL_MS).toBe(60_000)
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T20:00:00Z'))
    seedNwcInspectionCacheForTests('nostr+walletconnect://abc', { supportsScrupleL1: true, supportsLightning: true })
    expect(getCachedNwcInspection('nostr+walletconnect://abc')).not.toBeNull()
    vi.advanceTimersByTime(59_000)
    expect(getCachedNwcInspection('nostr+walletconnect://abc')).not.toBeNull()
    vi.advanceTimersByTime(2_000)
    expect(getCachedNwcInspection('nostr+walletconnect://abc')).toBeNull()
  })
})
