import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Loader2, Lock, Plus, RefreshCw, Send, X } from 'lucide-react'
import { FIREWISP_RELAY } from '../../lib/constants'
import type { RelayStatus } from '../../lib/nostr/pool'
import { sanitizePublicRelayUrl } from '../../lib/sanitize'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import {
  getRelayHealthRating,
  getUnhealthyRelays,
  RelayHealthBadge,
  relayHealthDotClass,
  relayHealthRowBg,
  relayUrlChipClass,
  useRelayHealthVersion,
} from './RelayHealthBadge'

const MAX_DM_RELAYS = 4

interface DmRelaysCardProps {
  relayStatuses: Record<string, RelayStatus>
}

export function DmRelaysCard({ relayStatuses }: DmRelaysCardProps) {
  const userDmRelays = useNostrStore((s) => s.userDmRelays)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const fetchUserDmRelays = useNostrStore((s) => s.fetchUserDmRelays)
  const publishDmRelayList = useNostrStore((s) => s.publishDmRelayList)
  const signer = useAuthStore((s) => s.signer)
  const pubkey = useAuthStore((s) => s.pubkey)
  const settingsRelays = useSettingsStore((s) => s.relays)
  useRelayHealthVersion()

  const [draftRelays, setDraftRelays] = useState<string[]>(() => userDmRelays)
  const [dirty, setDirty] = useState(false)
  const [inputUrl, setInputUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fetchedForPubkeyRef = useRef<string | null>(null)
  const unhealthyDmRelays = getUnhealthyRelays(draftRelays, relayStatuses)

  useEffect(() => {
    setDirty(false)
    setStatusMsg(null)
  }, [pubkey])

  useEffect(() => {
    if (!dirty) {
      setDraftRelays(userDmRelays)
    }
  }, [userDmRelays, dirty])

  useEffect(() => {
    if (!pubkey) {
      fetchedForPubkeyRef.current = null
      return
    }
    if (userDmRelays.length > 0 || fetchedForPubkeyRef.current === pubkey) return
    fetchedForPubkeyRef.current = pubkey
    setLoading(true)
    void fetchUserDmRelays()
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [pubkey, userDmRelays.length, fetchUserDmRelays])

  const quickAddCandidates = useMemo(() => {
    if (draftRelays.length >= MAX_DM_RELAYS) return []
    const existing = new Set(draftRelays)
    const rawPool = [
      FIREWISP_RELAY,
      ...settingsRelays.filter((r) => r.read).map((r) => r.url),
      ...userReadRelays,
    ]
    const out: string[] = []
    for (const raw of rawPool) {
      const clean = sanitizePublicRelayUrl(raw)
      if (!clean || existing.has(clean)) continue
      existing.add(clean)
      out.push(clean)
      if (out.length >= MAX_DM_RELAYS) break
    }
    return out
  }, [draftRelays, settingsRelays, userReadRelays])

  const handleRefresh = async () => {
    setLoading(true)
    setStatusMsg(null)
    try {
      const fetched = await fetchUserDmRelays()
      setDirty(false)
      setDraftRelays(fetched)
      setStatusMsg(
        fetched.length > 0
          ? { ok: true, text: `Loaded ${fetched.length} DM ${fetched.length === 1 ? 'relay' : 'relays'} from kind: 10050.` }
          : { ok: false, text: 'No published kind: 10050 DM relay list found on connected relays.' },
      )
    } catch {
      setStatusMsg({ ok: false, text: 'Could not query DM relays right now.' })
    } finally {
      setLoading(false)
    }
  }

  const handleAddRelay = (rawUrl: string) => {
    setStatusMsg(null)
    if (draftRelays.length >= MAX_DM_RELAYS) {
      setStatusMsg({ ok: false, text: `Maximum ${MAX_DM_RELAYS} DM inbox relays allowed.` })
      return
    }
    const clean = sanitizePublicRelayUrl(rawUrl)
    if (!clean) {
      setStatusMsg({ ok: false, text: 'Enter a valid public wss:// relay URL.' })
      return
    }
    if (draftRelays.includes(clean)) {
      setStatusMsg({ ok: false, text: 'Relay is already in your DM inbox list.' })
      return
    }
    setDraftRelays((prev) => [...prev, clean])
    setDirty(true)
    setInputUrl('')
  }

  const handleRemoveRelay = (url: string) => {
    setStatusMsg(null)
    setDraftRelays((prev) => prev.filter((r) => r !== url))
    setDirty(true)
  }

  const handlePublish = async () => {
    if (!signer?.canSign || publishing || draftRelays.length === 0) return
    setPublishing(true)
    setStatusMsg(null)
    try {
      const res = await publishDmRelayList(draftRelays)
      setDirty(false)
      setStatusMsg({
        ok: true,
        text: `Published ${draftRelays.length} DM ${draftRelays.length === 1 ? 'relay' : 'relays'} (${res.okCount}/${res.totalRelays} relays accepted).`,
      })
    } catch (err) {
      setStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to publish DM relay list.',
      })
    } finally {
      setPublishing(false)
    }
  }

  return (
    <div className="pt-3 border-t border-fw-outline-variant space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <Lock className="w-3.5 h-3.5 text-fw-accent-text" />
          <span className="text-xs font-semibold text-fw-text">DM Inbox Relays (kind: 10050)</span>
          <span className="px-1.5 py-0.5 rounded bg-fw-surface-2 text-[10px] font-medium text-fw-muted tabular-nums">
            {draftRelays.length}/{MAX_DM_RELAYS}
          </span>
          {dirty && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-semibold text-fw-warning-text">
              Unpublished
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={loading || !pubkey}
          className="px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text flex items-center gap-1 cursor-pointer disabled:opacity-50"
          title="Re-query your kind: 10050 DM relay list from relays"
        >
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
          Refresh
        </button>
      </div>

      <p className="text-[11px] text-fw-muted leading-relaxed">
        Other Nostr clients deliver private NIP-17 messages here. Fire Wisp automatically runs NIP-42 AUTH on relays in your own kind: 10050 list.
      </p>

      {unhealthyDmRelays.length > 0 && (
        <div className="px-3 py-2 rounded-xl bg-amber-500/10 text-xs text-fw-warning-text flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>
            {unhealthyDmRelays.length}{' '}
            {unhealthyDmRelays.length === 1 ? 'DM relay has' : 'DM relays have'} been unreachable for 5+ days (
            <span className="font-mono">
              {unhealthyDmRelays.map((u) => u.replace(/^wss?:\/\//, '')).join(', ')}
            </span>
            ). Consider removing non-working relays and publishing your updated kind: 10050 list.
          </span>
        </div>
      )}

      {draftRelays.length === 0 ? (
        <div className="px-3 py-2 rounded-xl bg-fw-surface-1 text-[11px] text-fw-muted">
          No DM inbox relays configured yet. Add up to {MAX_DM_RELAYS} public wss:// relays below and publish.
        </div>
      ) : (
        <div className="space-y-1.5">
          {draftRelays.map((url) => {
            const st = relayStatuses[url]
            const rating = getRelayHealthRating(url, st)
            return (
              <div
                key={url}
                className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs ${relayHealthRowBg(rating.tier)}`}
                title={rating.tooltip}
              >
                <div className="flex items-center min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg font-mono truncate max-w-full ${relayUrlChipClass(rating.tier)}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${relayHealthDotClass(rating.tier)}`}
                    />
                    <span className="truncate">{url}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <RelayHealthBadge rating={rating} />
                  <button
                    type="button"
                    onClick={() => handleRemoveRelay(url)}
                    aria-label={`Remove DM relay ${url}`}
                    title="Remove DM relay"
                    className="p-1 rounded text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-2 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          handleAddRelay(inputUrl)
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={inputUrl}
          onChange={(e) => setInputUrl(e.target.value)}
          placeholder="wss://relay.example.com"
          aria-label="Add DM inbox relay URL"
          spellCheck={false}
          autoComplete="off"
          className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant focus:border-fw-primary text-xs font-mono text-fw-text focus:outline-none"
        />
        <button
          type="submit"
          disabled={draftRelays.length >= MAX_DM_RELAYS || !inputUrl.trim()}
          className="px-3 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-semibold text-fw-text flex items-center gap-1 cursor-pointer disabled:opacity-50 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add
        </button>
      </form>

      {quickAddCandidates.length > 0 && (
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] text-fw-muted">Quick add:</span>
          {quickAddCandidates.map((url) => (
            <button
              key={url}
              type="button"
              onClick={() => handleAddRelay(url)}
              className="px-2 py-0.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[10px] font-mono text-fw-accent-text cursor-pointer"
            >
              + {url.replace(/^wss:\/\//, '')}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5">
        <button
          type="button"
          onClick={() => void handlePublish()}
          disabled={!signer?.canSign || publishing || draftRelays.length === 0}
          className="px-3 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          {publishing ? 'Publishing…' : 'Publish DM Relays (kind: 10050)'}
        </button>
        {!signer?.canSign && (
          <span className="text-[11px] text-fw-muted">Sign in to publish DM inbox relays.</span>
        )}
      </div>

      {statusMsg && (
        <p className={`text-[11px] ${statusMsg.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
          {statusMsg.text}
        </p>
      )}
    </div>
  )
}
