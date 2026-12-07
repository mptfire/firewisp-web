import React, { useEffect, useState } from 'react'
import {
  CUSTOM_REACTION_EMOTES,
  type CustomReactionEmote,
  type FireWispEmoteGroup,
} from '../../lib/nostr/customEmotes'

interface EmoteStickerImgProps {
  src: string
  fallback: string
  className: string
}

const EmoteStickerImg: React.FC<EmoteStickerImgProps> = ({ src, fallback, className }) => {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  if (failed) {
    return <span className="text-xs font-semibold leading-none">{fallback}</span>
  }

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  )
}

export interface FireWispEmoteGridProps {
  emotes?: readonly CustomReactionEmote[]
  counts?: Readonly<Record<string, number>>
  selectedKeys?: Readonly<Record<string, boolean>>
  onSelect: (emote: CustomReactionEmote) => void
  onHover?: (emote: CustomReactionEmote | null) => void
  showGroupLabels?: boolean
}

const GROUP_ORDER: readonly FireWispEmoteGroup[] = ['Reactions', 'Words', 'Originals']

export const FireWispEmoteGrid: React.FC<FireWispEmoteGridProps> = ({
  emotes = CUSTOM_REACTION_EMOTES,
  counts,
  selectedKeys,
  onSelect,
  onHover,
  showGroupLabels = false,
}) => {
  return (
    <div className="space-y-1.5">
      {GROUP_ORDER.map((group) => {
        const groupItems = emotes.filter((em) => em.group === group)
        if (groupItems.length === 0) return null
        const isWords = group === 'Words'

        return (
          <div
            key={group}
            className={
              isWords
                ? 'border-y border-fw-outline-variant py-1.5'
                : undefined
            }
          >
            {showGroupLabels && (
              <div className="mb-1 px-0.5 text-[10px] font-semibold uppercase tracking-wider text-fw-muted">
                {group}
              </div>
            )}
            <div
              role="group"
              aria-label={group}
              className={
                isWords
                  ? 'grid grid-cols-3 gap-1'
                  : 'grid grid-cols-5 gap-1'
              }
            >
              {groupItems.map((em) => {
                const mine = Boolean(selectedKeys?.[em.key])
                const cnt = counts?.[em.key] || 0
                return (
                  <button
                    key={em.id}
                    type="button"
                    onClick={() => onSelect(em)}
                    onMouseEnter={() => onHover?.(em)}
                    onFocus={() => onHover?.(em)}
                    title={`:${em.shortcode}: — ${em.label}`}
                    aria-label={em.label}
                    aria-pressed={selectedKeys ? mine : undefined}
                    className={`relative min-h-[44px] flex items-center justify-center rounded-xl border transition cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-fw-primary ${
                      isWords ? 'px-1 py-1' : 'p-1'
                    } ${
                      mine
                        ? 'bg-fw-primary-container border-fw-primary/70 text-fw-text'
                        : 'border-transparent hover:bg-fw-surface-3 hover:border-fw-primary/40 text-fw-text'
                    }`}
                  >
                    <EmoteStickerImg
                      src={em.localSrc}
                      fallback={em.fallback}
                      className={
                        isWords
                          ? 'h-8 w-[76px] max-w-full object-contain'
                          : 'h-9 w-9 max-w-full object-contain'
                      }
                    />
                    {cnt > 0 && (
                      <span className="absolute bottom-0.5 right-1 rounded bg-fw-surface-0/90 px-1 text-[9px] font-mono tabular-nums text-fw-muted">
                        {cnt}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </div>
  )
}
