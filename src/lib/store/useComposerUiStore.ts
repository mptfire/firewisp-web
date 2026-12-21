import { create } from 'zustand'

/** Inline new-post composer open state & in-session draft (Feed page renders the composer in place). */
interface ComposerUiState {
  newPostOpen: boolean
  draftText: string
  draftPubkey: string | null
  openNewPost: () => void
  closeNewPost: () => void
  toggleNewPost: () => void
  setDraftText: (text: string, pubkey: string | null) => void
  clearDraft: () => void
}

export const useComposerUiStore = create<ComposerUiState>((set) => ({
  newPostOpen: false,
  draftText: '',
  draftPubkey: null,
  openNewPost: () => set({ newPostOpen: true }),
  closeNewPost: () => set({ newPostOpen: false }),
  toggleNewPost: () => set((s) => ({ newPostOpen: !s.newPostOpen })),
  setDraftText: (draftText, draftPubkey) => set({ draftText, draftPubkey }),
  clearDraft: () => set({ draftText: '', draftPubkey: null }),
}))
