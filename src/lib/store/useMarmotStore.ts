/**
 * Lazy Zustand store for Marmot MLS (`@internet-privacy/marmot-ts`).
 * Never statically imports `@internet-privacy/marmot-ts` — the MLS engine chunk
 * only loads when the user activates Marmot in /chat.
 */
import { create } from 'zustand'
import type {
  FireWispMarmotRuntime,
  MarmotGroupSummary,
  MarmotMessageRecord,
} from '../../messaging/marmot/marmotRuntime'
import { useAuthStore } from './useAuthStore'
import { useNostrStore } from './useNostrStore'

interface MarmotState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
  ownerPubkey: string | null
  keyPackagePublished: boolean
  groups: MarmotGroupSummary[]
  messagesByPeer: Record<string, MarmotMessageRecord[]>
  peerKeyPackageStatus: Record<string, 'checking' | 'ready' | 'missing'>

  initMarmot: () => Promise<boolean>
  publishKeyPackage: () => Promise<void>
  checkPeerKeyPackage: (peerPubkey: string) => Promise<boolean>
  sendDirectMessage: (peerPubkey: string, content: string) => Promise<MarmotMessageRecord>
  resetMarmot: () => void
}

let runtimeInstance: FireWispMarmotRuntime | null = null
let initPromise: Promise<boolean> | null = null

export const useMarmotStore = create<MarmotState>((set, get) => ({
  status: 'idle',
  error: null,
  ownerPubkey: null,
  keyPackagePublished: false,
  groups: [],
  messagesByPeer: {},
  peerKeyPackageStatus: {},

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
          onMessage: (msg) => {
            if (!msg.peerPubkey) return
            const pk = msg.peerPubkey.toLowerCase()
            set((state) => {
              const prev = state.messagesByPeer[pk] ?? []
              if (prev.some((m) => m.id === msg.id)) return state
              const next = [...prev, msg].sort((a, b) => a.createdAt - b.createdAt)
              return {
                messagesByPeer: {
                  ...state.messagesByPeer,
                  [pk]: next,
                },
              }
            })
          },
          onGroupsChanged: (groups) => {
            set({ groups })
          },
        })
        runtimeInstance = rt
        const { keyPackagePublished } = await rt.start(nostr.userDmRelays)
        set({
          status: 'ready',
          error: null,
          keyPackagePublished,
        })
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

  publishKeyPackage: async () => {
    const ok = await get().initMarmot()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Marmot MLS is not ready')
    }
    await runtimeInstance.publishKeyPackage()
    set({ keyPackagePublished: true })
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
      groups: [],
      messagesByPeer: {},
      peerKeyPackageStatus: {},
    })
  },
}))
