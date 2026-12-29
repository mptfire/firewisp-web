import { create } from 'zustand'

interface ThreadPaneState {
  selectedEventId: string | null
  hintRelays?: string[]
  hintAuthors?: string[]
  openThreadInPane: (
    eventId: string,
    hints?: { hintRelays?: string[]; hintAuthors?: string[] },
  ) => void
  closeThreadPane: () => void
}

/**
 * Desktop 3-pane master-detail store for Home (`/`):
 * clicking a feed or trending note opens its thread cleanly inside Pane 3
 * without losing center feed scroll position; closing snaps back to Trending.
 */
export const useThreadPaneStore = create<ThreadPaneState>((set) => ({
  selectedEventId: null,
  hintRelays: undefined,
  hintAuthors: undefined,
  openThreadInPane: (eventId, hints) =>
    set({
      selectedEventId: eventId.trim().toLowerCase(),
      hintRelays: hints?.hintRelays,
      hintAuthors: hints?.hintAuthors,
    }),
  closeThreadPane: () =>
    set({
      selectedEventId: null,
      hintRelays: undefined,
      hintAuthors: undefined,
    }),
}))
