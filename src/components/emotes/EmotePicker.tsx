import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  ALL_EMOTES,
  searchEmotes,
  type EmoteCategory,
  type EmoteDef,
} from '../../lib/emotes/catalog'

type PickerTab = 'recent' | EmoteCategory

interface TabDef {
  id: PickerTab
  label: string
  icon: string
}

const BASE_TABS: readonly TabDef[] = [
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
  const [activeTab, setActiveTab] = useState<PickerTab>('smileys')
  const [query, setQuery] = useState('')
  const [hovered, setHovered] = useState<EmoteDef | null>(null)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const prevOpenRef = useRef(false)

  const effectiveTab: PickerTab =
    activeTab === 'recent' && recentEmotes.length === 0 ? 'smileys' : activeTab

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

  useEffect(() => {
    if (!isOpen) return

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (containerRef.current?.contains(target)) return
      if (anchorRef?.current?.contains(target)) return
      onClose()
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [anchorRef, isOpen, onClose])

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

  if (!isOpen) return null

  const verticalClass = position === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'
  const horizontalClass = align === 'right' ? 'right-0' : 'left-0'

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Emote picker"
      className={`absolute z-50 w-72 sm:w-80 max-w-[92vw] overflow-hidden rounded-2xl border border-fw-outline-variant bg-fw-surface-1/95 shadow-2xl backdrop-blur-md ${verticalClass} ${horizontalClass} ${className}`}
    >
      <div className="border-b border-fw-outline-variant p-2">
        <input
          ref={searchInputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search emojis (fire, zap, smile, gm)…"
          aria-label="Search emojis"
          className="w-full rounded-lg border border-fw-outline-variant bg-fw-surface-0 px-2.5 py-1.5 text-xs text-fw-text placeholder-fw-muted outline-none focus:border-fw-primary"
        />
      </div>

      {query.trim().length === 0 && (
        <div
          role="tablist"
          aria-label="Emote categories"
          className="flex items-center gap-1 border-b border-fw-outline-variant px-2 py-1.5"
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
                onClick={() => setActiveTab(tab.id)}
                className={`flex h-7 flex-1 items-center justify-center rounded-lg text-sm transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-fw-primary/20 text-fw-accent-text ring-1 ring-fw-primary/40'
                    : 'text-fw-muted hover:bg-fw-surface-3 hover:text-fw-text'
                }`}
              >
                <span aria-hidden="true">{tab.icon}</span>
              </button>
            )
          })}
        </div>
      )}

      <div className="max-h-52 overflow-y-auto p-2">
        {visibleEmotes.length === 0 ? (
          <div className="py-8 text-center text-xs text-fw-muted">
            No emojis matching &ldquo;{query.trim()}&rdquo;
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1">
            {visibleEmotes.map((emote) => (
              <button
                key={emote.shortcode}
                type="button"
                title={`:${emote.shortcode}: — ${emote.label}`}
                aria-label={`${emote.label} (:${emote.shortcode}:)`}
                onMouseEnter={() => setHovered(emote)}
                onFocus={() => setHovered(emote)}
                onClick={() => onSelect(emote)}
                className="flex h-9 w-9 items-center justify-center rounded-lg transition-transform hover:scale-110 hover:bg-fw-surface-3 focus:bg-fw-surface-2 focus:outline-none cursor-pointer"
              >
                <span className="text-xl leading-none">{emote.unicode}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex h-8 items-center gap-2 border-t border-fw-outline-variant bg-fw-surface-0 px-3 text-xs text-fw-muted">
        {hovered ? (
          <>
            <span className="text-base leading-none">{hovered.unicode}</span>
            <span className="truncate font-mono text-fw-text">:{hovered.shortcode}:</span>
            <span className="ml-auto truncate text-[11px] text-fw-muted">{hovered.label}</span>
          </>
        ) : (
          <span className="text-[11px] text-fw-muted">
            Type <span className="font-mono text-fw-text-secondary">:shortcode</span> for autocomplete
          </span>
        )}
      </div>
    </div>
  )
}
