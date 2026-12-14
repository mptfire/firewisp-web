import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { Check, Copy, FileCode2, X } from 'lucide-react'
import { verifyEventPow } from '../lib/crypto/nip13'

interface EventInspectorModalProps {
  event: Event
  onClose: () => void
}

const KIND_LABELS: Record<number, string> = {
  0: 'Profile Metadata',
  1: 'Short Text Note',
  3: 'Follow List',
  5: 'Event Deletion',
  6: 'Repost',
  7: 'Reaction',
  1018: 'Poll Vote (NIP-88)',
  1068: 'Poll (NIP-88)',
  1111: 'Comment',
  6969: 'Zap Poll (NIP-69)',
  9735: 'Zap Receipt',
  10000: 'Mute List',
  10002: 'Relay List (NIP-65)',
  10063: 'Blossom Servers (BUD-03)',
  30023: 'Long-Form Article',
  30078: 'App Data (NIP-78)',
  30311: 'Live Event',
  30617: 'Git Repository',
  30618: 'Git State',
}

type JsonToken =
  | { type: 'key'; text: string }
  | { type: 'string'; text: string }
  | { type: 'number'; text: string }
  | { type: 'bool'; text: string }
  | { type: 'punct'; text: string }

function tokenizeJsonLine(line: string): JsonToken[] {
  const tokens: JsonToken[] = []
  const re = /("(?:\\u[0-9a-fA-F]{4}|\\[^u]|[^\\"])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(line)) !== null) {
    if (m.index > last) {
      tokens.push({ type: 'punct', text: line.slice(last, m.index) })
    }
    if (m[1]) {
      tokens.push({ type: m[2] ? 'key' : 'string', text: m[1] })
      if (m[2]) tokens.push({ type: 'punct', text: m[2] })
    } else if (m[3]) {
      tokens.push({ type: 'bool', text: m[3] })
    } else {
      tokens.push({ type: 'number', text: m[0] })
    }
    last = re.lastIndex
  }
  if (last < line.length) {
    tokens.push({ type: 'punct', text: line.slice(last) })
  }
  return tokens
}

export function EventInspectorModal({ event, onClose }: EventInspectorModalProps) {
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [onClose])

  const meta = useMemo(() => {
    let npub = event.pubkey
    let noteId = event.id
    let nevent = event.id
    let naddr: string | null = null
    try {
      npub = nip19.npubEncode(event.pubkey)
      noteId = nip19.noteEncode(event.id)
      nevent = nip19.neventEncode({ id: event.id, author: event.pubkey, kind: event.kind })
      if (event.kind >= 30000 && event.kind < 40000) {
        const dTag = event.tags.find((t) => t[0] === 'd')?.[1]
        if (dTag !== undefined) {
          naddr = nip19.naddrEncode({
            kind: event.kind,
            pubkey: event.pubkey,
            identifier: dTag,
          })
        }
      }
    } catch {
      // keep raw fallbacks
    }
    const powBits = verifyEventPow(event.id, event.tags)
    const date = new Date(event.created_at * 1000)
    const formattedJson = JSON.stringify(event, null, 2)
    return {
      npub,
      noteId,
      nevent,
      naddr,
      powBits,
      utc: date.toISOString(),
      local: date.toLocaleString(),
      formattedJson,
      lines: formattedJson.split('\n'),
    }
  }, [event])

  const copyJson = async () => {
    try {
      await navigator.clipboard.writeText(meta.formattedJson)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  const modal = (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Raw Nostr Event Inspector"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <FileCode2 className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="font-semibold text-sm text-fw-text truncate">
              Event Inspector · Kind {event.kind}
              {KIND_LABELS[event.kind] ? ` (${KIND_LABELS[event.kind]})` : ''}
            </h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void copyJson()}
              className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-text flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-fw-success-text" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy JSON'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-4 py-2.5 bg-fw-surface-0 border-b border-fw-outline-variant grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-fw-text-secondary">
          <div className="truncate">
            <span className="text-fw-muted">Published:</span> {meta.local} ({meta.utc})
          </div>
          <div className="truncate">
            <span className="text-fw-muted">PoW:</span> {meta.powBits} bits
          </div>
          <div className="truncate font-mono">
            <span className="text-fw-muted font-sans">Author:</span> {meta.npub}
          </div>
          <div className="truncate font-mono">
            <span className="text-fw-muted font-sans">nevent:</span> {meta.nevent}
          </div>
          {meta.naddr && (
            <div className="sm:col-span-2 truncate font-mono">
              <span className="text-fw-muted font-sans">naddr:</span> {meta.naddr}
            </div>
          )}
        </div>

        <pre className="flex-1 overflow-auto p-4 text-xs font-mono leading-relaxed bg-fw-surface-0 text-fw-text select-text">
          <code>
            {meta.lines.map((line, i) => (
              <div key={i}>
                {tokenizeJsonLine(line).map((tok, j) => (
                  <span
                    key={j}
                    className={
                      tok.type === 'key'
                        ? 'text-fw-accent-text'
                        : tok.type === 'string'
                          ? 'text-fw-success-text'
                          : tok.type === 'number'
                            ? 'text-fw-zap-text'
                            : tok.type === 'bool'
                              ? 'text-fw-verified-text'
                              : 'text-fw-text-secondary'
                    }
                  >
                    {tok.text}
                  </span>
                ))}
              </div>
            ))}
          </code>
        </pre>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
