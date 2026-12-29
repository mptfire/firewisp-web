import { create } from 'zustand'

interface ThreadPaneState {
  selectedEventId: string | null
  expanded: boolean
  hintRelays?: string[]
  hintAuthors?: string[]
  openThreadInPane: (
    eventId: string,
    hints?: { hintRelays?: string[]; hintAuthors?: string[] },
  ) => void
  toggleExpandThreadPane: () => void
  setExpandedThreadPane: (expanded: boolean) => void
  closeThreadPane: () => void
}

/**
 * Desktop 3-pane master-detail store for Home (`/`):
 * clicking a feed or trending note opens its thread cleanly inside Pane 3
 * without losing center feed scroll position; Full smoothly expands Pane 3
 * across Panes 2 & 3 without unmounting; closing snaps back to Trending.
 */
export const useThreadPaneStore = create<ThreadPaneState>((set) => ({
  selectedEventId: null,
  expanded: false,
  hintRelays: undefined,
  hintAuthors: undefined,
  openThreadInPane: (eventId, hints) =>
    set({
      selectedEventId: eventId.trim().toLowerCase(),
      hintRelays: hints?.hintRelays,
      hintAuthors: hints?.hintAuthors,
    }),
  toggleExpandThreadPane: () =>
    set((s) => ({ expanded: s.selectedEventId ? !s.expanded : false })),
  setExpandedThreadPane: (expanded) =>
    set((s) => ({ expanded: s.selectedEventId ? expanded : false })),
  closeThreadPane: () =>
    set({
      selectedEventId: null,
      expanded: false,
      hintRelays: undefined,
      hintAuthors: undefined,
    }),
}))
