import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { Loader2, Search, UserMinus, UserPlus, Users, X } from 'lucide-react'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { normalizeSearchText } from '../lib/nostr/profileSearch'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { Avatar } from './Avatar'
import { EmoteText } from './emotes/EmoteText'
import { WotBadge } from './WotBadge'

interface FollowingListModalProps {
  displayName: string
  followingPubkeys: string[]
  followerPubkeys?: string[]
  mutualPubkeys: string[]
  initialTab: 'all' | 'followers' | 'mutuals'
  isMe: boolean
  followersLoading?: boolean
  followersTotalCount?: number | null
  hasMoreFollowers?: boolean
  onRequestFollowers?: () => void
  onLoadMoreFollowers?: () => void
  onClose: () => void
}

const PAGE_SIZE = 50

export function FollowingListModal({
  displayName,
  followingPubkeys,
  followerPubkeys = [],
  mutualPubkeys,
  initialTab,
  isMe,
  followersLoading = false,
  followersTotalCount = null,
  hasMoreFollowers = false,
  onRequestFollowers,
  onLoadMoreFollowers,
  onClose,
}: FollowingListModalProps) {
  const myPubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)

  const canShowMutuals = !isMe && mutualPubkeys.length > 0
  const [activeTab, setActiveTab] = useState<'all' | 'followers' | 'mutuals'>(
    initialTab === 'mutuals' && !canShowMutuals ? 'all' : initialTab,
  )
  const [query, setQuery] = useState('')
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE)
  }, [activeTab, query])

  useEffect(() => {
    if (activeTab === 'followers') {
      onRequestFollowers?.()
    }
  }, [activeTab, onRequestFollowers])

  const followSet = useMemo(() => new Set(follows.map((p) => p.toLowerCase())), [follows])

  const sourceList = useMemo(
    () =>
      activeTab === 'followers'
        ? followerPubkeys
        : activeTab === 'mutuals' && canShowMutuals
          ? mutualPubkeys
          : followingPubkeys,
    [activeTab, canShowMutuals, followerPubkeys, mutualPubkeys, followingPubkeys],
  )

  const filteredPubkeys = useMemo(() => {
    const q = normalizeSearchText(query)
    if (!q) return sourceList
    return sourceList.filter((pk) => {
      if (pk.toLowerCase().includes(q)) return true
      const p = profiles[pk]
      if (p) {
        if (normalizeSearchText(p.display_name || '').includes(q)) return true
        if (normalizeSearchText(p.name || '').includes(q)) return true
        if (normalizeSearchText(p.nip05 || '').includes(q)) return true
      }
      try {
        return nip19.npubEncode(pk).toLowerCase().includes(q)
      } catch {
        return false
      }
    })
  }, [sourceList, query, profiles])

  const visiblePubkeys = useMemo(
    () => filteredPubkeys.slice(0, visibleLimit),
    [filteredPubkeys, visibleLimit],
  )

  useEffect(() => {
    const missing = visiblePubkeys.filter((pk) => !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [visiblePubkeys, profiles, fetchProfiles])

  const handleToggleFollow = async (targetPk: string) => {
    if (!myPubkey) {
      onClose()
      openAuthModal()
      return
    }
    await toggleFollow(targetPk)
  }

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`${displayName} following list`}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[82vh] flex flex-col rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Users className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="font-bold text-sm text-fw-text truncate">{displayName}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close following list"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-fw-outline-variant text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`flex-1 py-2.5 border-b-2 transition cursor-pointer ${
              activeTab === 'all'
                ? 'border-fw-primary text-fw-text'
                : 'border-transparent text-fw-muted hover:text-fw-text'
            }`}
          >
            Following ({followingPubkeys.length.toLocaleString()})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('followers')}
            className={`flex-1 py-2.5 border-b-2 transition cursor-pointer ${
              activeTab === 'followers'
                ? 'border-fw-primary text-fw-text'
                : 'border-transparent text-fw-muted hover:text-fw-text'
            }`}
          >
            {(() => {
              const count = Math.max(followerPubkeys.length, followersTotalCount ?? 0)
              return count > 0 || followersTotalCount !== null
                ? `Followers (${count.toLocaleString()})`
                : 'Followers'
            })()}
          </button>
          {canShowMutuals && (
            <button
              type="button"
              onClick={() => setActiveTab('mutuals')}
              className={`flex-1 py-2.5 border-b-2 transition cursor-pointer ${
                activeTab === 'mutuals'
                  ? 'border-fw-primary text-fw-text'
                  : 'border-transparent text-fw-muted hover:text-fw-text'
              }`}
            >
              Mutuals ({mutualPubkeys.length.toLocaleString()})
            </button>
          )}
        </div>

        {/* Filter input */}
        <div className="px-3 py-2 border-b border-fw-outline-variant">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fw-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by name, @handle, NIP-05, or npub…"
              className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary"
            />
          </div>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant">
          {activeTab === 'followers' && followersLoading && followerPubkeys.length === 0 ? (
            <div className="py-12 px-4 flex flex-col items-center gap-2 text-xs text-fw-muted">
              <Loader2 className="w-5 h-5 animate-spin text-fw-accent-text" />
              <span>Loading followers from relays…</span>
            </div>
          ) : visiblePubkeys.length === 0 ? (
            <div className="py-10 px-4 text-center text-xs text-fw-muted">
              {query.trim() ? 'No matching accounts.' : 'No accounts found.'}
            </div>
          ) : (
            visiblePubkeys.map((pk) => {
              const prof = profiles[pk]
              let shortNpub = `${pk.slice(0, 12)}…`
              try {
                shortNpub = `${nip19.npubEncode(pk).slice(0, 14)}…`
              } catch {
                // fallback to hex prefix
              }
              const rowName = prof?.display_name || prof?.name || shortNpub
              const subHandle = prof?.nip05
                ? prof.nip05.replace(/^_@/, '')
                : prof?.name && prof.display_name && prof.name !== prof.display_name
                  ? `@${prof.name}`
                  : shortNpub
              const rowIsMe = Boolean(myPubkey && myPubkey.toLowerCase() === pk.toLowerCase())
              const rowFollowing = followSet.has(pk.toLowerCase())

              return (
                <div key={pk} className="px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:bg-fw-surface-2/60">
                  <Link
                    to={`/p/${pk}`}
                    onClick={onClose}
                    className="flex items-center gap-2.5 min-w-0 flex-1"
                  >
                    <Avatar src={prof?.picture} pubkey={pk} name={rowName} size="md" disableHoverPreview />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-fw-text truncate">
                          <EmoteText text={rowName} emojiMap={buildEmojiMapFromRecord(prof?.emojis)} />
                        </span>
                        <WotBadge pubkey={pk} compact />
                      </div>
                      <p className="text-[11px] text-fw-muted truncate">{subHandle}</p>
                    </div>
                  </Link>

                  {!rowIsMe && (
                    <button
                      type="button"
                      onClick={() => void handleToggleFollow(pk)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 transition cursor-pointer ${
                        rowFollowing
                          ? 'bg-fw-surface-2 hover:bg-amber-500/15 border-fw-outline-variant hover:border-amber-500/45 text-fw-text-secondary hover:text-fw-warning-text'
                          : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 hover:border-emerald-400 text-fw-success-text'
                      }`}
                    >
                      {rowFollowing ? (
                        <>
                          <UserMinus className="w-3 h-3" />
                          <span>Following</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3 h-3" />
                          <span>Follow</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              )
            })
          )}

          {(filteredPubkeys.length > visibleLimit ||
            (activeTab === 'followers' && hasMoreFollowers && !query.trim())) && (
            <div className="py-3 px-3 flex flex-wrap justify-center gap-2">
              {filteredPubkeys.length > visibleLimit && (
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + PAGE_SIZE)}
                  className="px-4 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary cursor-pointer"
                >
                  Show more ({(filteredPubkeys.length - visibleLimit).toLocaleString()} remaining)
                </button>
              )}
              {activeTab === 'followers' && hasMoreFollowers && !query.trim() && onLoadMoreFollowers && (
                <button
                  type="button"
                  disabled={followersLoading}
                  onClick={onLoadMoreFollowers}
                  className="px-4 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-primary/40 text-xs font-medium text-fw-accent-text disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {followersLoading && <Loader2 className="w-3 h-3 animate-spin" />}
                  {followersLoading ? 'Loading…' : 'Load more followers from relays'}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
