import { useMemo, useState } from 'react'
import { Loader2, Radio, Search, Send, X } from 'lucide-react'
import { FIREWISP_RELAY } from '../lib/constants'
import {
  buildLiveATag,
  buildLiveRaidEventTemplate,
  decodeLiveNaddr,
  encodeLiveNaddr,
  LIVE_DISCOVERY_RELAYS,
} from '../lib/nostr/nip53'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { nostrPool } from '../lib/nostr/pool'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { Avatar } from './Avatar'

interface RaidStreamModalProps {
  sourceATag: string
  sourceRelay?: string
  sourceTitle: string
  onClose: () => void
  onRaided?: (targetNaddr: string) => void
}

export function RaidStreamModal({
  sourceATag,
  sourceRelay,
  sourceTitle,
  onClose,
  onRaided,
}: RaidStreamModalProps) {
  const signer = useAuthStore((s) => s.signer)
  const streamsMap = useLiveStore((s) => s.liveStreams)
  const profiles = useNostrStore((s) => s.profiles)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)

  const [query, setQuery] = useState('')
  const [selectedATag, setSelectedATag] = useState<string>('')
  const [manualNaddr, setManualNaddr] = useState('')
  const [message, setMessage] = useState(`Raiding from ${sourceTitle}!`)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase()
    return Object.entries(streamsMap)
      .filter(([aTag, entry]) => aTag !== sourceATag && entry.activity.status === 'live')
      .map(([aTag, entry]) => {
        const hostPk = entry.activity.streamerPubkey || entry.activity.hostPubkey
        const prof = profiles[hostPk]
        const hostName = prof?.display_name || prof?.name || `${hostPk.slice(0, 10)}…`
        return {
          aTag,
          title: entry.activity.title || `${hostName}'s stream`,
          hostPk,
          hostName,
          picture: prof?.picture,
          viewers: entry.activity.currentParticipants ?? 0,
          relayHint: entry.activity.relayHints[0],
        }
      })
      .filter(
        (c) =>
          !q ||
          c.title.toLowerCase().includes(q) ||
          c.hostName.toLowerCase().includes(q) ||
          c.aTag.toLowerCase().includes(q),
      )
      .sort((a, b) => b.viewers - a.viewers)
      .slice(0, 20)
  }, [streamsMap, sourceATag, profiles, query])

  const handleRaid = async () => {
    if (!signer?.canSign || sending) return
    if (containsNsecSecret(message)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }

    let targetATag = selectedATag
    let targetHostPubkey = ''
    let targetRelay: string | undefined

    if (manualNaddr.trim()) {
      const dec = decodeLiveNaddr(manualNaddr)
      if (!dec) {
        setError('Invalid stream naddr1… address')
        return
      }
      targetATag = buildLiveATag(dec.hostPubkey, dec.dTag)
      targetHostPubkey = dec.hostPubkey
      targetRelay = dec.relays[0]
    } else {
      const picked = candidates.find((c) => c.aTag === selectedATag)
      if (!picked) {
        setError('Select a live stream or paste a target naddr1…')
        return
      }
      targetATag = picked.aTag
      targetHostPubkey = picked.hostPk
      targetRelay = picked.relayHint
    }

    setError(null)
    setSending(true)
    try {
      const tpl = buildLiveRaidEventTemplate({
        sourceATag,
        sourceRelay,
        targetATag,
        targetRelay,
        targetHostPubkey,
        message,
      })
      const signed = await signer.signEvent(tpl)
      const publishRelays = [
        ...new Set(
          [
            FIREWISP_RELAY,
            ...(sourceRelay ? [sourceRelay] : []),
            ...(targetRelay ? [targetRelay] : []),
            ...LIVE_DISCOVERY_RELAYS,
            ...userWriteRelays,
          ].filter((r) => r.startsWith('wss://')),
        ),
      ].slice(0, 10)
      const results = await nostrPool.publish(publishRelays, signed)
      const okCount = results.filter((r) => r.ok).length
      if (okCount === 0) {
        throw new Error('No relays accepted the raid event')
      }
      useNostrStore.getState().setToast(`Raid published to ${okCount} relays!`)
      if (manualNaddr.trim()) {
        onRaided?.(manualNaddr.trim().replace(/^nostr:/i, ''))
      } else {
        const parts = targetATag.split(':')
        if (parts.length >= 3) {
          onRaided?.(
            encodeLiveNaddr(
              parts[1],
              parts.slice(2).join(':'),
              targetRelay ? [targetRelay] : [],
            ),
          )
        }
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish raid')
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Raid another live stream"
    >
      <div className="w-full max-w-md bg-fw-surface-0 border border-fw-outline-variant shadow-2xl flex flex-col max-h-[85vh]">
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Radio className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="text-sm font-bold text-fw-text truncate">Raid a Live Stream (NIP-53)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close raid modal"
            className="p-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <p className="text-xs text-fw-muted">
            Send your viewers a verified 5-second raid countdown to another live stream.
          </p>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter currently live streams…"
              className="w-full pl-8 pr-3 py-1.5 bg-fw-surface-1 text-xs text-fw-text focus:outline-none"
            />
          </div>

          <div className="max-h-48 overflow-y-auto divide-y divide-fw-outline-variant bg-fw-surface-1">
            {candidates.length === 0 ? (
              <div className="p-4 text-center text-xs text-fw-muted">
                No other live streams found right now. Paste a target <span className="font-mono">naddr1…</span> below.
              </div>
            ) : (
              candidates.map((c) => {
                const picked = selectedATag === c.aTag && !manualNaddr.trim()
                return (
                  <button
                    key={c.aTag}
                    type="button"
                    onClick={() => {
                      setSelectedATag(c.aTag)
                      setManualNaddr('')
                      if (error) setError(null)
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2.5 text-left transition cursor-pointer ${
                      picked ? 'bg-fw-primary/20 text-fw-text' : 'hover:bg-fw-surface-2'
                    }`}
                  >
                    <Avatar src={c.picture} pubkey={c.hostPk} name={c.hostName} size="sm" disableHoverPreview />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-fw-text truncate">{c.title}</div>
                      <div className="text-[11px] text-fw-muted truncate">
                        {c.hostName}
                        {c.viewers > 0 ? ` · ${c.viewers} watching` : ''}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>

          <input
            type="text"
            value={manualNaddr}
            onChange={(e) => {
              setManualNaddr(e.target.value)
              if (error) setError(null)
            }}
            placeholder="Or paste target stream naddr1…"
            className="w-full px-2.5 py-1.5 bg-fw-surface-1 text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none"
          />

          <input
            type="text"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={140}
            placeholder="Raid message (optional)…"
            className="w-full px-2.5 py-1.5 bg-fw-surface-1 text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
          />

          {error && <div className="text-xs text-fw-error-text">{error}</div>}
        </div>

        <div className="px-4 py-3 border-t border-fw-outline-variant flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-xs text-fw-muted hover:text-fw-text cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={sending || (!selectedATag && !manualNaddr.trim())}
            onClick={() => void handleRaid()}
            className="px-3.5 py-1.5 bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-40 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>Start Raid</span>
          </button>
        </div>
      </div>
    </div>
  )
}
