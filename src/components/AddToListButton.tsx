import { Suspense, lazy, useMemo, useRef, useState } from 'react'
import { Heart, Plus } from 'lucide-react'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'

const AddToListMenu = lazy(() =>
  import('./AddToListMenu').then((m) => ({ default: m.AddToListMenu })),
)

export function AddToListButton({
  pubkey,
  displayName,
  variant = 'compact',
  showFavorite = variant !== 'icon',
  className = '',
}: {
  pubkey: string
  displayName: string
  variant?: 'compact' | 'icon' | 'profile'
  showFavorite?: boolean
  className?: string
}) {
  const myPubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const lists = useListsStore((s) => s.lists)
  const toggleFavorite = useListsStore((s) => s.toggleFavorite)

  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)
  const btnRef = useRef<HTMLButtonElement | null>(null)

  const cleanPk = pubkey.trim().toLowerCase()
  const isMe = Boolean(myPubkey && myPubkey.toLowerCase() === cleanPk)

  const inListsCount = useMemo(() => {
    let count = 0
    for (const l of Object.values(lists)) {
      if (l.members.includes(cleanPk)) count++
    }
    return count
  }, [lists, cleanPk])

  const isFavorite = Boolean(lists[FAVORITES_LIST_DTAG]?.members.includes(cleanPk))

  if (isMe || !cleanPk) return null

  const requireSignerOrWarn = () => {
    if (signer?.canSign) return true
    if (myPubkey) {
      useNostrStore
        .getState()
        .setToast('Sign in with a signing key (extension, Bunker, or nsec) to manage lists')
    } else {
      openAuthModal()
    }
    return false
  }

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (!requireSignerOrWarn()) return
    if (anchorRect) {
      setAnchorRect(null)
    } else if (btnRef.current) {
      setAnchorRect(btnRef.current.getBoundingClientRect())
    }
  }

  const handleFavoriteClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation()
    if (!requireSignerOrWarn()) return
    void toggleFavorite(cleanPk, displayName)
  }

  const baseStyle =
    inListsCount > 0
      ? 'bg-purple-500/25 hover:bg-purple-500/35 border-purple-400/60 text-fw-verified-text'
      : 'bg-purple-500/10 hover:bg-purple-500/25 border-purple-500/25 hover:border-purple-500/50 text-fw-verified-text hover:text-fw-verified-text'

  const favStyle = isFavorite
    ? 'bg-rose-500/25 hover:bg-rose-500/35 border-rose-400/60 text-rose-400'
    : 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/25 hover:border-rose-500/50 text-fw-muted hover:text-rose-400'

  const sizeClass =
    variant === 'profile'
      ? 'px-3 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5'
      : variant === 'icon'
        ? 'p-1 rounded-md border flex items-center justify-center'
        : 'p-1.5 rounded-lg border flex items-center justify-center'

  return (
    <span className={`inline-flex items-center gap-1 shrink-0 ${className}`}>
      {showFavorite && (
        <button
          type="button"
          onClick={handleFavoriteClick}
          aria-pressed={isFavorite}
          title={
            isFavorite
              ? `Remove ${displayName} from FireWisp Favorites`
              : `Add ${displayName} to FireWisp Favorites`
          }
          aria-label={
            isFavorite
              ? `Remove ${displayName} from favorites`
              : `Favorite ${displayName}`
          }
          className={`${sizeClass} transition cursor-pointer shrink-0 ${favStyle}`}
        >
          <Heart className={`${variant === 'icon' ? 'w-3 h-3' : 'w-3.5 h-3.5'} ${isFavorite ? 'fill-current' : ''}`} />
          {variant === 'profile' && <span>{isFavorite ? 'Favorited' : 'Favorite'}</span>}
        </button>
      )}
      <button
        ref={btnRef}
        type="button"
        onClick={handleClick}
        title={
          inListsCount > 0
            ? `${displayName} is in ${inListsCount} ${inListsCount === 1 ? 'list' : 'lists'}`
            : `Add ${displayName} to list`
        }
        aria-label={`Add ${displayName} to list`}
        className={`${sizeClass} transition cursor-pointer shrink-0 ${baseStyle}`}
      >
        <Plus className={variant === 'icon' ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
        {variant === 'profile' && <span>{inListsCount > 0 ? `Lists (${inListsCount})` : 'List'}</span>}
      </button>

      {anchorRect && (
        <Suspense fallback={null}>
          <AddToListMenu
            targetPubkey={cleanPk}
            displayName={displayName}
            anchorRect={anchorRect}
            onClose={() => setAnchorRect(null)}
          />
        </Suspense>
      )}
    </span>
  )
}
