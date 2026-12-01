import { create } from 'zustand'
import type { Event } from 'nostr-tools/pure'

interface ProfileViewState {
  activePubkey: string | null
  loadedEvents: Event[]
  queryRelays: string[]
  searchQuery: string
  setProfileContext: (pubkey: string, events: Event[], relays: string[]) => void
  setSearchQuery: (query: string) => void
  clearProfileContext: (pubkey?: string) => void
}

export const useProfileViewStore = create<ProfileViewState>((set) => ({
  activePubkey: null,
  loadedEvents: [],
  queryRelays: [],
  searchQuery: '',

  setProfileContext: (pubkey, events, relays) =>
    set((state) => ({
      activePubkey: pubkey,
      loadedEvents: events,
      queryRelays: relays,
      searchQuery: state.activePubkey === pubkey ? state.searchQuery : '',
    })),

  setSearchQuery: (query) => set({ searchQuery: query }),

  clearProfileContext: (pubkey) =>
    set((state) => {
      if (pubkey && state.activePubkey !== pubkey) return state
      return {
        activePubkey: null,
        loadedEvents: [],
        queryRelays: [],
        searchQuery: '',
      }
    }),
}))
