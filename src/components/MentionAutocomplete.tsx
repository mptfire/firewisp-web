import React, { useEffect, useRef } from 'react'
import type { MentionCandidate } from '../lib/nostr/mentions'
import { Avatar } from './Avatar'

export interface MentionAutocompleteProps {
  isOpen: boolean
  query: string
  results: readonly MentionCandidate[]
  activeIndex: number
  onSelect: (candidate: MentionCandidate) => void
  onHoverIndex: (index: number) => void
  position?: 'top' | 'bottom'
  className?: string
}

export const MentionAutocomplete: React.FC<MentionAutocompleteProps> = ({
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
      aria-label={`People matching @${query}`}
      className={`absolute left-0 z-50 w-80 max-w-[92vw] overflow-hidden rounded-xl border border-[#2a2d3d] bg-[#14151e]/95 shadow-2xl backdrop-blur-md ${placementClass} ${className}`}
    >
      <div className="flex items-center justify-between border-b border-[#232530] px-2.5 py-1.5 text-[11px] text-[#9a9890]">
        <span className="truncate font-mono">@{query || 'mention'}</span>
        <span className="shrink-0 text-[#6f6d66]">↑↓ · Tab/Enter</span>
      </div>

      <div ref={listRef} className="max-h-60 overflow-y-auto p-1">
        {results.map((candidate, idx) => {
          const isActive = idx === activeIndex
          const subLabel =
            candidate.nip05?.replace(/^_@/, '') ||
            (candidate.name && candidate.name !== candidate.displayName ? `@${candidate.name}` : '')
          return (
            <button
              key={candidate.pubkey}
              type="button"
              role="option"
              aria-selected={isActive}
              onMouseEnter={() => onHoverIndex(idx)}
              onMouseDown={(e) => {
                e.preventDefault()
                onSelect(candidate)
              }}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#e8590c]/20 text-white'
                  : 'text-[#d4d2cb] hover:bg-white/5'
              }`}
            >
              <Avatar
                src={candidate.picture}
                pubkey={candidate.pubkey}
                name={candidate.displayName}
                size="sm"
                disableHoverPreview
              />
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-[#f4f1ea] leading-tight">
                  {candidate.displayName}
                </div>
                {subLabel && (
                  <div className="truncate text-[10px] text-[#8c8a82] leading-tight">
                    {subLabel}
                  </div>
                )}
              </div>
              {candidate.badge && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shrink-0 border ${
                    candidate.badge === 'Host'
                      ? 'bg-[#e8590c]/20 border-[#e8590c]/40 text-[#ff922b]'
                      : candidate.badge === 'Chatter'
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-[#1e202c] border-[#2e3245] text-[#9a9890]'
                  }`}
                >
                  {candidate.badge}
                </span>
              )}
            </button>
          )
        })}
      </div>
    </div>
  )
}
