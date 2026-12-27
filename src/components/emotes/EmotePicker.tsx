import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ALL_EMOTES,
  FIREWISP_EMOTES,
  searchAllEmotes,
  UNICODE_EMOTES,
  userPacksToEmoteDefs,
  type CustomEmoteDef,
  type EmoteCategory,
  type EmoteDef,
} from '../../lib/emotes/catalog'
import { getBuiltinEmoteByShortcode, PEPE_REACTION_EMOTES } from '../../lib/nostr/customEmotes'

const COMPACT_STANDARD_HIDE = new Set([
  'coin',
  'key',
  'lock',
  'shield',
  'crown',
  'chart_up',
  'satellite',
  'globe',
  'link',
  'pick',
  'hammer_wrench',
  'bullseye',
])
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore, type EmotePackDefault } from '../../lib/store/useSettingsStore'
import { AnchoredPopover } from '../AnchoredPopover'
import { FireWispEmoteGrid } from './FireWispEmoteGrid'

type PickerTab = 'recent' | EmoteCategory

interface TabDef {
  id: PickerTab
  label: string
  icon: string
  iconImg?: string
}

const BASE_TABS: readonly TabDef[] = [
  { id: 'bitcoin', label: 'Bitcoin & Nostr', icon: '⚡' },
  { id: 'smileys', label: 'Smileys', icon: '😄' },
  { id: 'gestures', label: 'Gestures', icon: '🤙' },
  { id: 'animals', label: 'Animals & Nature', icon: '🦊' },
  { id: 'food', label: 'Food & Drink', icon: '🥩' },
  { id: 'objects', label: 'Objects & Tech', icon: '💻' },
  { id: 'symbols', label: 'Symbols', icon: '🧡' },
  { id: 'firewisp', label: 'Fire Wisp Emotes', icon: '🔥', iconImg: '/emotes/small/bolt.webp' },
  { id: 'user_pack', label: 'My Nostr Packs', icon: '✨' },
]

function resolveDefaultTab(
  defaultPack: EmotePackDefault,
  opts: { standard: boolean; firewisp: boolean; hasUserPacks: boolean },
): PickerTab {
  if (defaultPack === 'custom' && opts.hasUserPacks) return 'user_pack'
  if (defaultPack === 'firewisp' && opts.firewisp) return 'firewisp'
  if (opts.standard) return 'bitcoin'
  if (opts.firewisp) return 'firewisp'
  if (opts.hasUserPacks) return 'user_pack'
  return 'bitcoin'
}

export interface EmotePickerProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (emote: EmoteDef) => void
  recentEmotes?: readonly EmoteDef[]
  anchorRef?: React.RefObject<HTMLElement | null>
  position?: 'top' | 'bottom'
  align?: 'left' | 'right'
  className?: string
}

export const EmotePicker: React.FC<EmotePickerProps> = ({
  isOpen,
  onClose,
  onSelect,
  recentEmotes = [],
  anchorRef,
  position = 'top',
  align = 'left',
  className = '',
}) => {
  const defaultEmotePack = useSettingsStore((s) => s.defaultEmotePack)
  const emotePackStandardEnabled = useSettingsStore((s) => s.emotePackStandardEnabled)
  const emotePackFireWispEnabled = useSettingsStore((s) => s.emotePackFireWispEnabled)
  const emotePackUserNip30Enabled = useSettingsStore((s) => s.emotePackUserNip30Enabled)
  const userEmojiPacks = useNostrStore((s) => s.userEmojiPacks)

  const hasUserPacks = emotePackUserNip30Enabled && userEmojiPacks.length > 0
  const preferredTab = resolveDefaultTab(defaultEmotePack, {
    standard: emotePackStandardEnabled,
    firewisp: emotePackFireWispEnabled,
    hasUserPacks,
  })

  const [activeTab, setActiveTab] = useState<PickerTab>(preferredTab)
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState<EmoteDef | null>(null)

  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const prevOpenRef = useRef(false)

  const userPackEmotes = useMemo<readonly CustomEmoteDef[]>(
    () => (hasUserPacks ? userPacksToEmoteDefs(userEmojiPacks) : []),
    [hasUserPacks, userEmojiPacks],
  )

  const activePool = useMemo<readonly EmoteDef[]>(
    () => [
      ...(emotePackStandardEnabled ? UNICODE_EMOTES : []),
      ...(emotePackFireWispEnabled ? FIREWISP_EMOTES : []),
      ...userPackEmotes,
    ],
    [emotePackStandardEnabled, emotePackFireWispEnabled, userPackEmotes],
  )

  const tabs = useMemo<TabDef[]>(() => {
    const out: TabDef[] = []
    if (recentEmotes.length > 0) {
      out.push({ id: 'recent', label: 'Recently Used', icon: '🕒' })
    }
    const populatedCategories = new Set(activePool.map((e) => e.category))
    for (const t of BASE_TABS) {
      if (t.id === 'firewisp' && !emotePackFireWispEnabled) continue
      if (t.id === 'user_pack' && !hasUserPacks) continue
      if (
        t.id !== 'firewisp' &&
        t.id !== 'user_pack' &&
        !emotePackStandardEnabled
      ) {
        continue
      }
      if (populatedCategories.has(t.id as EmoteCategory)) {
        out.push(t)
      }
    }
    return out
  }, [
    recentEmotes.length,
    activePool,
    emotePackFireWispEnabled,
    emotePackStandardEnabled,
    hasUserPacks,
  ])

  const effectiveTab: PickerTab = useMemo(() => {
    if (activeTab === 'recent' && recentEmotes.length === 0) return preferredTab
    if (tabs.some((t) => t.id === activeTab)) return activeTab
    return tabs.find((t) => t.id === preferredTab)?.id ?? tabs[0]?.id ?? 'bitcoin'
  }, [activeTab, recentEmotes.length, tabs, preferredTab])

  useEffect(() => {
    const justOpened = isOpen && !prevOpenRef.current
    prevOpenRef.current = isOpen
    if (!justOpened) return

    setQuery('')
    setHovered(null)
    setActiveTab(preferredTab)

    const isFinePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches

    if (isFinePointer) {
      requestAnimationFrame(() => searchInputRef.current?.focus())
    }
  }, [isOpen, preferredTab])

  const visibleEmotes = useMemo<readonly EmoteDef[]>(() => {
    const trimmed = query.trim()
    if (trimmed.length > 0) {
      return searchAllEmotes(trimmed, activePool, 48)
    }
    if (effectiveTab === 'recent') {
      return recentEmotes
    }
    if (effectiveTab === 'bitcoin') {
      return activePool.filter(
        (e) => e.category === 'bitcoin' && !COMPACT_STANDARD_HIDE.has(e.shortcode),
      )
    }
    return activePool.filter((e) => e.category === effectiveTab)
  }, [effectiveTab, query, recentEmotes, activePool])

  const isSearching = query.trim().length > 0
  const showFireWispGrid = !isSearching && effectiveTab === 'firewisp'
  const showUserPackGroups = !isSearching && effectiveTab === 'user_pack'

  const renderEmoteButton = (emote: EmoteDef) => {
    const isCustom = emote.kind === 'custom'
    const isWord = isCustom && emote.group === 'Words'
    return (
      <button
        key={emote.shortcode}
        type="button"
        title={`:${emote.shortcode}: — ${emote.label}`}
        aria-label={`${emote.label} (:${emote.shortcode}:)`}
        onMouseEnter={() => setHovered(emote)}
        onFocus={() => setHovered(emote)}
        onClick={() => onSelect(emote)}
        className={`flex items-center justify-center rounded-lg transition-transform hover:scale-105 hover:bg-fw-surface-3 focus:bg-fw-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fw-primary cursor-pointer ${
          isCustom ? 'min-h-[44px] px-1' : 'h-9 w-9'
        }`}
      >
        {isCustom ? (
          <img
            src={emote.localSrc}
            alt={emote.label}
            loading="lazy"
            referrerPolicy="no-referrer"
            className={isWord ? 'h-7 w-14 object-contain' : 'h-8 w-8 object-contain'}
          />
        ) : (
          <span className="text-xl leading-none">{emote.unicode}</span>
        )}
      </button>
    )
  }

  return (
    <AnchoredPopover
      isOpen={isOpen}
      anchorRef={anchorRef}
      onClose={onClose}
      preferredPlacement={position}
      align={align}
      role="dialog"
      ariaLabel="Emote picker"
      className={`w-[316px] max-w-[calc(100vw-16px)] rounded-2xl border border-fw-outline-variant bg-fw-surface-1/95 shadow-2xl backdrop-blur-md ${className}`}
    >
      <div className="shrink-0 border-b border-fw-outline-variant p-2">
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search Fire Wisp & emoji (bolt, hodl, fire)…"
          aria-label="Search emojis"
          className="w-full rounded-lg border border-fw-outline-variant bg-fw-surface-0 px-2.5 py-1.5 text-xs text-fw-text placeholder-fw-muted outline-none focus:border-fw-primary"
        />
      </div>

      {!isSearching && (
        <div
          role="tablist"
          aria-label="Emote categories"
          className="shrink-0 flex items-center gap-0.5 border-b border-fw-outline-variant px-2 py-1.5 overflow-x-auto"
        >
          {tabs.map((tab) => {
            const isSelected = effectiveTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                title={tab.label}
                aria-label={tab.label}
                onClick={() => setActiveTab(tab.id)}
                className={`flex h-7 min-w-7 flex-1 items-center justify-center rounded-lg text-sm transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-fw-primary/20 text-fw-accent-text ring-1 ring-fw-primary/40'
                    : 'text-fw-muted hover:bg-fw-surface-3 hover:text-fw-text'
                }`}
              >
                {tab.iconImg ? (
                  <img src={tab.iconImg} alt="" className="w-4 h-4 object-contain" />
                ) : (
                  <span aria-hidden="true">{tab.icon}</span>
                )}
              </button>
            )
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {showFireWispGrid ? (
          <FireWispEmoteGrid
            onSelect={(custom) => {
              const found = ALL_EMOTES.find(
                (e) => e.kind === 'custom' && e.shortcode === custom.shortcode,
              )
              if (found) onSelect(found)
            }}
            onHover={(custom) => {
              if (!custom) {
                setHovered(null)
                return
              }
              const found = ALL_EMOTES.find(
                (e) => e.kind === 'custom' && e.shortcode === custom.shortcode,
              )
              setHovered(found ?? null)
            }}
          />
        ) : showUserPackGroups ? (
          <div className="space-y-3">
            {userEmojiPacks.map((pack) => (
              <div key={pack.id}>
                <div className="mb-1 px-0.5 flex items-center justify-between text-[11px] font-semibold text-fw-muted">
                  <span className="truncate">{pack.title}</span>
                  <span className="tabular-nums shrink-0">{pack.emojis.length}</span>
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {pack.emojis.map((em) => {
                    const def: CustomEmoteDef = {
                      kind: 'custom',
                      id: `${pack.id}:${em.shortcode.toLowerCase()}`,
                      shortcode: em.shortcode,
                      label: em.shortcode,
                      fallback: `:${em.shortcode}:`,
                      group: 'Originals',
                      width: 128,
                      height: 128,
                      localSrc: em.url,
                      smallSrc: em.url,
                      publicUrl: em.url,
                      category: 'user_pack',
                      packId: pack.id,
                      packTitle: pack.title,
                      keywords: [em.shortcode.toLowerCase()],
                    }
                    return renderEmoteButton(def)
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : visibleEmotes.length === 0 ? (
          <div className="py-8 text-center text-xs text-fw-muted">
            No emojis matching &ldquo;{query.trim()}&rdquo;
          </div>
        ) : (
          <div className="space-y-2">
            {!isSearching && effectiveTab === 'bitcoin' && (
              <div
                role="group"
                aria-label="Animated Pepe and Scruple emotes"
                data-testid="picker-pepe-row"
                className="grid grid-cols-8 gap-1 pb-2 border-b border-fw-outline-variant"
              >
                {PEPE_REACTION_EMOTES.map((pepe) => {
                  const def = ALL_EMOTES.find(
                    (e) => e.kind === 'custom' && e.shortcode === pepe.shortcode,
                  )
                  if (!def) return null
                  return (
                    <button
                      key={pepe.id}
                      type="button"
                      title={`:${pepe.shortcode}: — ${pepe.label}`}
                      aria-label={`${pepe.label} (:${pepe.shortcode}:)`}
                      onMouseEnter={() => setHovered(def)}
                      onFocus={() => setHovered(def)}
                      onClick={() => onSelect(def)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg transition-transform hover:scale-105 hover:bg-fw-surface-3 focus:bg-fw-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fw-primary cursor-pointer"
                    >
                      <img
                        src={pepe.smallSrc}
                        alt={pepe.label}
                        loading="lazy"
                        decoding="async"
                        className="h-6 w-6 object-contain"
                      />
                    </button>
                  )
                })}
              </div>
            )}
            <div className="grid grid-cols-7 gap-1">
              {visibleEmotes.map((emote) => renderEmoteButton(emote))}
            </div>
          </div>
        )}
      </div>

      <div className="shrink-0 flex h-8 items-center gap-2 border-t border-fw-outline-variant bg-fw-surface-0 px-3 text-xs text-fw-muted">
        {hovered ? (
          <>
            {hovered.kind === 'custom' ? (
              <img
                src={getBuiltinEmoteByShortcode(hovered.shortcode)?.smallSrc || hovered.smallSrc}
                alt=""
                className="h-5 w-auto max-w-[36px] object-contain shrink-0"
              />
            ) : (
              <span className="text-base leading-none">{hovered.unicode}</span>
            )}
            <span className="truncate font-mono text-fw-text">:{hovered.shortcode}:</span>
            <span className="ml-auto truncate text-[11px] text-fw-muted">{hovered.label}</span>
          </>
        ) : (
          <span className="text-[11px] text-fw-muted">
            Type <span className="font-mono text-fw-text-secondary">:fw_</span> or{' '}
            <span className="font-mono text-fw-text-secondary">:shortcode</span>
          </span>
        )}
      </div>
    </AnchoredPopover>
  )
}
