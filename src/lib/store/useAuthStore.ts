import { create } from 'zustand'
import * as nip19 from 'nostr-tools/nip19'
import { getPublicKey } from 'nostr-tools/pure'
import { hexToBytes } from 'nostr-tools/utils'
import {
  LocalKeySigner,
  Nip07Signer,
  Nip46BunkerSigner,
  ReadOnlySigner,
  type AuthMethod,
  type BunkerConnectionStatus,
  type FireWispSigner,
  type SerializedBunkerSession,
} from '../nostr/signer'
import { createNewMnemonic, derivePrivkeyFromMnemonic, isLikelyMnemonic } from '../crypto/nip06'
import {
  decryptNcryptsec,
  decryptNcryptsecAsync,
  encryptNcryptsec,
  encryptNcryptsecAsync,
  isNcryptsec,
} from '../crypto/nip49'
import { isValidHex64 } from '../sanitize'
import { clearAllChatMeta, clearChatMeta } from '../nostr/dmView'
import { clearNip05Cache } from '../nostr/nip05'
import {
  clearAllReplaceableBaselines,
  clearReplaceableBaselinesForAccount,
} from '../nostr/replaceableBaseline'
import { clearAllSearchHistory, clearSearchHistory } from '../nostr/searchHelpers'
import { useListsStore } from './useListsStore'
import { useGroupsStore } from './useGroupsStore'
import { useStatusStore } from './useStatusStore'
import {
  clearAllBookmarksStorage,
  clearBookmarksForAccount,
  useNostrStore,
} from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'
import { useComposerUiStore } from './useComposerUiStore'
import { clearAllScheduledPosts } from '../scheduledPosts'
import { useScrupleStore } from './useScrupleStore'
import { useWotStore } from './useWotStore'
import { deleteAllNip85CacheFromDb } from '../nostr/wot'

const SESSION_META_KEY = 'firewisp_auth_meta_v1'
const ENCRYPTED_VAULT_KEY = 'firewisp_ncryptsec_vault_v1'
const SAVED_ACCOUNTS_KEY = 'firewisp_accounts_v1'
const BUNKER_SESSIONS_KEY = 'firewisp_bunker_sessions_v1'

export type SavedAccountMethod = 'nip07' | 'bunker' | 'vault' | 'readonly'

export interface SavedAccountRecord {
  pubkey: string
  method: SavedAccountMethod
  label?: string
  picture?: string
  ncryptsec?: string
  addedAt: number
}

interface StoredAuthMeta {
  method: SavedAccountMethod
  pubkey?: string
  locked?: boolean
}

export interface AuthState {
  signer: FireWispSigner | null
  pubkey: string | null
  method: AuthMethod | null
  bunkerStatus: BunkerConnectionStatus | null
  bunkerLastPingAt: number | null
  bunkerError: string | null
  sessionRestored: boolean
  hasEncryptedVault: boolean
  accounts: SavedAccountRecord[]
  pendingMnemonicBackup: string | null
  authModalOpen: boolean
  vaultUnlockPrompt: boolean

  openAuthModal: () => void
  closeAuthModal: () => void

  restoreSession: () => Promise<void>
  loginWithNip07: () => Promise<void>
  loginWithBunkerUri: (uri: string) => Promise<void>
  attachBunkerSigner: (signer: Nip46BunkerSigner) => void
  loginWithKeyInput: (input: string, passphrase?: string) => Promise<void>
  unlockEncryptedVault: (passphrase: string) => Promise<void>
  saveEncryptedVault: (passphrase: string) => string
  saveEncryptedVaultAsync: (passphrase: string) => Promise<string>
  clearEncryptedVault: () => void
  createNewAccount: () => string
  confirmAccountBackup: () => void
  exportNcryptsec: (passphrase: string, currentVaultPassphrase?: string) => string
  exportNcryptsecAsync: (passphrase: string, currentVaultPassphrase?: string) => Promise<string>
  switchToAccount: (pubkey: string, passphrase?: string) => Promise<void>
  removeSavedAccount: (pubkey: string) => void
  softLogout: () => void
  hardLogout: () => void
  logout: () => void
  pingBunker: () => Promise<boolean>
  reconnectBunker: () => Promise<boolean>
  ensureBunkerConnected: () => Promise<boolean>
}

let unsubscribeBunkerStatus: (() => void) | null = null

function bindBunkerStatus(
  signer: FireWispSigner | null,
  set: (partial: Partial<AuthState>) => void,
): void {
  if (unsubscribeBunkerStatus) {
    unsubscribeBunkerStatus()
    unsubscribeBunkerStatus = null
  }
  if (signer instanceof Nip46BunkerSigner) {
    const initial = signer.getStatusSnapshot()
    set({
      bunkerStatus: initial.status,
      bunkerLastPingAt: initial.lastPingAt,
      bunkerError: initial.lastError,
    })
    unsubscribeBunkerStatus = signer.subscribeStatus((snap) => {
      set({
        bunkerStatus: snap.status,
        bunkerLastPingAt: snap.lastPingAt,
        bunkerError: snap.lastError,
      })
    })
  } else {
    set({
      bunkerStatus: null,
      bunkerLastPingAt: null,
      bunkerError: null,
    })
  }
}

let switchTail: Promise<void> = Promise.resolve()

function runSerializedSwitch<T>(task: () => Promise<T>): Promise<T> {
  const next = switchTail.then(task, task)
  switchTail = next.then(
    () => undefined,
    () => undefined,
  )
  return next
}

export function getSavedVaultNcryptsecForPubkey(
  pubkey: string | null | undefined,
  accounts: readonly SavedAccountRecord[],
): string | null {
  const cleanPk = pubkey?.trim().toLowerCase()
  if (!cleanPk || !isValidHex64(cleanPk)) return null
  const matched = accounts.find(
    (a) => a.method === 'vault' && a.pubkey.toLowerCase() === cleanPk && a.ncryptsec && isNcryptsec(a.ncryptsec),
  )
  if (matched?.ncryptsec) return matched.ncryptsec
  if (typeof localStorage !== 'undefined') {
    try {
      const legacyVault = localStorage.getItem(ENCRYPTED_VAULT_KEY)
      const legacyMeta = readMeta()
      if (
        legacyVault &&
        isNcryptsec(legacyVault) &&
        (!legacyMeta?.pubkey || legacyMeta.pubkey.toLowerCase() === cleanPk)
      ) {
        return legacyVault
      }
    } catch {
      // ignore storage errors
    }
  }
  return null
}

export function hasSavedVaultForPubkey(
  pubkey: string | null | undefined,
  accounts: readonly SavedAccountRecord[],
): boolean {
  return Boolean(getSavedVaultNcryptsecForPubkey(pubkey, accounts))
}

function readMeta(): StoredAuthMeta | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(SESSION_META_KEY)
    return raw ? (JSON.parse(raw) as StoredAuthMeta) : null
  } catch {
    return null
  }
}

function writeMeta(meta: StoredAuthMeta | null) {
  if (typeof localStorage === 'undefined') return
  try {
    if (!meta) {
      localStorage.removeItem(SESSION_META_KEY)
    } else {
      localStorage.setItem(SESSION_META_KEY, JSON.stringify(meta))
    }
  } catch {
    // ignore storage errors
  }
}

function hasVault(): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    return Boolean(localStorage.getItem(ENCRYPTED_VAULT_KEY))
  } catch {
    return false
  }
}

function readSavedAccounts(): SavedAccountRecord[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    const list: SavedAccountRecord[] = []
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Partial<SavedAccountRecord>
        if (!rec.pubkey || !isValidHex64(rec.pubkey)) continue
        if (
          rec.method !== 'nip07' &&
          rec.method !== 'bunker' &&
          rec.method !== 'vault' &&
          rec.method !== 'readonly'
        ) {
          continue
        }
        list.push({
          pubkey: rec.pubkey.toLowerCase(),
          method: rec.method,
          ...(typeof rec.label === 'string' && rec.label ? { label: rec.label.slice(0, 80) } : {}),
          ...(typeof rec.picture === 'string' && rec.picture
            ? { picture: rec.picture.slice(0, 400) }
            : {}),
          ...(typeof rec.ncryptsec === 'string' && isNcryptsec(rec.ncryptsec)
            ? { ncryptsec: rec.ncryptsec }
            : {}),
          addedAt: typeof rec.addedAt === 'number' ? rec.addedAt : 0,
        })
      }
      return list
    }
    // Bootstrap legacy single-account metadata into the registry if present
    const legacyMeta = readMeta()
    if (legacyMeta?.pubkey && isValidHex64(legacyMeta.pubkey)) {
      const legacyVault = localStorage.getItem(ENCRYPTED_VAULT_KEY)
      return [
        {
          pubkey: legacyMeta.pubkey.toLowerCase(),
          method: legacyMeta.method,
          ...(legacyMeta.method === 'vault' && legacyVault && isNcryptsec(legacyVault)
            ? { ncryptsec: legacyVault }
            : {}),
          addedAt: Date.now(),
        },
      ]
    }
    return []
  } catch {
    return []
  }
}

function writeSavedAccounts(accounts: SavedAccountRecord[]): void {
  if (typeof localStorage === 'undefined') return
  try {
    if (accounts.length === 0) {
      localStorage.removeItem(SAVED_ACCOUNTS_KEY)
    } else {
      localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(accounts))
    }
  } catch {
    // ignore storage errors
  }
}

function upsertAccountRecord(
  current: SavedAccountRecord[],
  entry: Omit<SavedAccountRecord, 'addedAt'>,
): SavedAccountRecord[] {
  const cleanPk = entry.pubkey.toLowerCase()
  const existing = current.find((a) => a.pubkey === cleanPk)
  const merged: SavedAccountRecord = {
    pubkey: cleanPk,
    method: entry.method,
    label: entry.label ?? existing?.label,
    picture: entry.picture ?? existing?.picture,
    ncryptsec: entry.ncryptsec ?? existing?.ncryptsec,
    addedAt: existing?.addedAt || Date.now(),
  }
  const next = [merged, ...current.filter((a) => a.pubkey !== cleanPk)].slice(0, 12)
  writeSavedAccounts(next)
  return next
}

function readBunkerSessions(): Record<string, SerializedBunkerSession> {
  if (typeof sessionStorage === 'undefined') return {}
  try {
    const raw = sessionStorage.getItem(BUNKER_SESSIONS_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, SerializedBunkerSession>
  } catch {
    return {}
  }
}

function saveBunkerSession(session: SerializedBunkerSession): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    const all = readBunkerSessions()
    all[session.pubkey.toLowerCase()] = session
    sessionStorage.setItem(BUNKER_SESSIONS_KEY, JSON.stringify(all))
  } catch {
    // ignore sessionStorage errors
  }
}

function removeBunkerSession(pubkey?: string): void {
  if (typeof sessionStorage === 'undefined') return
  try {
    if (!pubkey) {
      sessionStorage.removeItem(BUNKER_SESSIONS_KEY)
      return
    }
    const all = readBunkerSessions()
    delete all[pubkey.toLowerCase()]
    sessionStorage.setItem(BUNKER_SESSIONS_KEY, JSON.stringify(all))
  } catch {
    // ignore sessionStorage errors
  }
}

function switchAccountIfNeeded(nextPubkey: string) {
  const prevPk = useAuthStore.getState().pubkey
  const cleanNext = nextPubkey.toLowerCase()
  useSettingsStore.getState().switchSettingsAccount(cleanNext)
  if (prevPk && prevPk.toLowerCase() !== cleanNext) {
    useNostrStore.getState().resetUserSessionSoft()
    useListsStore.getState().resetLists()
    useGroupsStore.getState().resetGroups()
    useStatusStore.getState().resetStatuses()
    useWotStore.getState().resetSession()
  }
  useNostrStore.getState().hydrateAccountBookmarks(cleanNext)
}

const initialMeta = readMeta()
const needsAsyncRestore = Boolean(
  initialMeta &&
    !initialMeta.locked &&
    (initialMeta.method === 'nip07' ||
      initialMeta.method === 'readonly' ||
      initialMeta.method === 'bunker'),
)

export const useAuthStore = create<AuthState>((set, get) => ({
  signer: null,
  pubkey: null,
  method: null,
  bunkerStatus: null,
  bunkerLastPingAt: null,
  bunkerError: null,
  sessionRestored: !needsAsyncRestore,
  hasEncryptedVault: hasVault(),
  accounts: readSavedAccounts(),
  pendingMnemonicBackup: null,
  authModalOpen: false,
  vaultUnlockPrompt: false,

  openAuthModal: () => set({ authModalOpen: true, vaultUnlockPrompt: false }),
  closeAuthModal: () => set({ authModalOpen: false, vaultUnlockPrompt: false }),

  restoreSession: async () => {
    try {
      const meta = readMeta()
      if (!meta || meta.locked) return
      if (meta.method === 'readonly' && meta.pubkey && isValidHex64(meta.pubkey)) {
        const signer = new ReadOnlySigner(meta.pubkey)
        useSettingsStore.getState().switchSettingsAccount(signer.pubkey)
        bindBunkerStatus(signer, set)
        set({
          signer,
          pubkey: signer.pubkey,
          method: 'readonly',
          accounts: upsertAccountRecord(get().accounts, {
            pubkey: signer.pubkey,
            method: 'readonly',
          }),
        })
        return
      }
      if (meta.method === 'vault') {
        const savedVault =
          meta.pubkey && isValidHex64(meta.pubkey)
            ? getSavedVaultNcryptsecForPubkey(meta.pubkey, get().accounts)
            : null
        if (savedVault && isNcryptsec(savedVault)) {
          // Keep the key encrypted; open the existing vault-unlock UI so a
          // reload looks like a locked session instead of a logout.
          set({ hasEncryptedVault: true, authModalOpen: true, vaultUnlockPrompt: true })
        }
        return
      }
      if (meta.method === 'nip07' && typeof window !== 'undefined') {
        try {
          const signer = await Nip07Signer.connect({
            waitMs: 1200,
            expectedPubkey: meta.pubkey && isValidHex64(meta.pubkey) ? meta.pubkey : undefined,
          })
          useSettingsStore.getState().switchSettingsAccount(signer.pubkey)
          bindBunkerStatus(signer, set)
          set({
            signer,
            pubkey: signer.pubkey,
            method: 'nip07',
            accounts: upsertAccountRecord(get().accounts, {
              pubkey: signer.pubkey,
              method: 'nip07',
            }),
          })
        } catch (err) {
          if (err instanceof Error && err.message.includes('different account')) {
            useNostrStore.getState().setToast(err.message)
          }
          // Extension locked or unavailable; stay browse-only until user signs in.
        }
        return
      }
      if (meta.method === 'bunker' && meta.pubkey && isValidHex64(meta.pubkey)) {
        const saved = readBunkerSessions()[meta.pubkey.toLowerCase()]
        if (saved) {
          try {
            const signer = await Nip46BunkerSigner.reconnectSession(saved)
            useSettingsStore.getState().switchSettingsAccount(signer.pubkey)
            bindBunkerStatus(signer, set)
            set({
              signer,
              pubkey: signer.pubkey,
              method: 'bunker',
              accounts: upsertAccountRecord(get().accounts, {
                pubkey: signer.pubkey,
                method: 'bunker',
              }),
            })
          } catch {
            // Bunker offline or unreachable; stay browse-only until reconnected.
          }
        }
      }
    } finally {
      set({ sessionRestored: true })
    }
  },

  loginWithNip07: () =>
    runSerializedSwitch(async () => {
      const signer = await Nip07Signer.connect({ waitMs: 500 })
      switchAccountIfNeeded(signer.pubkey)
      get().signer?.destroy()
      writeMeta({ method: 'nip07', pubkey: signer.pubkey, locked: false })
      const accounts = upsertAccountRecord(get().accounts, {
        pubkey: signer.pubkey,
        method: 'nip07',
      })
      bindBunkerStatus(signer, set)
      set({
        signer,
        pubkey: signer.pubkey,
        method: 'nip07',
        accounts,
        pendingMnemonicBackup: null,
        authModalOpen: false,
      })
    }),

  loginWithBunkerUri: (uri: string) =>
    runSerializedSwitch(async () => {
      const { signer } = await Nip46BunkerSigner.connectWithUri(uri)
      switchAccountIfNeeded(signer.pubkey)
      get().signer?.destroy()
      saveBunkerSession(signer.exportSession())
      writeMeta({ method: 'bunker', pubkey: signer.pubkey, locked: false })
      const accounts = upsertAccountRecord(get().accounts, {
        pubkey: signer.pubkey,
        method: 'bunker',
      })
      bindBunkerStatus(signer, set)
      set({
        signer,
        pubkey: signer.pubkey,
        method: 'bunker',
        accounts,
        pendingMnemonicBackup: null,
        authModalOpen: false,
      })
    }),

  attachBunkerSigner: (signer: Nip46BunkerSigner) => {
    switchAccountIfNeeded(signer.pubkey)
    get().signer?.destroy()
    saveBunkerSession(signer.exportSession())
    writeMeta({ method: 'bunker', pubkey: signer.pubkey, locked: false })
    const accounts = upsertAccountRecord(get().accounts, {
      pubkey: signer.pubkey,
      method: 'bunker',
    })
    bindBunkerStatus(signer, set)
    set({
      signer,
      pubkey: signer.pubkey,
      method: 'bunker',
      accounts,
      pendingMnemonicBackup: null,
      authModalOpen: false,
    })
  },

  loginWithKeyInput: (rawInput: string, passphrase = '') =>
    runSerializedSwitch(async () => {
      const trimmed = rawInput.trim()
      if (!trimmed) throw new Error('Enter a key, recovery phrase, or npub')

      const lower = trimmed.toLowerCase()

      // 1. NIP-49 ncryptsec (off-main-thread Web Worker scrypt)
      if (isNcryptsec(trimmed)) {
        const priv = await decryptNcryptsecAsync(trimmed, passphrase)
        try {
          const signer = new LocalKeySigner(priv)
          switchAccountIfNeeded(signer.pubkey)
          get().signer?.destroy()
          writeMeta({ method: 'vault', pubkey: signer.pubkey, locked: false })
          bindBunkerStatus(signer, set)
          set({
            signer,
            pubkey: signer.pubkey,
            method: 'local',
            pendingMnemonicBackup: null,
            authModalOpen: false,
          })
        } finally {
          priv.fill(0)
        }
        return
      }

      // 2. NIP-06 12/24-word mnemonic
      if (isLikelyMnemonic(trimmed)) {
        const priv = derivePrivkeyFromMnemonic(trimmed, passphrase)
        try {
          const signer = new LocalKeySigner(priv)
          switchAccountIfNeeded(signer.pubkey)
          get().signer?.destroy()
          writeMeta(null)
          bindBunkerStatus(signer, set)
          set({
            signer,
            pubkey: signer.pubkey,
            method: 'local',
            pendingMnemonicBackup: null,
            authModalOpen: false,
          })
        } finally {
          priv.fill(0)
        }
        return
      }

      // 3. nsec1...
      if (lower.startsWith('nsec1')) {
        const decoded = nip19.decode(lower)
        if (decoded.type !== 'nsec') throw new Error('Invalid nsec key')
        const priv = new Uint8Array(decoded.data)
        try {
          const signer = new LocalKeySigner(priv)
          switchAccountIfNeeded(signer.pubkey)
          get().signer?.destroy()
          writeMeta(null)
          bindBunkerStatus(signer, set)
          set({
            signer,
            pubkey: signer.pubkey,
            method: 'local',
            pendingMnemonicBackup: null,
            authModalOpen: false,
          })
        } finally {
          priv.fill(0)
        }
        return
      }

      // 4. npub1... watch-only
      if (lower.startsWith('npub1')) {
        const decoded = nip19.decode(lower)
        if (decoded.type !== 'npub') throw new Error('Invalid npub')
        const signer = new ReadOnlySigner(decoded.data)
        switchAccountIfNeeded(signer.pubkey)
        get().signer?.destroy()
        writeMeta({ method: 'readonly', pubkey: signer.pubkey, locked: false })
        const accounts = upsertAccountRecord(get().accounts, {
          pubkey: signer.pubkey,
          method: 'readonly',
        })
        bindBunkerStatus(signer, set)
        set({
          signer,
          pubkey: signer.pubkey,
          method: 'readonly',
          accounts,
          pendingMnemonicBackup: null,
          authModalOpen: false,
        })
        return
      }

      // 5. Reject bare 64-char hex so a pasted raw private key is never persisted/broadcast as a pubkey
      if (isValidHex64(lower)) {
        throw new Error(
          'Bare 64-character hex keys are not accepted to prevent exposing a raw private key. Use npub1… for watch-only mode, or nsec1… / hexsec:<64-hex> to sign in.',
        )
      }

      // 6. Optional hex secret only if explicitly prefixed with hexsec:
      if (lower.startsWith('hexsec:') && isValidHex64(lower.slice(7))) {
        const priv = hexToBytes(lower.slice(7))
        try {
          const signer = new LocalKeySigner(priv)
          switchAccountIfNeeded(signer.pubkey)
          get().signer?.destroy()
          writeMeta(null)
          bindBunkerStatus(signer, set)
          set({
            signer,
            pubkey: signer.pubkey,
            method: 'local',
            pendingMnemonicBackup: null,
            authModalOpen: false,
          })
        } finally {
          priv.fill(0)
        }
        return
      }

      throw new Error(
        'Unrecognized input. Enter an ncryptsec1, 12/24-word recovery phrase, nsec1, or npub1.',
      )
    }),

  unlockEncryptedVault: async (passphrase: string) => {
    let encrypted: string | null = null
    try {
      encrypted = typeof localStorage !== 'undefined' ? localStorage.getItem(ENCRYPTED_VAULT_KEY) : null
    } catch {
      encrypted = null
    }
    if (!encrypted) {
      const vaultAcc = get().accounts.find((a) => a.method === 'vault' && a.ncryptsec)
      encrypted = vaultAcc?.ncryptsec ?? null
    }
    if (!encrypted) throw new Error('No saved encrypted vault found in this browser')
    await get().loginWithKeyInput(encrypted, passphrase)
  },

  saveEncryptedVault: (passphrase: string) => {
    const signer = get().signer
    if (!signer?.exportSecretKey) {
      throw new Error('Encrypted key export is only available for locally unlocked accounts')
    }
    const priv = signer.exportSecretKey()
    let ncryptsec: string
    try {
      ncryptsec = encryptNcryptsec(priv, passphrase)
    } finally {
      priv.fill(0)
    }
    const activePk = get().pubkey?.toLowerCase()
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ENCRYPTED_VAULT_KEY, ncryptsec)
      }
    } catch {
      throw new Error('Browser storage unavailable or full; could not save vault')
    }
    writeMeta({ method: 'vault', pubkey: activePk || undefined, locked: false })
    const accounts = activePk
      ? upsertAccountRecord(get().accounts, {
          pubkey: activePk,
          method: 'vault',
          ncryptsec,
        })
      : get().accounts
    set({ hasEncryptedVault: true, accounts })
    return ncryptsec
  },

  saveEncryptedVaultAsync: async (passphrase: string) => {
    const ncryptsec = await get().exportNcryptsecAsync(passphrase)
    const activePk = get().pubkey?.toLowerCase()
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(ENCRYPTED_VAULT_KEY, ncryptsec)
      }
    } catch {
      throw new Error('Browser storage unavailable or full; could not save vault')
    }
    writeMeta({ method: 'vault', pubkey: activePk || undefined, locked: false })
    const accounts = activePk
      ? upsertAccountRecord(get().accounts, {
          pubkey: activePk,
          method: 'vault',
          ncryptsec,
        })
      : get().accounts
    set({ hasEncryptedVault: true, accounts })
    return ncryptsec
  },

  clearEncryptedVault: () => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(ENCRYPTED_VAULT_KEY)
      }
    } catch {
      // ignore storage errors
    }
    const nextAccounts = get().accounts.filter((a) => a.method !== 'vault')
    writeSavedAccounts(nextAccounts)
    set({ hasEncryptedVault: false, accounts: nextAccounts })
  },

  createNewAccount: () => {
    const mnemonic = createNewMnemonic(128)
    const priv = derivePrivkeyFromMnemonic(mnemonic)
    try {
      const signer = new LocalKeySigner(priv)
      switchAccountIfNeeded(signer.pubkey)
      get().signer?.destroy()
      writeMeta(null)
      bindBunkerStatus(signer, set)
      set({
        signer,
        pubkey: signer.pubkey,
        method: 'local',
        pendingMnemonicBackup: mnemonic,
      })
      return mnemonic
    } finally {
      priv.fill(0)
    }
  },

  confirmAccountBackup: () => {
    set({ pendingMnemonicBackup: null, authModalOpen: false })
  },

  exportNcryptsec: (passphrase: string, currentVaultPassphrase?: string) => {
    const signer = get().signer
    if (!signer?.exportSecretKey) {
      throw new Error('Encrypted key export is only available for locally unlocked accounts')
    }
    const activePk = signer.pubkey.toLowerCase()
    const savedVaultNcryptsec = getSavedVaultNcryptsecForPubkey(activePk, get().accounts)
    if (savedVaultNcryptsec) {
      const vaultPass = currentVaultPassphrase ?? ''
      if (!vaultPass) {
        throw new Error('Enter your current browser vault passphrase to authorize key export')
      }
      let decryptedVaultKey: Uint8Array | null = null
      try {
        decryptedVaultKey = decryptNcryptsec(savedVaultNcryptsec, vaultPass)
        if (getPublicKey(decryptedVaultKey).toLowerCase() !== activePk) {
          throw new Error('Current vault passphrase does not match active account')
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('active account')) throw err
        throw new Error('Current vault passphrase is incorrect')
      } finally {
        decryptedVaultKey?.fill(0)
      }
    }
    const priv = signer.exportSecretKey()
    try {
      return encryptNcryptsec(priv, passphrase)
    } finally {
      priv.fill(0)
    }
  },

  exportNcryptsecAsync: async (passphrase: string, currentVaultPassphrase?: string) => {
    const signer = get().signer
    if (!signer?.exportSecretKey) {
      throw new Error('Encrypted key export is only available for locally unlocked accounts')
    }
    const activePk = signer.pubkey.toLowerCase()
    const savedVaultNcryptsec = getSavedVaultNcryptsecForPubkey(activePk, get().accounts)
    if (savedVaultNcryptsec) {
      const vaultPass = currentVaultPassphrase ?? ''
      if (!vaultPass) {
        throw new Error('Enter your current browser vault passphrase to authorize key export')
      }
      let decryptedVaultKey: Uint8Array | null = null
      try {
        decryptedVaultKey = await decryptNcryptsecAsync(savedVaultNcryptsec, vaultPass)
        if (getPublicKey(decryptedVaultKey).toLowerCase() !== activePk) {
          throw new Error('Current vault passphrase does not match active account')
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('active account')) throw err
        throw new Error('Current vault passphrase is incorrect')
      } finally {
        decryptedVaultKey?.fill(0)
      }
    }
    const priv = signer.exportSecretKey()
    try {
      return await encryptNcryptsecAsync(priv, passphrase)
    } finally {
      priv.fill(0)
    }
  },

  switchToAccount: (targetPubkey: string, passphrase?: string) =>
    runSerializedSwitch(async () => {
      const cleanPk = targetPubkey.trim().toLowerCase()
      const rec = get().accounts.find((a) => a.pubkey === cleanPk)
      if (!rec) throw new Error('Saved account not found')

      if (rec.method === 'nip07') {
        const signer = await Nip07Signer.connect({ waitMs: 500, expectedPubkey: cleanPk })
        switchAccountIfNeeded(signer.pubkey)
        get().signer?.destroy()
        writeMeta({ method: 'nip07', pubkey: signer.pubkey, locked: false })
        bindBunkerStatus(signer, set)
        set({
          signer,
          pubkey: signer.pubkey,
          method: 'nip07',
          pendingMnemonicBackup: null,
          authModalOpen: false,
        })
        return
      }

      if (rec.method === 'readonly') {
        const signer = new ReadOnlySigner(cleanPk)
        switchAccountIfNeeded(signer.pubkey)
        get().signer?.destroy()
        writeMeta({ method: 'readonly', pubkey: signer.pubkey, locked: false })
        bindBunkerStatus(signer, set)
        set({
          signer,
          pubkey: signer.pubkey,
          method: 'readonly',
          pendingMnemonicBackup: null,
          authModalOpen: false,
        })
        return
      }

      if (rec.method === 'bunker') {
        const saved = readBunkerSessions()[cleanPk]
        if (!saved) {
          throw new Error('Bunker tab session expired — reconnect via Bunker URI or QR in Sign In.')
        }
        const signer = await Nip46BunkerSigner.reconnectSession(saved)
        switchAccountIfNeeded(signer.pubkey)
        get().signer?.destroy()
        writeMeta({ method: 'bunker', pubkey: signer.pubkey, locked: false })
        bindBunkerStatus(signer, set)
        set({
          signer,
          pubkey: signer.pubkey,
          method: 'bunker',
          pendingMnemonicBackup: null,
          authModalOpen: false,
        })
        return
      }

      if (rec.method === 'vault') {
        const enc =
          rec.ncryptsec ||
          (typeof localStorage !== 'undefined' ? localStorage.getItem(ENCRYPTED_VAULT_KEY) : null)
        if (!enc) throw new Error('Encrypted vault missing for this account')
        if (!passphrase) throw new Error('Enter your vault passphrase to unlock this account')
        const priv = await decryptNcryptsecAsync(enc, passphrase)
        try {
          const signer = new LocalKeySigner(priv)
          if (signer.pubkey.toLowerCase() !== cleanPk) {
            signer.destroy()
            throw new Error('Vault key does not match the selected account')
          }
          switchAccountIfNeeded(signer.pubkey)
          get().signer?.destroy()
          writeMeta({ method: 'vault', pubkey: signer.pubkey, locked: false })
          bindBunkerStatus(signer, set)
          set({
            signer,
            pubkey: signer.pubkey,
            method: 'local',
            pendingMnemonicBackup: null,
            authModalOpen: false,
          })
        } finally {
          priv.fill(0)
        }
      }
    }),

  removeSavedAccount: (targetPubkey: string) => {
    const cleanPk = targetPubkey.trim().toLowerCase()
    const currentAccounts = get().accounts
    const removed = currentAccounts.find((a) => a.pubkey === cleanPk)
    const isCurrent = get().pubkey?.toLowerCase() === cleanPk
    const nextAccounts = currentAccounts.filter((a) => a.pubkey !== cleanPk)
    writeSavedAccounts(nextAccounts)
    removeBunkerSession(cleanPk)
    const nextVault = nextAccounts.find((a) => a.method === 'vault' && a.ncryptsec)
    let nextHasVault = Boolean(nextVault)
    try {
      if (typeof localStorage !== 'undefined') {
        const legacyVault = localStorage.getItem(ENCRYPTED_VAULT_KEY)
        if (!nextVault) {
          localStorage.removeItem(ENCRYPTED_VAULT_KEY)
          nextHasVault = false
        } else if (removed?.ncryptsec && legacyVault === removed.ncryptsec) {
          localStorage.setItem(ENCRYPTED_VAULT_KEY, nextVault.ncryptsec!)
        }
      }
    } catch {
      // ignore storage errors
    }
    if (readMeta()?.pubkey?.toLowerCase() === cleanPk) {
      writeMeta(null)
    }
    useSettingsStore.getState().removeAccountSettings(cleanPk)
    useListsStore.getState().clearPublicCaches(cleanPk)
    clearChatMeta(cleanPk)
    clearSearchHistory(cleanPk)
    clearBookmarksForAccount(cleanPk)
    clearReplaceableBaselinesForAccount(cleanPk)
    void useWotStore.getState().clearLocalCache(cleanPk)
    set({ accounts: nextAccounts, hasEncryptedVault: nextHasVault })
    if (isCurrent) {
      get().softLogout()
    }
  },

  softLogout: () => {
    const prevMeta = readMeta()
    const prevPk = get().pubkey?.toLowerCase()
    get().signer?.destroy()
    bindBunkerStatus(null, set)
    if (prevPk) {
      removeBunkerSession(prevPk)
    } else {
      removeBunkerSession()
    }
    useNostrStore.getState().resetUserSessionSoft()
    useListsStore.getState().resetLists()
    useGroupsStore.getState().resetGroups()
    useStatusStore.getState().resetStatuses()
    useWotStore.getState().resetSession()
    useComposerUiStore.getState().clearDraft()
    useSettingsStore.getState().switchSettingsAccount(null)
    if (prevMeta) {
      writeMeta({ ...prevMeta, locked: true })
    } else {
      writeMeta(null)
    }
    set({
      signer: null,
      pubkey: null,
      method: null,
      pendingMnemonicBackup: null,
      vaultUnlockPrompt: false,
    })
  },

  hardLogout: () => {
    const prevPk = get().pubkey?.toLowerCase()
    const knownPubkeys = [
      ...new Set(
        [prevPk, ...get().accounts.map((a) => a.pubkey.toLowerCase())].filter(
          (pk): pk is string => Boolean(pk && isValidHex64(pk)),
        ),
      ),
    ]
    get().signer?.destroy()
    bindBunkerStatus(null, set)
    useNostrStore.getState().resetUserState()
    useListsStore.getState().resetLists()
    useListsStore.getState().clearPublicCaches()
    useGroupsStore.getState().resetGroups()
    useStatusStore.getState().resetStatuses()
    useWotStore.getState().resetSession()
    useScrupleStore.getState().resetScrupleCache()
    for (const pk of knownPubkeys) {
      void useWotStore.getState().clearLocalCache(pk)
    }
    void deleteAllNip85CacheFromDb()
    useSettingsStore.getState().clearAllAccountSettings()
    clearAllChatMeta()
    clearAllSearchHistory()
    clearAllScheduledPosts()
    useComposerUiStore.getState().clearDraft()
    clearAllBookmarksStorage()
    clearAllReplaceableBaselines()
    clearNip05Cache()
    writeMeta(null)
    writeSavedAccounts([])
    removeBunkerSession()
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(ENCRYPTED_VAULT_KEY)
      }
    } catch {
      // ignore storage errors
    }
    set({
      signer: null,
      pubkey: null,
      method: null,
      accounts: [],
      hasEncryptedVault: false,
      pendingMnemonicBackup: null,
      authModalOpen: false,
      vaultUnlockPrompt: false,
    })
  },

  logout: () => {
    get().softLogout()
  },

  pingBunker: async () => {
    const s = get().signer
    if (s instanceof Nip46BunkerSigner) {
      return s.ping()
    }
    return false
  },

  reconnectBunker: async () => {
    const s = get().signer
    if (s instanceof Nip46BunkerSigner) {
      return s.reconnect()
    }
    return false
  },

  ensureBunkerConnected: async () => {
    const s = get().signer
    if (!(s instanceof Nip46BunkerSigner)) return false
    const ok = await s.ping()
    if (ok) return true
    return s.reconnect()
  },
}))
