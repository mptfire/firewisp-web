import { useEffect, useRef, useState } from 'react'
import { Check, Copy, CornerUpLeft, Plus, SmilePlus, Trash2 } from 'lucide-react'
import {
  formatReplyPreviewText,
  QUICK_CHAT_REACTIONS,
  type AggregatedReaction,
} from '../../lib/nostr/chatUi'
import { sanitizePublicHttpsUrl } from '../../lib/sanitize'

export function ReplyQuoteBanner({
  replyToId,
  authorLabel,
  content,
  isMine,
  onJumpToMessage,
}: {
  replyToId: string
  authorLabel: string
  content: string
  isMine: boolean
  onJumpToMessage: (messageId: string) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onJumpToMessage(replyToId)}
      title="Jump to original message"
      className={`w-full text-left px-2.5 py-1.5 rounded-xl border-l-2 text-xs transition cursor-pointer ${
        isMine
          ? 'bg-black/20 hover:bg-black/30 border-fw-primary'
          : 'bg-fw-surface-0/80 hover:bg-fw-surface-2 border-fw-accent-text/70'
      }`}
    >
      <div className="text-[10px] font-semibold text-fw-accent-text truncate">
        Replying to {authorLabel}
      </div>
      <div className="text-[11px] text-fw-muted truncate">
        {formatReplyPreviewText(content, 90)}
      </div>
    </button>
  )
}

export function MessageActionBar({
  content,
  alignRight,
  onReply,
  onQuickReact,
  onOpenFullReactPicker,
  onDelete,
}: {
  content: string
  alignRight: boolean
  onReply: () => void
  onQuickReact: (emoji: string) => void
  onOpenFullReactPicker: (anchorEl: HTMLButtonElement) => void
  onDelete?: () => void
}) {
  const [reactBarOpen, setReactBarOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const reactBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!reactBarOpen) return
    const handleOutside = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setReactBarOpen(false)
      }
    }
    window.addEventListener('pointerdown', handleOutside)
    return () => window.removeEventListener('pointerdown', handleOutside)
  }, [reactBarOpen])

  const handleCopy = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(content).then(() => {
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      })
    }
  }

  return (
    <div
      ref={wrapRef}
      className={`relative flex items-center gap-0.5 transition-opacity ${
        reactBarOpen
          ? 'opacity-100'
          : 'opacity-80 sm:opacity-0 sm:group-hover/msg:opacity-100 sm:group-focus-within/msg:opacity-100'
      }`}
    >
      <div className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant shadow-sm">
        <button
          type="button"
          onClick={onReply}
          title="Reply to message"
          aria-label="Reply to message"
          className="p-1 rounded text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-2 transition cursor-pointer"
        >
          <CornerUpLeft className="w-3.5 h-3.5" />
        </button>
        <button
          ref={reactBtnRef}
          type="button"
          onClick={() => setReactBarOpen((o) => !o)}
          title="React to message"
          aria-label="React to message"
          aria-expanded={reactBarOpen}
          className="p-1 rounded text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-2 transition cursor-pointer"
        >
          <SmilePlus className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleCopy}
          title="Copy text"
          aria-label="Copy message text"
          className="p-1 rounded text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-2 transition cursor-pointer"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5 text-fw-success-text" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
        </button>
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            title="Delete message"
            aria-label="Delete message"
            className="p-1 rounded text-fw-muted hover:text-fw-error-text hover:bg-red-500/15 transition cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {reactBarOpen && (
        <div
          className={`absolute bottom-full mb-1.5 z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-fw-surface-1 border border-fw-outline shadow-lg ${
            alignRight ? 'right-0' : 'left-0'
          }`}
        >
          {QUICK_CHAT_REACTIONS.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                setReactBarOpen(false)
                onQuickReact(emoji)
              }}
              className="w-7 h-7 rounded-lg hover:bg-fw-surface-2 flex items-center justify-center text-sm transition cursor-pointer"
              title={`React with ${emoji}`}
            >
              {emoji}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setReactBarOpen(false)
              if (reactBtnRef.current) {
                onOpenFullReactPicker(reactBtnRef.current)
              }
            }}
            title="More emotes"
            aria-label="More reaction emotes"
            className="w-7 h-7 rounded-lg hover:bg-fw-surface-2 flex items-center justify-center text-fw-muted hover:text-fw-text transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}

export function MessageReactionPills({
  reactions,
  alignRight,
  onReact,
}: {
  reactions: readonly AggregatedReaction[]
  alignRight: boolean
  onReact: (emoji: string, emojiUrl?: string) => void
}) {
  if (reactions.length === 0) return null
  return (
    <div
      className={`flex flex-wrap items-center gap-1 mt-1 ${
        alignRight ? 'justify-end' : 'justify-start'
      }`}
    >
      {reactions.map((r) => {
        const safeUrl = r.emojiUrl ? sanitizePublicHttpsUrl(r.emojiUrl) : null
        return (
          <button
            key={r.emoji}
            type="button"
            onClick={() => onReact(r.emoji, r.emojiUrl)}
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[3px] text-[11px] border transition cursor-pointer ${
              r.reactedByMe
                ? 'bg-fw-primary/20 border-fw-primary text-fw-accent-text font-semibold'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary'
            }`}
            title={r.emoji}
          >
            {safeUrl ? (
              <img
                src={safeUrl}
                alt={r.emoji}
                className="w-3.5 h-3.5 object-contain"
                loading="lazy"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span>{r.emoji}</span>
            )}
            <span className="tabular-nums text-[10px]">{r.count}</span>
          </button>
        )
      })}
    </div>
  )
}
