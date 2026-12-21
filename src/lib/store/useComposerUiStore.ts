import { create } from 'zustand'

/** Inline new-post composer open state (Feed page renders the composer in place, docked as before). */
interface ComposerUiState {
  newPostOpen: boolean
  openNewPost: () => void
  closeNewPost: () => void
  toggleNewPost: () => void
}

export const useComposerUiStore = create<ComposerUiState>((set) => ({
  newPostOpen: false,
  openNewPost: () => set({ newPostOpen: true }),
  closeNewPost: () => set({ newPostOpen: false }),
  toggleNewPost: () => set((s) => ({ newPostOpen: !s.newPostOpen })),
}))
