import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ALL_EMOTES,
  searchEmotes,
  type EmoteCategory,
  type EmoteDef,
} from '../../lib/emotes/catalog'
import { getBuiltinEmoteByShortcode } from '../../lib/nostr/customEmotes'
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
  { id: 'firewisp', label: 'Fire Wisp Emotes', icon: '🔥', iconImg: '/emotes/small/bolt.webp' },
  { id: 'bitcoin', label: 'Bitcoin & Nostr', icon: '⚡' },
  { id: 'smileys', label: 'Smileys', icon: '😄' },
  { id: 'gestures', label: 'Gestures', icon: '🤙' },
  { id: 'animals', label: 'Animals & Nature', icon: '🦊' },
  { id: 'food', label: 'Food & Drink', icon: '🥩' },
  { id: 'objects', label: 'Objects & Tech', icon: '💻' },
  { id: 'symbols', label: 'Symbols', icon: '🧡' },
]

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
  const [activeTab, setActiveTab] = useState<PickerTab>('firewisp')
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState<EmoteDef | null>(null)

  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const prevOpenRef = useRef(false)

  const effectiveTab: PickerTab =
    activeTab === 'recent' && recentEmotes.length === 0 ? 'firewisp' : activeTab

  const tabs = useMemo<TabDef[]>(() => {
    const out: TabDef[] = []
    if (recentEmotes.length > 0) {
      out.push({ id: 'recent', label: 'Recently Used', icon: '🕒' })
    }
    const populatedCategories = new Set(ALL_EMOTES.map((e) => e.category))
    for (const t of BASE_TABS) {
      if (populatedCategories.has(t.id as EmoteCategory)) {
        out.push(t)
      }
    }
    return out
  }, [recentEmotes.length])

  useEffect(() => {
    const justOpened = isOpen && !prevOpenRef.current
    prevOpenRef.current = isOpen
    if (!justOpened) return

    setQuery('')
    setHovered(null)

    const isFinePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches

    if (isFinePointer) {
      requestAnimationFrame(() => searchInputRef.current?.focus())
    }
  }, [isOpen])

  const visibleEmotes = useMemo<readonly EmoteDef[]>(() => {
    const trimmed = query.trim()
    if (trimmed.length > 0) {
      return searchEmotes(trimmed, 48)
    }
    if (effectiveTab === 'recent') {
      return recentEmotes
    }
    return ALL_EMOTES.filter((e) => e.category === effectiveTab)
  }, [effectiveTab, query, recentEmotes])

  const isSearching = query.trim().length > 0
  const showFireWispGrid = !isSearching && effectiveTab === 'firewisp'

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
        ) : visibleEmotes.length === 0 ? (
          <div className="py-8 text-center text-xs text-fw-muted">
            No emojis matching &ldquo;{query.trim()}&rdquo;
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {visibleEmotes.map((emote) => renderEmoteButton(emote))}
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
