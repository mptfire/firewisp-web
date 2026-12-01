import React, { useEffect, useRef } from 'react'
import type { EmoteDef } from '../../lib/emotes/catalog'

export interface EmoteAutocompleteProps {
  isOpen: boolean
  query: string
  results: readonly EmoteDef[]
  activeIndex: number
  onSelect: (emote: EmoteDef) => void
  onHoverIndex: (index: number) => void
  position?: 'top' | 'bottom'
  className?: string
}

export const EmoteAutocomplete: React.FC<EmoteAutocompleteProps> = ({
  isOpen,
  query,
  results,
  activeIndex,
  onSelect,
  onHoverIndex,
  position = 'top',
  className = '',
}) => {
  const listRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!isOpen || !listRef.current) return
    const activeEl = listRef.current.querySelector<HTMLElement>('[aria-selected="true"]')
    activeEl?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, isOpen])

  if (!isOpen || results.length === 0) return null

  const placementClass = position === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'

  return (
    <div
      role="listbox"
      aria-label={`Emotes matching ${query}`}
      className={`absolute left-0 z-50 w-72 max-w-[90vw] overflow-hidden rounded-xl border border-[#2a2d3d] bg-[#14151e]/95 shadow-2xl backdrop-blur-md ${placementClass} ${className}`}
    >
      <div className="flex items-center justify-between border-b border-[#232530] px-2.5 py-1.5 text-[11px] text-[#9a9890]">
        <span className="truncate font-mono">:{query}</span>
        <span className="shrink-0 text-[#6f6d66]">↑↓ · Tab/Enter</span>
      </div>

      <div ref={listRef} className="max-h-56 overflow-y-auto p-1">
        {results.map((emote, idx) => {
          const isActive = idx === activeIndex
          return (
            <button
              key={emote.shortcode}
              type="button"
              role="option"
              aria-selected={isActive}
              onMouseEnter={() => onHoverIndex(idx)}
              onMouseDown={(e) => {
                e.preventDefault()
                onSelect(emote)
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#e8590c]/20 text-white'
                  : 'text-[#d4d2cb] hover:bg-white/5'
              }`}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center text-lg leading-none">
                {emote.unicode}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#ece9e1]">
                :{emote.shortcode}:
              </span>
              <span className="max-w-[96px] shrink-0 truncate text-[11px] text-[#7c7a72]">
                {emote.label}
              </span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
