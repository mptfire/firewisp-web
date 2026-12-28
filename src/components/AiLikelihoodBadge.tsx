import { memo, useMemo } from 'react'
import { Bot } from 'lucide-react'
import type { Event } from 'nostr-tools/pure'
import { evaluateAiLikelihood } from '../lib/nostr/aiBotScore'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'

interface AiLikelihoodBadgeProps {
  pubkey: string
  event?: Pick<Event, 'content' | 'tags' | 'created_at'>
  replyLatencySec?: number | null
}

/**
 * Compact square borderless AI/Bot likelihood badge rendered next to author names on posts
 * and notifications. Computed 100% locally (zero external API calls); hidden when score < 35%.
 */
export const AiLikelihoodBadge = memo(function AiLikelihoodBadge({
  pubkey,
  event,
  replyLatencySec,
}: AiLikelihoodBadgeProps) {
  const enabled = useSettingsStore((s) => s.showAiLikelihoodBadge)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const cleanPk = pubkey.trim().toLowerCase()
  const profile = useNostrStore((s) => (enabled && cleanPk ? s.profiles[cleanPk] : undefined))
  const follows = useNostrStore((s) => (enabled ? s.follows : []))
  const wotEntry = useWotStore((s) => (enabled && cleanPk ? s.entries[cleanPk] : undefined))
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)

  const result = useMemo(() => {
    if (!enabled || !cleanPk) return null
    const isMe = Boolean(myPubkey && myPubkey.toLowerCase() === cleanPk)
    if (isMe) return null

    // Gather up to 12 recent cached notes from this author without subscribing to whole events map
    const allEvents = useNostrStore.getState().events
    const recentAuthorEvents: Array<Pick<Event, 'content' | 'tags' | 'created_at'>> = []
    if (event) recentAuthorEvents.push(event)
    for (const ev of Object.values(allEvents)) {
      if (recentAuthorEvents.length >= 12) break
      if (ev.pubkey.toLowerCase() === cleanPk && (ev.kind === 1 || ev.kind === 1111)) {
        if (event && ev.created_at === event.created_at && ev.content === event.content) continue
        recentAuthorEvents.push(ev)
      }
    }

    const isFollowing = follows.includes(cleanPk)
    const wotTrusted = isFollowing || Boolean(wotEntry && wotEntry.vouches >= wotMinVouches)

    return evaluateAiLikelihood({
      pubkey: cleanPk,
      profile,
      event,
      recentAuthorEvents,
      isMe,
      isFollowing,
      wotTrusted,
      replyLatencySec,
    })
  }, [enabled, cleanPk, myPubkey, profile, event, follows, wotEntry, wotMinVouches, replyLatencySec])

  if (!result) return null

  const colorClass =
    result.tier === 'declared_bot'
      ? 'bg-cyan-500/20 text-cyan-300'
      : result.tier === 'high'
        ? 'bg-rose-500/20 text-rose-300'
        : result.tier === 'medium'
          ? 'bg-amber-500/20 text-amber-300'
          : 'text-fw-muted/75'

  const label = result.tier === 'declared_bot' ? 'BOT' : `AI ${result.score}%`
  const tooltip =
    result.tier === 'declared_bot'
      ? `Declared bot/agent (${result.reasons.join('; ')}) — local check, zero external calls`
      : result.reasons.length > 0
        ? `Local AI/bot estimate (${result.score}%): ${result.reasons.join('; ')} — zero external calls`
        : `Local AI/bot estimate (${result.score}%): looks human (no bot/AI signals detected) — zero external calls`

  return (
    <span
      data-testid="ai-likelihood-badge"
      title={tooltip}
      aria-label={tooltip}
      className={`inline-flex items-center gap-0.5 px-1 py-0.5 text-[9px] font-bold font-mono tabular-nums leading-none align-middle shrink-0 ${colorClass}`}
    >
      <Bot className="w-2.5 h-2.5 shrink-0" />
      <span>{label}</span>
    </span>
  )
})
