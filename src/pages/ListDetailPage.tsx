import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { ArrowLeft, Check, Eye, EyeOff, Loader2, Lock, Pencil, Pin, Plus, Rss, Search, Trash2, UserMinus, UserPlus } from 'lucide-react'
import { makeListFeedKey } from '../lib/nostr/followSets'
import { searchProfiles, type ProfileSearchHit } from '../lib/nostr/profileSearch'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { isListShownInFeedDropdown, useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from '../components/Avatar'

export function ListDetailPage() {
  const { dTag: rawDTag = '' } = useParams<{ dTag: string }>()
  const dTag = useMemo(() => {
    try {
      return decodeURIComponent(rawDTag)
    } catch {
      return rawDTag
    }
  }, [rawDTag])

  const navigate = useNavigate()
  const pubkey = useAuthStore((s) => s.pubkey)
  const list = useListsStore((s) => s.lists[dTag])
  const renameList = useListsStore((s) => s.renameList)
  const deleteList = useListsStore((s) => s.deleteList)
  const addMember = useListsStore((s) => s.addMember)
  const removeMember = useListsStore((s) => s.removeMember)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const followMany = useNostrStore((s) => s.followMany)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const setActiveFeedTab = useNostrStore((s) => s.setActiveFeedTab)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const relays = useSettingsStore((s) => s.relays)
  const pinnedListTabs = useSettingsStore((s) => s.pinnedListTabs)
  const togglePinnedListTab = useSettingsStore((s) => s.togglePinnedListTab)
  const feedDropdownListOverrides = useSettingsStore((s) => s.feedDropdownListOverrides)
  const toggleFeedDropdownListVisible = useSettingsStore(
    (s) => s.toggleFeedDropdownListVisible,
  )

  const readRelays = useMemo(
    () =>
      [...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays])].slice(
        0,
        10,
      ),
    [relays, userReadRelays],
  )

  const [editingTitle, setEditingTitle] = useState(false)
  const [titleInput, setTitleInput] = useState('')
  const [savingTitle, setSavingTitle] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchHits, setSearchHits] = useState<ProfileSearchHit[]>([])
  const [confirmDel, setConfirmDel] = useState(false)
  const [followPackBusy, setFollowPackBusy] = useState(false)

  const unfollowedMembers = useMemo(() => {
    if (!list) return []
    const followSet = new Set(follows.map((f) => f.toLowerCase()))
    const own = pubkey?.toLowerCase()
    return list.members.filter((pk) => {
      const clean = pk.toLowerCase()
      return clean !== own && !followSet.has(clean)
    })
  }, [list, follows, pubkey])

  useEffect(() => {
    if (list) setTitleInput(list.name)
  }, [list?.name])

  useEffect(() => {
    if (list && list.members.length > 0) {
      void fetchProfiles(list.members.slice(0, 100))
    }
  }, [list?.members.join(','), fetchProfiles])

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!list || !titleInput.trim() || savingTitle) return
    setSavingTitle(true)
    try {
      const ok = await renameList(list.dTag, titleInput)
      if (ok) setEditingTitle(false)
    } finally {
      setSavingTitle(false)
    }
  }

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = searchQuery.trim()
    if (!q || searching) return
    setSearching(true)
    try {
      const hits = await searchProfiles(q, readRelays)
      setSearchHits(hits)
    } finally {
      setSearching(false)
    }
  }

  const handleDelete = async () => {
    if (!list) return
    const ok = await deleteList(list.dTag)
    if (ok) navigate('/lists', { replace: true })
  }

  if (!pubkey) {
    return (
      <div className="p-8 text-center text-sm text-fw-muted">
        Sign in to view and manage your lists.
      </div>
    )
  }

  if (!list) {
    return (
      <div className="p-6 space-y-4">
        <Link
          to="/lists"
          className="inline-flex items-center gap-1.5 text-xs text-fw-muted hover:text-fw-text"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Lists
        </Link>
        <div className="p-8 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant text-center text-sm text-fw-muted">
          List not found or still syncing from relays.
        </div>
      </div>
    )
  }

  return (
    <div className="divide-y divide-fw-outline-variant">
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/90 backdrop-blur-md px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/lists"
            className="p-1.5 rounded-lg hover:bg-fw-surface-3 text-fw-text-secondary"
            aria-label="Back to Lists"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          {editingTitle ? (
            <form onSubmit={handleRename} className="flex items-center gap-1.5 min-w-0">
              <input
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                maxLength={60}
                autoFocus
                className="px-2.5 py-1 rounded-lg bg-fw-surface-1 border border-purple-400 text-sm font-semibold focus:outline-none"
              />
              <button
                type="submit"
                disabled={savingTitle}
                className="px-2 py-1 rounded-lg bg-purple-600 text-white text-xs font-semibold cursor-pointer"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditingTitle(false)
                  setTitleInput(list.name)
                }}
                className="px-2 py-1 rounded-lg bg-fw-surface-2 text-xs text-fw-text-secondary cursor-pointer"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-bold text-base truncate">{list.name}</h1>
              {list.isPrivate && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-fw-success-text flex items-center gap-1 shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  Private
                </span>
              )}
              {!list.isLocked && (
                <button
                  type="button"
                  onClick={() => setEditingTitle(true)}
                  title="Rename list"
                  className="p-1 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {confirmDel ? (
            <>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold cursor-pointer"
              >
                Confirm Delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDel(false)}
                className="px-2 py-1 rounded-lg bg-fw-surface-2 text-xs text-fw-text-secondary cursor-pointer"
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  setActiveFeedTab(makeListFeedKey(list.dTag))
                  navigate('/')
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
                title="Open this list as a Feed"
                className="px-2.5 py-1 rounded-lg bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-xs font-semibold text-fw-verified-text flex items-center gap-1 cursor-pointer"
              >
                <Rss className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Use as feed</span>
              </button>
              {(() => {
                const feedKey = makeListFeedKey(list.dTag)
                const shownInDropdown = isListShownInFeedDropdown(
                  feedKey,
                  list.dTag,
                  list.name,
                  feedDropdownListOverrides,
                )
                return (
                  <button
                    type="button"
                    onClick={() => toggleFeedDropdownListVisible(feedKey, list.dTag, list.name)}
                    aria-pressed={shownInDropdown}
                    title={
                      shownInDropdown
                        ? 'Included in feed dropdown — click to hide'
                        : 'Hidden from feed dropdown — click to include'
                    }
                    className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 transition cursor-pointer ${
                      shownInDropdown
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-fw-success-text'
                        : 'bg-fw-surface-1 border-fw-outline-variant text-fw-muted hover:text-fw-text'
                    }`}
                  >
                    {shownInDropdown ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                    <span className="hidden sm:inline">Dropdown</span>
                  </button>
                )
              })()}
              <button
                type="button"
                onClick={() => togglePinnedListTab(list.dTag)}
                title={
                  pinnedListTabs.includes(list.dTag)
                    ? 'Unpin from Feed tabs'
                    : 'Pin to Feed tabs'
                }
                className={`px-2 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1 transition cursor-pointer ${
                  pinnedListTabs.includes(list.dTag)
                    ? 'bg-purple-500/20 border-purple-400/50 text-fw-verified-text'
                    : 'bg-fw-surface-1 border-fw-outline-variant text-fw-muted hover:text-fw-text'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {pinnedListTabs.includes(list.dTag) ? 'Pinned' : 'Pin'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDel(true)}
                className="p-1.5 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-red-500/10 cursor-pointer"
                title="Delete list"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Add person box */}
      <div className="p-4 space-y-3">
        <form onSubmit={handleSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-fw-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Add person by name, user@domain, or npub1…"
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs focus:outline-none focus:border-purple-400"
            />
          </div>
          <button
            type="submit"
            disabled={!searchQuery.trim() || searching}
            className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
            Find
          </button>
        </form>

        {searchHits.length > 0 && (
          <div className="rounded-xl bg-fw-surface-1 border border-fw-outline-variant divide-y divide-fw-outline-variant max-h-60 overflow-y-auto">
            {searchHits.map((hit) => {
              const label = hit.display_name || hit.name || `${hit.pubkey.slice(0, 12)}…`
              const already = list.members.includes(hit.pubkey)
              return (
                <div key={hit.pubkey} className="px-3 py-2 flex items-center justify-between gap-2">
                  <Link to={`/p/${hit.pubkey}`} className="flex items-center gap-2 min-w-0">
                    <Avatar src={hit.picture} pubkey={hit.pubkey} name={label} size="sm" />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-fw-text truncate">{label}</div>
                      {hit.nip05 && (
                        <div className="text-[11px] text-fw-zap-text truncate">
                          {hit.nip05.replace(/^_@/, '')}
                        </div>
                      )}
                    </div>
                  </Link>
                  <button
                    type="button"
                    disabled={already}
                    onClick={() => void addMember(list.dTag, hit.pubkey, label)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 shrink-0 cursor-pointer ${
                      already
                        ? 'bg-emerald-500/15 text-fw-success-text border border-emerald-500/35 cursor-default'
                        : 'bg-purple-500/20 hover:bg-purple-500/30 border border-purple-500/40 text-fw-verified-text'
                    }`}
                  >
                    {already ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                    {already ? 'In list' : 'Add'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Member list */}
      <div>
        <div className="px-4 py-2 text-xs font-semibold uppercase tracking-wider text-fw-muted border-b border-fw-outline-variant flex items-center justify-between gap-2">
          <span>Members ({list.members.length})</span>
          {unfollowedMembers.length > 0 && (
            <button
              type="button"
              disabled={followPackBusy}
              onClick={async () => {
                if (followPackBusy) return
                setFollowPackBusy(true)
                try {
                  await followMany(unfollowedMembers)
                } finally {
                  setFollowPackBusy(false)
                }
              }}
              className="normal-case tracking-normal px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-[11px] font-semibold text-fw-following-text inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {followPackBusy ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <UserPlus className="w-3 h-3" />
              )}
              Follow pack (+{unfollowedMembers.length})
            </button>
          )}
        </div>
        {list.members.length === 0 ? (
          <div className="p-10 text-center text-xs text-fw-muted">
            No people in this list yet. Use the search box above or click the purple <strong className="text-fw-verified-text">+</strong> on any note or notification.
          </div>
        ) : (
          list.members.map((pk) => {
            const prof = profiles[pk]
            let npub = pk
            try {
              npub = nip19.npubEncode(pk)
            } catch {
              // keep hex
            }
            const label = prof?.display_name || prof?.name || `${npub.slice(0, 14)}…`
            return (
              <div
                key={pk}
                className="px-4 py-2.5 border-b border-fw-outline-variant flex items-center justify-between gap-2 hover:bg-fw-surface-2/60"
              >
                <Link to={`/p/${pk}`} className="flex items-center gap-2.5 min-w-0">
                  <Avatar src={prof?.picture} pubkey={pk} name={label} size="sm" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-fw-text truncate">{label}</div>
                    <div className="text-[11px] text-fw-muted truncate">
                      {prof?.nip05 ? prof.nip05.replace(/^_@/, '') : `${npub.slice(0, 22)}…`}
                    </div>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={() => void removeMember(list.dTag, pk, label)}
                  className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-red-500/20 border border-fw-outline-variant hover:border-red-500/45 text-[11px] text-fw-text-secondary hover:text-fw-error-text flex items-center gap-1 shrink-0 transition cursor-pointer"
                >
                  <UserMinus className="w-3 h-3" />
                  Remove
                </button>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
