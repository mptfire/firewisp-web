/**
 * Lazy Zustand store for Marmot MLS (`@internet-privacy/marmot-ts`).
 * Never statically imports `@internet-privacy/marmot-ts` — the MLS engine chunk
 * only loads when the user activates Marmot in /chat (or already has a persisted
 * Marmot client ID on this browser).
 */
import { create } from 'zustand'
import type { MarmotWelcomeRumor } from '../nostr/nip17'
import type {
  FireWispMarmotRuntime,
  LatestKeyPackageOwner,
  MarmotGroupSummary,
  MarmotMessageRecord,
} from '../../messaging/marmot/marmotRuntime'
import { useAuthStore } from './useAuthStore'
import { useNostrStore } from './useNostrStore'

export function hasLocalMarmotProfile(pubkey: string | null | undefined): boolean {
  if (!pubkey || typeof localStorage === 'undefined') return false
  try {
    return Boolean(localStorage.getItem(`fw_marmot_client_id_v1_${pubkey.toLowerCase()}`))
  } catch {
    return false
  }
}

function appendUniqueMessage(
  list: MarmotMessageRecord[] | undefined,
  msg: MarmotMessageRecord,
): MarmotMessageRecord[] {
  const prev = list ?? []
  if (prev.some((m) => m.id === msg.id)) return prev
  return [...prev, msg].sort((a, b) => a.createdAt - b.createdAt)
}

interface MarmotState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
  ownerPubkey: string | null
  keyPackagePublished: boolean
  keyPackageRelayListPublished: boolean
  keyPackageOwner: LatestKeyPackageOwner
  groups: MarmotGroupSummary[]
  messagesByPeer: Record<string, MarmotMessageRecord[]>
  messagesByGroup: Record<string, MarmotMessageRecord[]>
  peerKeyPackageStatus: Record<string, 'checking' | 'ready' | 'missing'>
  pendingWelcomeRumors: MarmotWelcomeRumor[]

  initMarmot: () => Promise<boolean>
  publishKeyPackage: () => Promise<void>
  refreshKeyPackageOwner: (force?: boolean) => Promise<LatestKeyPackageOwner>
  checkPeerKeyPackage: (peerPubkey: string) => Promise<boolean>
  receiveWelcomeRumor: (rumor: MarmotWelcomeRumor) => void
  sendDirectMessage: (peerPubkey: string, content: string) => Promise<MarmotMessageRecord>
  sendGroupMessage: (groupId: string, content: string) => Promise<MarmotMessageRecord>
  resetMarmot: () => void
}

let runtimeInstance: FireWispMarmotRuntime | null = null
let initPromise: Promise<boolean> | null = null

export const useMarmotStore = create<MarmotState>((set, get) => ({
  status: 'idle',
  error: null,
  ownerPubkey: null,
  keyPackagePublished: false,
  keyPackageRelayListPublished: false,
  keyPackageOwner: 'unknown',
  groups: [],
  messagesByPeer: {},
  messagesByGroup: {},
  peerKeyPackageStatus: {},
  pendingWelcomeRumors: [],

  initMarmot: async () => {
    const auth = useAuthStore.getState()
    const pubkey = auth.pubkey?.toLowerCase() ?? null
    const signer = auth.signer
    if (!pubkey || !signer?.canSign || !signer.canEncrypt) {
      set({ status: 'error', error: 'Sign in with a NIP-44 capable signer to use Marmot MLS.' })
      return false
    }

    if (runtimeInstance && get().ownerPubkey === pubkey && get().status === 'ready') {
      return true
    }

    if (initPromise && get().ownerPubkey === pubkey) {
      return initPromise
    }

    if (runtimeInstance) {
      runtimeInstance.dispose()
      runtimeInstance = null
    }

    set({ status: 'loading', error: null, ownerPubkey: pubkey })

    initPromise = (async () => {
      try {
        const mod = await import('../../messaging/marmot/marmotRuntime')
        const nostr = useNostrStore.getState()
        const rt = new mod.FireWispMarmotRuntime({
          signer,
          relays: [...nostr.userWriteRelays, ...nostr.userDmRelays],
          ownDmRelays: [...nostr.userDmRelays],
          onMessage: (msg) => {
            set((state) => {
              const nextByGroup = {
                ...state.messagesByGroup,
                [msg.groupId]: appendUniqueMessage(state.messagesByGroup[msg.groupId], msg),
              }
              if (!msg.peerPubkey) {
                return { messagesByGroup: nextByGroup }
              }
              const pk = msg.peerPubkey.toLowerCase()
              return {
                messagesByGroup: nextByGroup,
                messagesByPeer: {
                  ...state.messagesByPeer,
                  [pk]: appendUniqueMessage(state.messagesByPeer[pk], msg),
                },
              }
            })
          },
          onGroupsChanged: (groups) => {
            set({ groups })
          },
        })
        runtimeInstance = rt
        const {
          keyPackagePublished,
          keyPackageRelayListPublished,
          keyPackageOwner,
          cachedMessages,
        } = await rt.start(nostr.userDmRelays)

        set((state) => {
          const nextByGroup = { ...state.messagesByGroup }
          const nextByPeer = { ...state.messagesByPeer }
          for (const msg of cachedMessages) {
            nextByGroup[msg.groupId] = appendUniqueMessage(nextByGroup[msg.groupId], msg)
            if (msg.peerPubkey) {
              const pk = msg.peerPubkey.toLowerCase()
              nextByPeer[pk] = appendUniqueMessage(nextByPeer[pk], msg)
            }
          }
          return {
            status: 'ready',
            error: null,
            keyPackagePublished,
            keyPackageRelayListPublished,
            keyPackageOwner,
            messagesByGroup: nextByGroup,
            messagesByPeer: nextByPeer,
          }
        })

        // Drain any kind:444 Welcomes unwrapped before Marmot finished initializing
        const queued = get().pendingWelcomeRumors
        if (queued.length > 0 && runtimeInstance === rt) {
          set({ pendingWelcomeRumors: [] })
          for (const rumor of queued) {
            if (runtimeInstance !== rt) break
            await rt.handleWelcomeRumor(rumor)
          }
        }
        return true
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to initialize Marmot MLS'
        set({ status: 'error', error: message })
        return false
      } finally {
        initPromise = null
      }
    })()

    return initPromise
  },

  receiveWelcomeRumor: (rumor) => {
    const auth = useAuthStore.getState()
    const pubkey = auth.pubkey?.toLowerCase() ?? null
    if (!pubkey) return

    if (runtimeInstance && get().ownerPubkey === pubkey && get().status === 'ready') {
      void runtimeInstance.handleWelcomeRumor(rumor)
      return
    }

    set((state) => {
      if (state.pendingWelcomeRumors.some((r) => r.id === rumor.id)) return state
      return { pendingWelcomeRumors: [...state.pendingWelcomeRumors.slice(-49), rumor] }
    })

    // Only auto-start the lazy MLS runtime if this browser actually holds a local KeyPackage slot.
    if (get().status === 'idle' && hasLocalMarmotProfile(pubkey) && auth.signer?.canEncrypt) {
      void get().initMarmot()
    }
  },

  publishKeyPackage: async () => {
    const ok = await get().initMarmot()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Marmot MLS is not ready')
    }
    const { relayListPublished, keyPackageOwner } = await runtimeInstance.publishKeyPackage()
    set({
      keyPackagePublished: true,
      keyPackageRelayListPublished: relayListPublished || get().keyPackageRelayListPublished,
      keyPackageOwner,
    })
  },

  refreshKeyPackageOwner: async (force = false) => {
    if (!runtimeInstance || get().status !== 'ready') {
      return get().keyPackageOwner
    }
    const owner = await runtimeInstance.checkLatestKeyPackageOwner(undefined, force)
    if (owner !== get().keyPackageOwner) {
      set({ keyPackageOwner: owner })
    }
    return owner
  },

  checkPeerKeyPackage: async (peerPubkey) => {
    const cleanPeer = peerPubkey.trim().toLowerCase()
    const existing = get().peerKeyPackageStatus[cleanPeer]
    if (existing === 'ready') return true
    set((s) => ({
      peerKeyPackageStatus: { ...s.peerKeyPackageStatus, [cleanPeer]: 'checking' },
    }))
    const ok = await get().initMarmot()
    if (!ok || !runtimeInstance) {
      set((s) => ({
        peerKeyPackageStatus: { ...s.peerKeyPackageStatus, [cleanPeer]: 'missing' },
      }))
      return false
    }
    const peerRelays = useNostrStore.getState().relayLists[cleanPeer]?.write ?? []
    const kp = await runtimeInstance.findPeerKeyPackage(cleanPeer, peerRelays)
    const found = Boolean(kp)
    set((s) => ({
      peerKeyPackageStatus: {
        ...s.peerKeyPackageStatus,
        [cleanPeer]: found ? 'ready' : 'missing',
      },
    }))
    return found
  },

  sendDirectMessage: async (peerPubkey, content) => {
    const ok = await get().initMarmot()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Marmot MLS failed to initialize')
    }
    const cleanPeer = peerPubkey.trim().toLowerCase()
    const peerRelays = useNostrStore.getState().relayLists[cleanPeer]?.write ?? []
    return runtimeInstance.sendDirectMessage({
      peerPubkey: cleanPeer,
      content,
      peerRelays,
    })
  },

  sendGroupMessage: async (groupId, content) => {
    const ok = await get().initMarmot()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Marmot MLS failed to initialize')
    }
    return runtimeInstance.sendGroupMessage({ groupId, content })
  },

  resetMarmot: () => {
    if (runtimeInstance) {
      runtimeInstance.dispose()
      runtimeInstance = null
    }
    initPromise = null
    set({
      status: 'idle',
      error: null,
      ownerPubkey: null,
      keyPackagePublished: false,
      keyPackageRelayListPublished: false,
      keyPackageOwner: 'unknown',
      groups: [],
      messagesByPeer: {},
      messagesByGroup: {},
      peerKeyPackageStatus: {},
      pendingWelcomeRumors: [],
    })
  },
}))
