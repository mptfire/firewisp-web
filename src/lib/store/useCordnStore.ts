/**
 * Lazy Zustand store for Cordn MLS rooms (ContextVM coordinator over Nostr).
 * Never statically imports `@cordn/core`, `@contextvm/sdk`, or `ts-mls` —
 * the Cordn MLS chunk is dynamically imported ONLY when the user opens or uses Cordn.
 */
import { create } from 'zustand'
import type {
  CordnOutboundJoin,
  CordnPendingJoinRequest,
  CordnRoomMessage,
  CordnRoomSummary,
  FireWispCordnRuntime,
} from '../../messaging/cordn/cordnRuntime'
import { useAuthStore } from './useAuthStore'

function cordnPresenceKey(pubkey: string): string {
  return `fw_cordn_active_v1_${pubkey.toLowerCase()}`
}

export function hasLocalCordnActivity(pubkey: string | null | undefined): boolean {
  if (!pubkey || typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(cordnPresenceKey(pubkey)) === '1'
  } catch {
    return false
  }
}

function markLocalCordnActivity(pubkey: string | null | undefined, active: boolean): void {
  if (!pubkey || typeof localStorage === 'undefined') return
  try {
    if (active) {
      localStorage.setItem(cordnPresenceKey(pubkey), '1')
    } else {
      localStorage.removeItem(cordnPresenceKey(pubkey))
    }
  } catch {
    // ignore storage errors
  }
}

interface CordnState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string | null
  ownerPubkey: string | null
  rooms: CordnRoomSummary[]
  messagesByGid: Record<string, CordnRoomMessage[]>
  outboundJoins: CordnOutboundJoin[]
  syncingGid: string | null

  initCordn: () => Promise<boolean>
  createRoom: (params: { name: string; description?: string }) => Promise<CordnRoomSummary>
  createWelcomeFireWispRoom: () => Promise<CordnRoomSummary>
  requestJoinRoom: (inviteOrGid: string) => Promise<CordnOutboundJoin>
  pollWelcomes: () => Promise<CordnRoomSummary[]>
  syncRoom: (gid: string) => Promise<void>
  sendMessage: (gid: string, text: string) => Promise<void>
  approveJoinRequest: (gid: string, req: CordnPendingJoinRequest) => Promise<void>
  kickMember: (gid: string, targetPubkey: string) => Promise<void>
  leaveRoom: (gid: string) => Promise<void>
  resetCordn: () => void
}

let runtimeInstance: FireWispCordnRuntime | null = null
let initPromise: Promise<boolean> | null = null

export const useCordnStore = create<CordnState>((set, get) => ({
  status: 'idle',
  error: null,
  ownerPubkey: null,
  rooms: [],
  messagesByGid: {},
  outboundJoins: [],
  syncingGid: null,

  initCordn: async () => {
    const auth = useAuthStore.getState()
    const pubkey = auth.pubkey?.toLowerCase() ?? null
    const signer = auth.signer
    if (!pubkey || !signer?.canSign) {
      set({ status: 'error', error: 'Sign in with a Nostr signer to use Cordn MLS rooms.' })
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
        const mod = await import('../../messaging/cordn/cordnRuntime')
        const rt = new mod.FireWispCordnRuntime(signer)
        runtimeInstance = rt
        const loaded = await rt.loadAll()
        if (loaded.rooms.length > 0 || loaded.outboundJoins.length > 0) {
          markLocalCordnActivity(pubkey, true)
        }
        set({
          status: 'ready',
          error: null,
          rooms: loaded.rooms,
          messagesByGid: loaded.messagesByGid,
          outboundJoins: loaded.outboundJoins,
        })
        return true
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to initialize Cordn MLS'
        set({ status: 'error', error: message })
        return false
      } finally {
        initPromise = null
      }
    })()

    return initPromise
  },

  createRoom: async (params) => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    const room = await runtimeInstance.createRoom(params)
    markLocalCordnActivity(get().ownerPubkey, true)
    set((s) => ({
      rooms: [room, ...s.rooms.filter((r) => r.gid !== room.gid)],
      messagesByGid: { ...s.messagesByGid, [room.gid]: s.messagesByGid[room.gid] ?? [] },
    }))
    return room
  },

  createWelcomeFireWispRoom: async () => {
    const mod = await import('../../messaging/cordn/cordnRuntime')
    return get().createRoom({
      name: mod.WELCOME_FIREWISP_ROOM_NAME,
      description: mod.WELCOME_FIREWISP_ROOM_DESC,
    })
  },

  requestJoinRoom: async (inviteOrGid) => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    const outbound = await runtimeInstance.requestJoinRoom(inviteOrGid)
    markLocalCordnActivity(get().ownerPubkey, true)
    set((s) => ({
      outboundJoins: [outbound, ...s.outboundJoins.filter((j) => j.gid !== outbound.gid)],
    }))
    return outbound
  },

  pollWelcomes: async () => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    const joined = await runtimeInstance.pollWelcomes()
    if (joined.length > 0) {
      const loaded = await runtimeInstance.loadAll()
      set({
        rooms: loaded.rooms,
        messagesByGid: loaded.messagesByGid,
        outboundJoins: loaded.outboundJoins,
      })
    }
    return joined
  },

  syncRoom: async (gid) => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    set({ syncingGid: gid })
    try {
      const { room, messages } = await runtimeInstance.syncRoom(gid)
      set((s) => ({
        rooms: [room, ...s.rooms.filter((r) => r.gid !== room.gid)].sort(
          (a, b) => b.lastMessageAt - a.lastMessageAt,
        ),
        messagesByGid: { ...s.messagesByGid, [gid]: messages },
      }))
    } finally {
      set((s) => (s.syncingGid === gid ? { syncingGid: null } : s))
    }
  },

  sendMessage: async (gid, text) => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    const { room, message } = await runtimeInstance.sendMessage(gid, text)
    set((s) => ({
      rooms: [room, ...s.rooms.filter((r) => r.gid !== room.gid)].sort(
        (a, b) => b.lastMessageAt - a.lastMessageAt,
      ),
      messagesByGid: {
        ...s.messagesByGid,
        [gid]: [...(s.messagesByGid[gid] ?? []), message],
      },
    }))
  },

  approveJoinRequest: async (gid, req) => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    const room = await runtimeInstance.approveJoinRequest(gid, req)
    set((s) => ({
      rooms: [room, ...s.rooms.filter((r) => r.gid !== room.gid)].sort(
        (a, b) => b.lastMessageAt - a.lastMessageAt,
      ),
    }))
  },

  kickMember: async (gid, targetPubkey) => {
    const ok = await get().initCordn()
    if (!ok || !runtimeInstance) {
      throw new Error(get().error || 'Cordn MLS is not ready')
    }
    const room = await runtimeInstance.kickMember(gid, targetPubkey)
    set((s) => ({
      rooms: [room, ...s.rooms.filter((r) => r.gid !== room.gid)].sort(
        (a, b) => b.lastMessageAt - a.lastMessageAt,
      ),
    }))
  },

  leaveRoom: async (gid) => {
    if (runtimeInstance) {
      await runtimeInstance.leaveLocalRoom(gid)
    }
    set((s) => {
      const nextMsgs = { ...s.messagesByGid }
      delete nextMsgs[gid]
      const nextRooms = s.rooms.filter((r) => r.gid !== gid)
      if (nextRooms.length === 0 && s.outboundJoins.length === 0) {
        markLocalCordnActivity(s.ownerPubkey, false)
      }
      return {
        rooms: nextRooms,
        messagesByGid: nextMsgs,
      }
    })
  },

  resetCordn: () => {
    if (runtimeInstance) {
      runtimeInstance.dispose()
      runtimeInstance = null
    }
    initPromise = null
    set({
      status: 'idle',
      error: null,
      ownerPubkey: null,
      rooms: [],
      messagesByGid: {},
      outboundJoins: [],
      syncingGid: null,
    })
  },
}))
