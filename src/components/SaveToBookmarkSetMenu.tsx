import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Bookmark, Check, Loader2, Lock, Plus, X } from 'lucide-react'
import { KIND_BOOKMARK_SET } from '../lib/nostr/nip51Sets'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'

interface SaveToBookmarkSetMenuProps {
  noteId: string
  onClose: () => void
}

export function SaveToBookmarkSetMenu({ noteId, onClose }: SaveToBookmarkSetMenuProps) {
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const bookmarkSets = useListsStore((s) => s.bookmarkSets)
  const createItemSet = useListsStore((s) => s.createItemSet)
  const addItemToSet = useListsStore((s) => s.addItemToSet)
  const removeItemFromSet = useListsStore((s) => s.removeItemFromSet)

  const [newName, setNewName] = useState('')
  const [isPrivate, setIsPrivate] = useState(false)
  const [creating, setCreating] = useState(false)
  const [busyDTag, setBusyDTag] = useState<string | null>(null)

  const cleanId = noteId.trim().toLowerCase()
  const sortedSets = useMemo(
    () =>
      Object.values(bookmarkSets).sort((a, b) =>
        b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : a.name.localeCompare(b.name),
      ),
    [bookmarkSets],
  )

  const handleToggle = async (dTag: string, alreadyIn: boolean) => {
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    setBusyDTag(dTag)
    try {
      if (alreadyIn) {
        await removeItemFromSet(KIND_BOOKMARK_SET, dTag, cleanId, 'note')
      } else {
        await addItemToSet(KIND_BOOKMARK_SET, dTag, cleanId, 'note')
      }
    } finally {
      setBusyDTag(null)
    }
  }

  const handleCreateAndSave = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newName.trim()
    if (!clean || creating) return
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    setCreating(true)
    try {
      const created = await createItemSet(KIND_BOOKMARK_SET, clean, isPrivate)
      if (created) {
        setNewName('')
        setIsPrivate(false)
        await addItemToSet(KIND_BOOKMARK_SET, created.dTag, cleanId, 'note')
      }
    } finally {
      setCreating(false)
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Save note to bookmark list"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Bookmark className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="text-sm font-semibold text-fw-text truncate">Save to bookmark list</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-60 overflow-y-auto divide-y divide-fw-outline-variant">
          {sortedSets.length === 0 ? (
            <div className="px-4 py-5 text-center text-xs text-fw-muted">
              No bookmark lists yet. Create one below!
            </div>
          ) : (
            sortedSets.map((setObj) => {
              const checked = setObj.items.includes(cleanId)
              const busy = busyDTag === setObj.dTag
              return (
                <button
                  key={setObj.dTag}
                  type="button"
                  disabled={busy || setObj.isLocked}
                  onClick={() => void handleToggle(setObj.dTag, checked)}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-fw-surface-2/60 transition cursor-pointer disabled:opacity-50"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-fw-text truncate">{setObj.name}</span>
                      {setObj.isPrivate && (
                        <Lock className="w-3 h-3 text-fw-success-text shrink-0" />
                      )}
                    </div>
                    <div className="text-[11px] text-fw-muted">
                      {setObj.items.length} {setObj.items.length === 1 ? 'note' : 'notes'}
                    </div>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition ${
                      checked
                        ? 'bg-fw-primary border-fw-primary text-fw-on-primary'
                        : 'border-fw-outline bg-fw-surface-0 text-transparent'
                    }`}
                  >
                    {busy ? (
                      <Loader2 className="w-3 h-3 animate-spin text-fw-text" />
                    ) : (
                      <Check className="w-3 h-3" />
                    )}
                  </span>
                </button>
              )
            })
          )}
        </div>

        <form
          onSubmit={handleCreateAndSave}
          className="p-3 border-t border-fw-outline-variant bg-fw-surface-0 space-y-2"
        >
          <div className="flex gap-1.5">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New bookmark list…"
              maxLength={60}
              className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-zap"
            />
            <button
              type="submit"
              disabled={!newName.trim() || creating}
              className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
            >
              {creating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
              Create
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <label className="inline-flex items-center gap-1.5 text-fw-muted cursor-pointer">
              <input
                type="checkbox"
                checked={isPrivate}
                onChange={(e) => setIsPrivate(e.target.checked)}
                className="accent-purple-500"
              />
              <Lock className="w-3 h-3 text-fw-success-text" />
              <span>Private encrypted</span>
            </label>
            <Link
              to="/lists?tab=bookmarks"
              onClick={() => {
                useNostrStore.getState().setToast(null)
                onClose()
              }}
              className="text-fw-accent-text hover:underline"
            >
              Manage lists →
            </Link>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}
