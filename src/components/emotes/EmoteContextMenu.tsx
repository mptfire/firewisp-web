import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { BookmarkPlus, Check, Copy, Loader2, Trash2 } from 'lucide-react'
import { normalizeEmojiPublicUrl } from '../../lib/emotes/userEmojiPacks'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'

export interface EmoteContextTarget {
  x: number
  y: number
  shortcode: string
  url: string
}

interface EmoteContextMenuState {
  target: EmoteContextTarget | null
  open: (target: EmoteContextTarget) => void
  close: () => void
}

const useEmoteContextMenuStore = create<EmoteContextMenuState>((set) => ({
  target: null,
  open: (target) => set({ target }),
  close: () => set({ target: null }),
}))

export function openEmoteContextMenu(target: EmoteContextTarget): void {
  const cleanCode = target.shortcode.trim().replace(/^:+|:+$/g, '')
  if (!cleanCode || !normalizeEmojiPublicUrl(target.url)) return
  useEmoteContextMenuStore.getState().open({
    ...target,
    shortcode: cleanCode,
  })
}

export function closeEmoteContextMenu(): void {
  useEmoteContextMenuStore.getState().close()
}

export function EmoteContextMenu() {
  const target = useEmoteContextMenuStore((s) => s.target)
  const close = useEmoteContextMenuStore((s) => s.close)
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const userEmojiPacks = useNostrStore((s) => s.userEmojiPacks)
  const saveEmojiToUserList = useNostrStore((s) => s.saveEmojiToUserList)
  const removeEmojiFromUserList = useNostrStore((s) => s.removeEmojiFromUserList)
  const setToast = useNostrStore((s) => s.setToast)
  const [busy, setBusy] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!target) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close()
      }
    }
    const onScroll = () => close()
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [target, close])

  if (!target || typeof document === 'undefined') return null

  const cleanCode = target.shortcode
  const lower = cleanCode.toLowerCase()
  const personalPack = pubkey
    ? userEmojiPacks.find((p) => p.id === `list:${pubkey.toLowerCase()}`)
    : undefined
  const isSavedInPersonal = Boolean(
    personalPack?.emojis.some((em) => em.shortcode.toLowerCase() === lower),
  )
  const isInAnyPack = userEmojiPacks.some((p) =>
    p.emojis.some((em) => em.shortcode.toLowerCase() === lower),
  )

  const menuWidth = 228
  const menuHeight = 148
  const left = Math.max(8, Math.min(target.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - menuWidth - 8))
  const top = Math.max(8, Math.min(target.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - menuHeight - 8))

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={`Emote :${cleanCode}: actions`}
      style={{ left, top, width: menuWidth }}
      className="fixed z-[90] bg-fw-surface-1 border border-fw-outline-variant shadow-2xl shadow-black/60 text-xs overflow-hidden"
    >
      <div className="px-3 py-2.5 bg-fw-surface-2 border-b border-fw-outline-variant flex items-center gap-2.5">
        <img
          src={target.url}
          alt={`:${cleanCode}:`}
          referrerPolicy="no-referrer"
          className="w-7 h-7 object-contain shrink-0"
        />
        <div className="min-w-0 flex-1">
          <div className="font-mono font-bold text-fw-text truncate">:{cleanCode}:</div>
          <div className="text-[10px] text-fw-muted">
            {isSavedInPersonal
              ? 'Saved in My Emotes (10030)'
              : isInAnyPack
                ? 'In your NIP-30 packs'
                : 'NIP-30 custom emote'}
          </div>
        </div>
      </div>

      <div className="py-1">
        {!pubkey || !signer?.canSign ? (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              close()
              openAuthModal()
            }}
            className="w-full px-3 py-2 text-left text-fw-text hover:bg-fw-surface-2 flex items-center gap-2 cursor-pointer transition"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
            <span>Sign in to save emote</span>
          </button>
        ) : isSavedInPersonal ? (
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await removeEmojiFromUserList(cleanCode)
                close()
              } finally {
                setBusy(false)
              }
            }}
            className="w-full px-3 py-2 text-left text-fw-error-text hover:bg-red-500/10 disabled:opacity-50 flex items-center gap-2 cursor-pointer transition"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>Remove from My Emotes</span>
          </button>
        ) : (
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await saveEmojiToUserList(cleanCode, target.url)
                close()
              } finally {
                setBusy(false)
              }
            }}
            className="w-full px-3 py-2 text-left text-fw-text hover:bg-fw-primary-container hover:text-fw-accent-text disabled:opacity-50 flex items-center gap-2 font-semibold cursor-pointer transition"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text shrink-0" />
            ) : isInAnyPack ? (
              <Check className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
            ) : (
              <BookmarkPlus className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
            )}
            <span>Add to My Emotes</span>
          </button>
        )}

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            void navigator.clipboard?.writeText(`:${cleanCode}:`)
            setToast(`Copied :${cleanCode}:`)
            close()
          }}
          className="w-full px-3 py-2 text-left text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text flex items-center gap-2 cursor-pointer transition"
        >
          <Copy className="w-3.5 h-3.5 text-fw-muted shrink-0" />
          <span>Copy :{cleanCode}:</span>
        </button>
      </div>
    </div>,
    document.body,
  )
}
