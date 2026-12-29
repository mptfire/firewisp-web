import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowRight, Heart, Search, SlidersHorizontal, X } from 'lucide-react'
import {
  rankQuickSearchProfiles,
  resolveQuickSearchEntity,
} from '../lib/nostr/quickSearch'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { Avatar } from './Avatar'

interface QuickNavOption {
  key: string
  to: string
}

export function QuickSearchBar() {
  const navigate = useNavigate()
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const lists = useListsStore((s) => s.lists)
  const wotEntries = useWotStore((s) => s.entries)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const favorites = lists[FAVORITES_LIST_DTAG]?.members ?? []
  const mutedSet = useMemo(
    () => new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase())),
    [mutedPubkeys, privateMutedPubkeys],
  )

  const trimmed = query.trim()
  const entityAction = useMemo(() => resolveQuickSearchEntity(trimmed), [trimmed])
  const profileHits = useMemo(
    () =>
      rankQuickSearchProfiles({
        query: trimmed,
        profiles,
        favorites,
        follows,
        wotEntries,
        mutedPubkeys: mutedSet,
        limit: 8,
      }),
    [trimmed, profiles, favorites, follows, wotEntries, mutedSet],
  )

  const navOptions = useMemo<QuickNavOption[]>(() => {
    if (!trimmed) return []
    const items: QuickNavOption[] = []
    if (entityAction) {
      items.push({ key: `entity:${entityAction.to}`, to: entityAction.to })
    }
    for (const hit of profileHits) {
      items.push({ key: `profile:${hit.pubkey}`, to: `/p/${hit.pubkey}` })
    }
    items.push({
      key: 'full-search',
      to: `/search?q=${encodeURIComponent(trimmed)}`,
    })
    return items
  }, [trimmed, entityAction, profileHits])

  useEffect(() => {
    setActiveIndex(-1)
  }, [trimmed])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const go = (to: string) => {
    setOpen(false)
    setQuery('')
    navigate(to)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false)
      inputRef.current?.blur()
      return
    }
    if (!trimmed) {
      if (e.key === 'Enter') {
        e.preventDefault()
        navigate('/search')
      }
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActiveIndex((prev) => (prev + 1 < navOptions.length ? prev + 1 : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      setActiveIndex((prev) => (prev > 0 ? prev - 1 : navOptions.length - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (activeIndex >= 0 && navOptions[activeIndex]) {
        go(navOptions[activeIndex].to)
      } else if (entityAction) {
        go(entityAction.to)
      } else {
        go(`/search?q=${encodeURIComponent(trimmed)}`)
      }
    }
  }

  const advancedTo = trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search'
  let optionCursor = 0

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant focus-within:border-fw-primary transition">
        <Search className="w-4 h-4 text-fw-muted ml-1.5 shrink-0 pointer-events-none" />
        <input
          ref={inputRef}
          id="fw-quick-search"
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value)
            setOpen(true)
          }}
          onKeyDown={handleKeyDown}
          autoComplete="off"
          spellCheck={false}
          placeholder="Quick search frens, #tags, npub…"
          aria-label="Quick search"
          aria-expanded={open && Boolean(trimmed)}
          className="flex-1 min-w-0 bg-transparent text-[13px] text-fw-text placeholder:text-fw-muted focus:outline-none py-1"
        />
        {trimmed && (
          <button
            type="button"
            onClick={() => {
              setQuery('')
              inputRef.current?.focus()
            }}
            aria-label="Clear quick search"
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
        <Link
          to={advancedTo}
          onClick={() => setOpen(false)}
          title="Advanced Search"
          aria-label="Advanced Search"
          className="px-2 py-1 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-[11px] font-semibold text-fw-text-secondary hover:text-fw-accent-text inline-flex items-center gap-1 shrink-0 transition"
        >
          <SlidersHorizontal className="w-3 h-3" />
          <span>Advanced</span>
        </Link>
      </div>

      {open && trimmed && (
        <div
          role="listbox"
          aria-label="Quick search results"
          className="absolute left-0 right-0 mt-1.5 z-40 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl overflow-hidden divide-y divide-fw-outline-variant"
        >
          {entityAction &&
            (() => {
              const idx = optionCursor++
              const highlighted = activeIndex === idx
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={highlighted}
                  onClick={() => go(entityAction.to)}
                  className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                    highlighted ? 'bg-fw-primary-container' : 'hover:bg-fw-surface-2'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-fw-accent-text truncate">
                      {entityAction.label}
                    </div>
                    <div className="text-[11px] font-mono text-fw-muted truncate">
                      {entityAction.sublabel}
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
                </button>
              )
            })()}

          {profileHits.length > 0 && (
            <div className="max-h-72 overflow-y-auto divide-y divide-fw-outline-variant/60">
              {profileHits.map((hit) => {
                const idx = optionCursor++
                const highlighted = activeIndex === idx
                const label =
                  hit.display_name || hit.name || hit.nip05 || `${hit.pubkey.slice(0, 12)}…`
                return (
                  <button
                    key={hit.pubkey}
                    type="button"
                    role="option"
                    aria-selected={highlighted}
                    onClick={() => go(`/p/${hit.pubkey}`)}
                    className={`w-full px-3 py-2 text-left flex items-center gap-2.5 transition cursor-pointer ${
                      highlighted ? 'bg-fw-primary-container' : 'hover:bg-fw-surface-2'
                    }`}
                  >
                    <Avatar
                      src={hit.picture}
                      pubkey={hit.pubkey}
                      name={label}
                      size="sm"
                      disableHoverPreview
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-fw-text truncate leading-tight">
                        {label}
                      </div>
                      {hit.nip05 && (
                        <div className="text-[12px] text-fw-muted truncate leading-tight">
                          {hit.nip05.replace(/^_@/, '')}
                        </div>
                      )}
                    </div>
                    {hit.tier === 'favorite' && (
                      <span
                        title="Favorite"
                        className="px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-[11px] font-semibold text-rose-700 dark:text-rose-400 inline-flex items-center gap-0.5 shrink-0"
                      >
                        <Heart className="w-2.5 h-2.5 fill-current" />
                        Fav
                      </span>
                    )}
                    {hit.tier === 'follow' && (
                      <span className="px-1.5 py-0.5 rounded-md bg-fw-primary/15 border border-fw-primary/35 text-[11px] font-medium text-fw-accent-text shrink-0">
                        Follow
                      </span>
                    )}
                    {hit.tier === 'wot' && (
                      <span
                        title={`${hit.vouches} WoT vouches`}
                        className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-medium text-fw-success-text shrink-0"
                      >
                        WoT
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {(() => {
            const idx = optionCursor++
            const highlighted = activeIndex === idx
            return (
              <button
                type="button"
                role="option"
                aria-selected={highlighted}
                onClick={() => go(`/search?q=${encodeURIComponent(trimmed)}`)}
                className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                  highlighted ? 'bg-fw-primary-container' : 'hover:bg-fw-surface-2'
                }`}
              >
                <span className="text-xs font-medium text-fw-text-secondary truncate">
                  Search notes &amp; relays for &ldquo;{trimmed}&rdquo;
                </span>
                <Search className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
              </button>
            )
          })()}
        </div>
      )}
    </div>
  )
}
