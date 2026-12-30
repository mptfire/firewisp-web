import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Flame,
  Loader2,
  Mail,
  MessageSquare,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
  X,
} from 'lucide-react'
import { probeRelayHealth, type RelayProbeResult } from '../../lib/nostr/relayHealthProbe'
import {
  loadFiremailBridgeDomain,
  saveFiremailBridgeDomain,
} from '../../lib/nostr/firemail'
import { sanitizeRelayUrl } from '../../lib/sanitize'
import { wipeAccountMessagingDatabases } from '../../messaging/store/dmIndexedDb'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import {
  getRelayHealthRating,
  getUnhealthyRelays,
  RelayHealthBadge,
  useRelayHealthVersion,
} from '../settings/RelayHealthBadge'

export interface ChatSettingsModalProps {
  open: boolean
  onClose: () => void
  chatLayout: 'stream' | 'bubbles'
  onChangeChatLayout: (next: 'stream' | 'bubbles') => void
  experimentalProtocols: boolean
  onToggleExperimentalProtocols: (enabled: boolean) => void
  onWipedLocalCache?: () => void
}

const DEFAULT_RECOMMENDED_DM_RELAYS = [
  'wss://auth.nostr1.com',
  'wss://relay.firewisp.de',
]

export function ChatSettingsModal({
  open,
  onClose,
  chatLayout,
  onChangeChatLayout,
  experimentalProtocols,
  onToggleExperimentalProtocols,
  onWipedLocalCache,
}: ChatSettingsModalProps) {
  const pubkey = useAuthStore((s) => s.pubkey)
  const userDmRelays = useNostrStore((s) => s.userDmRelays)
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
  const publishDmRelayList = useNostrStore((s) => s.publishDmRelayList)
  useRelayHealthVersion()

  const [draftRelays, setDraftRelays] = useState<string[]>([])
  const [newRelayInput, setNewRelayInput] = useState('')
  const [publishing, setPublishing] = useState(false)
  const [probing, setProbing] = useState(false)
  const [probeResults, setProbeResults] = useState<Record<string, RelayProbeResult>>({})
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [bridgeDomain, setBridgeDomain] = useState('')
  const [bridgeSaved, setBridgeSaved] = useState(false)
  const [wiping, setWiping] = useState(false)

  useEffect(() => {
    if (!open) return
    setDraftRelays(userDmRelays.length > 0 ? [...userDmRelays] : [])
    setBridgeDomain(pubkey ? loadFiremailBridgeDomain(pubkey) : '')
    setStatusMsg(null)
    setBridgeSaved(false)
  }, [open, userDmRelays, pubkey])

  if (!open) return null

  const effectiveRelayStatuses: Record<string, string | undefined> = { ...relayStatuses }
  for (const [url, rec] of Object.entries(probeResults)) {
    effectiveRelayStatuses[url] = rec.ok ? 'connected' : 'error'
  }
  const unhealthyDmRelays = getUnhealthyRelays(draftRelays, effectiveRelayStatuses)

  const handleAddRelay = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = sanitizeRelayUrl(newRelayInput)
    if (!clean) {
      setStatusMsg({ ok: false, text: 'Enter a valid wss:// relay URL.' })
      return
    }
    if (!draftRelays.includes(clean)) {
      setDraftRelays((prev) => [...prev, clean])
    }
    setNewRelayInput('')
    setStatusMsg(null)
  }

  const handleCheckHealth = async () => {
    if (draftRelays.length === 0) return
    setProbing(true)
    setStatusMsg(null)
    try {
      const next: Record<string, RelayProbeResult> = {}
      await Promise.all(
        draftRelays.map(async (url) => {
          const rec = await probeRelayHealth(url)
          next[url] = rec
        }),
      )
      setProbeResults(next)
    } finally {
      setProbing(false)
    }
  }

  const handlePublishDmRelays = async () => {
    setPublishing(true)
    setStatusMsg(null)
    try {
      const res = await publishDmRelayList(draftRelays)
      setStatusMsg({
        ok: true,
        text: `Published kind:10050 DM inbox relays (${draftRelays.length} relays → ${res.okCount}/${res.totalRelays} writes).`,
      })
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to publish kind:10050 relays.',
      })
    } finally {
      setPublishing(false)
    }
  }

  const handleSaveBridge = () => {
    if (!pubkey) return
    saveFiremailBridgeDomain(pubkey, bridgeDomain)
    setBridgeSaved(true)
    setTimeout(() => setBridgeSaved(false), 1800)
  }

  const handleWipeCache = async () => {
    if (!pubkey) return
    setWiping(true)
    try {
      await wipeAccountMessagingDatabases(pubkey)
      onWipedLocalCache?.()
      setStatusMsg({ ok: true, text: 'Local encrypted messaging IndexedDB caches wiped.' })
    } finally {
      setWiping(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="chat-settings-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-[2px] border border-fw-outline-variant bg-fw-surface-1 shadow-2xl shadow-black/40 p-5 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 id="chat-settings-title" className="text-sm font-bold text-fw-text">
              Chat &amp; Messaging Settings
            </h2>
            <p className="text-[11px] text-fw-muted">
              Manage DM inbox relays, message layout, Firemail bridge, and local storage without leaving chat.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat settings"
            className="p-1.5 rounded-[2px] bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-muted hover:text-fw-text cursor-pointer transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1. Message Stream Layout */}
        <section className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 text-fw-accent-text" />
            Conversation Layout
          </div>
          <div className="flex items-center gap-5 border-b border-fw-outline-variant">
            <button
              type="button"
              onClick={() => onChangeChatLayout('stream')}
              className={`pb-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer transition ${
                chatLayout === 'stream'
                  ? 'border-fw-primary text-fw-accent-text'
                  : 'border-transparent text-fw-muted hover:text-fw-text'
              }`}
            >
              Flat Stream (default)
            </button>
            <button
              type="button"
              onClick={() => onChangeChatLayout('bubbles')}
              className={`pb-2 text-xs font-semibold border-b-2 -mb-px cursor-pointer transition ${
                chatLayout === 'bubbles'
                  ? 'border-fw-primary text-fw-accent-text'
                  : 'border-transparent text-fw-muted hover:text-fw-text'
              }`}
            >
              Bubbles
            </button>
          </div>
        </section>

        {/* 2. Manage DM Relays (kind:10050) */}
        <section className="space-y-2.5 pt-3 border-t border-fw-outline-variant/60">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
              DM &amp; Firemail Inbox Relays (kind:10050)
            </div>
            <button
              type="button"
              disabled={probing || draftRelays.length === 0}
              onClick={() => void handleCheckHealth()}
              className="px-2.5 py-1 rounded-[2px] bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {probing ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              Check health
            </button>
          </div>

          {unhealthyDmRelays.length > 0 && (
            <div className="rounded-[2px] border-l-2 border-l-red-600 dark:border-l-red-400 bg-red-500/10 px-3 py-2 text-[11px] text-fw-error-text flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                {unhealthyDmRelays.length}{' '}
                {unhealthyDmRelays.length === 1 ? 'DM relay has' : 'DM relays have'} been unreachable for 5+ days (
                <span className="font-mono">
                  {unhealthyDmRelays.map((u) => u.replace(/^wss?:\/\//, '')).join(', ')}
                </span>
                ). Remove non-working relays and publish your updated kind:10050 list so DMs and Firemail are not lost.
              </span>
            </div>
          )}

          {draftRelays.length < 2 && (
            <div className="rounded-[2px] border-l-2 border-l-amber-600 dark:border-l-amber-400 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>
                Recommend 2–3 NIP-42 AUTH DM relays so NIP-17 DMs and Firemail remain reachable if one relay goes down.
              </span>
            </div>
          )}

          <div className="space-y-1.5">
            {draftRelays.map((url) => (
              <div
                key={url}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-[2px] border border-fw-outline-variant bg-fw-surface-0"
              >
                <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-mono text-fw-text truncate">{url}</span>
                  <RelayHealthBadge
                    rating={getRelayHealthRating(
                      url,
                      effectiveRelayStatuses[url] ??
                        effectiveRelayStatuses[url.replace(/\/+$/, '')],
                    )}
                    compact
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setDraftRelays((prev) => prev.filter((r) => r !== url))}
                  aria-label={`Remove ${url}`}
                  className="p-1 rounded-[2px] text-fw-muted hover:text-fw-error-text hover:bg-red-500/10 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {draftRelays.length === 0 && (
              <p className="text-xs text-fw-muted">
                No kind:10050 relays configured yet.{' '}
                <button
                  type="button"
                  onClick={() => setDraftRelays([...DEFAULT_RECOMMENDED_DM_RELAYS])}
                  className="text-fw-accent-text hover:underline cursor-pointer"
                >
                  Load recommended defaults
                </button>
              </p>
            )}
          </div>

          <form onSubmit={handleAddRelay} className="flex gap-1.5">
            <input
              type="text"
              value={newRelayInput}
              onChange={(e) => setNewRelayInput(e.target.value)}
              placeholder="wss://relay.example.com"
              className="flex-1 px-3 py-1.5 rounded-[2px] border border-fw-outline-variant bg-fw-surface-0 text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary"
            />
            <button
              type="submit"
              className="px-3 py-1.5 rounded-[2px] bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </form>

          <button
            type="button"
            disabled={publishing}
            onClick={() => void handlePublishDmRelays()}
            className="w-full py-2 rounded-[2px] bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            Publish kind:10050 DM Relays
          </button>
        </section>

        {/* 3. Firemail Optional SMTP Bridge */}
        <section className="space-y-2 pt-3 border-t border-fw-outline-variant/60">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
            <Mail className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
            Firemail Bridge (Optional · Off by Default)
          </div>
          <p className="text-[11px] text-fw-muted leading-relaxed">
            Nostr-to-Nostr Firemail (<code className="text-fw-text">kind:1301</code>) works directly with zero bridge.
            Optionally specify your own Nostr Mail bridge domain (resolved via <code className="text-fw-text">_smtp@domain</code>) to email legacy SMTP addresses.
          </p>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={bridgeDomain}
              onChange={(e) => setBridgeDomain(e.target.value)}
              placeholder="Leave blank for pure Nostr-to-Nostr"
              className="flex-1 px-3 py-1.5 rounded-[2px] border border-fw-outline-variant bg-fw-surface-0 text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary"
            />
            <button
              type="button"
              onClick={handleSaveBridge}
              className="px-3 py-1.5 rounded-[2px] bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-text cursor-pointer"
            >
              {bridgeSaved ? 'Saved ✓' : 'Save'}
            </button>
          </div>
        </section>

        {/* 4. MLS Protocols (Marmot & Cordn) */}
        <section className="space-y-2 pt-3 border-t border-fw-outline-variant/60">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
              Show Marmot &amp; Cordn in Chat
            </div>
            <div className="flex items-center gap-3 border-b border-fw-outline-variant">
              <button
                type="button"
                aria-pressed={experimentalProtocols}
                onClick={() => onToggleExperimentalProtocols(true)}
                className={`pb-1 text-[11px] font-semibold border-b-2 -mb-px cursor-pointer transition ${
                  experimentalProtocols
                    ? 'border-violet-600 dark:border-violet-400 text-violet-800 dark:text-violet-300'
                    : 'border-transparent text-fw-muted hover:text-fw-text'
                }`}
              >
                On
              </button>
              <button
                type="button"
                aria-pressed={!experimentalProtocols}
                onClick={() => onToggleExperimentalProtocols(false)}
                className={`pb-1 text-[11px] font-semibold border-b-2 -mb-px cursor-pointer transition ${
                  !experimentalProtocols
                    ? 'border-fw-primary text-fw-accent-text'
                    : 'border-transparent text-fw-muted hover:text-fw-text'
                }`}
              >
                Off
              </button>
            </div>
          </div>
        </section>

        {/* 5. Isolated Local Messaging Cache */}
        <section className="space-y-2 pt-3 border-t border-fw-outline-variant/60">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-fw-text">Local Encrypted Chat Cache</div>
              <div className="text-[11px] text-fw-muted">
                Stored in isolated per-pubkey IndexedDB (<code className="text-fw-text">fw-msg-*</code>).
              </div>
            </div>
            <button
              type="button"
              disabled={wiping || !pubkey}
              onClick={() => void handleWipeCache()}
              className="px-3 py-1.5 rounded-[2px] bg-red-500/15 hover:bg-red-500/25 text-fw-error-text text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {wiping ? 'Wiping…' : 'Wipe local cache'}
            </button>
          </div>
        </section>

        {statusMsg && (
          <div
            className={`rounded-[2px] px-3 py-2 text-xs ${
              statusMsg.ok ? 'bg-emerald-500/15 text-fw-success-text' : 'bg-red-500/15 text-fw-error-text'
            }`}
          >
            {statusMsg.text}
          </div>
        )}
      </div>
    </div>
  )
}
