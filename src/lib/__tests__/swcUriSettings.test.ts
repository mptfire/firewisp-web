import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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

describe('Settings store — separate SWC URI (coexists with Lightning NWC URI)', () => {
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
  })

  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: origLs })
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: origSs })
  })

  it('stores nwcUri and swcUri independently (both can be set at the same time)', () => {
    const nwc = `nostr+walletconnect://${'11'.repeat(32)}?relay=wss://relay.one&secret=${'aa'.repeat(32)}`
    const swc = `nostr+walletconnect://${'22'.repeat(32)}?relay=wss://relay.two&secret=${'bb'.repeat(32)}`
    useSettingsStore.getState().setNwcUri(nwc, true)
    useSettingsStore.getState().setSwcUri(swc, true)
    const st = useSettingsStore.getState()
    expect(st.nwcUri).toBe(nwc)
    expect(st.swcUri).toBe(swc)
    // Separate storage keys, both persisted on-device when remembered.
    expect(ls.getItem('firewisp_nwc_v1')).toBe(nwc)
    expect(ls.getItem('firewisp_swc_v1')).toBe(swc)
    expect(ss.getItem('firewisp_swc_v1')).toBeNull()
    // Removing the SWC URI never touches the Lightning NWC URI.
    st.setSwcUri('')
    expect(useSettingsStore.getState().swcUri).toBe('')
    expect(useSettingsStore.getState().nwcUri).toBe(nwc)
    expect(ls.getItem('firewisp_nwc_v1')).toBe(nwc)
    expect(ls.getItem('firewisp_swc_v1')).toBeNull()
  })

  it('keeps the SWC URI session-only unless "remember" is checked, and moves it on toggle', () => {
    const swc = `nostr+walletconnect://${'33'.repeat(32)}?relay=wss://relay.two&secret=${'cc'.repeat(32)}`
    useSettingsStore.getState().setSwcUri(swc, false)
    expect(ss.getItem('firewisp_swc_v1')).toBe(swc)
    expect(ls.getItem('firewisp_swc_v1')).toBeNull()
    useSettingsStore.getState().setSwcRememberDevice(true)
    expect(ls.getItem('firewisp_swc_v1')).toBe(swc)
    expect(ss.getItem('firewisp_swc_v1')).toBeNull()
    useSettingsStore.getState().setSwcRememberDevice(false)
    expect(ss.getItem('firewisp_swc_v1')).toBe(swc)
    expect(ls.getItem('firewisp_swc_v1')).toBeNull()
  })

  it('scopes the SWC URI per account and clears it on account removal', () => {
    const pk1 = '11'.repeat(32)
    const pk2 = '22'.repeat(32)
    const uri1 = `nostr+walletconnect://${'44'.repeat(32)}?relay=wss://relay.one&secret=${'dd'.repeat(32)}`
    const uri2 = `nostr+walletconnect://${'55'.repeat(32)}?relay=wss://relay.two&secret=${'ee'.repeat(32)}`
    useSettingsStore.getState().switchSettingsAccount(pk1)
    useSettingsStore.getState().setSwcUri(uri1, true)
    expect(useSettingsStore.getState().swcUri).toBe(uri1)
    useSettingsStore.getState().switchSettingsAccount(pk2)
    expect(useSettingsStore.getState().swcUri).toBe('')
    useSettingsStore.getState().setSwcUri(uri2, true)
    useSettingsStore.getState().switchSettingsAccount(pk1)
    expect(useSettingsStore.getState().swcUri).toBe(uri1)
    useSettingsStore.getState().switchSettingsAccount(pk2)
    expect(useSettingsStore.getState().swcUri).toBe(uri2)
    // Removing the account clears its SWC URI (and the NWC one).
    useSettingsStore.getState().clearAccountSwc(pk2)
    expect(useSettingsStore.getState().swcUri).toBe('')
  })
})
