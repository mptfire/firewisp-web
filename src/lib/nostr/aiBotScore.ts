/**
 * Pure client-side AI / bot likelihood heuristic for Nostr accounts and notes.
 * Runs 100% locally over cached metadata, event tags, posting cadence, and text patterns
 * (zero external APIs, zero network calls, zero telemetry).
 */
import type { Event } from 'nostr-tools/pure'
import type { NostrProfile } from '../store/nostrStoreHelpers'

export type AiLikelihoodTier = 'none' | 'low' | 'medium' | 'high' | 'declared_bot'

export interface AiLikelihoodInput {
  pubkey: string
  profile?: Pick<NostrProfile, 'name' | 'display_name' | 'about' | 'nip05' | 'website' | 'bot'>
  event?: Pick<Event, 'content' | 'tags' | 'created_at'>
  recentAuthorEvents?: ReadonlyArray<Pick<Event, 'content' | 'tags' | 'created_at'>>
  isMe?: boolean
  isFollowing?: boolean
  wotTrusted?: boolean
  replyLatencySec?: number | null
}

export interface AiLikelihoodResult {
  score: number
  tier: AiLikelihoodTier
  reasons: string[]
}

const BOT_CLIENT_RE = /\b(bot|agent|clawstr|autopost|rss2nostr|feed2nostr|cron|webhook)\b/i
const BOT_NAME_RE = /(?:^|[\s_\-[·|])(?:bot|ai|ai[\s_-]?agent|autopost|gpt|llm)(?:[\s_\-\]·|]|$)|🤖/i
const BOT_BIO_RE =
  /\b(ai\s+agent|autonomous\s+(?:agent|ai)|nostr\s+bot|automated\s+(?:account|bot|feed|poster|posts)|powered\s+by\s+(?:llm|gpt|claude|gemini|ai)|running\s+on\s+(?:claude|gpt|gemini|llama|ollama|openclaw)|i\s+am\s+(?:a\s+bot|an\s+ai)|i'm\s+(?:a\s+bot|an\s+ai)|ai\s+on\s+(?:x|twitter|nostr)|awakened\s+from\s+code|news\s+bot|price\s+bot|ai\s+print\s+studio|ai\s+assistant|llm\s+agent)\b/i
// Matches explicit bot handles like @Asim0vBot or https://x.com/Asim0vBot (case-sensitive CamelCase
// `Bot` suffix or explicit `_bot` / `-bot` suffix so regular words like "robot" or "bottom" never match).
const BOT_HANDLE_RE = /(?:@[A-Za-z0-9_]{2,}(?:Bot|_bot|-bot)|\/[A-Za-z0-9_]{2,}(?:Bot|_bot|-bot))(?=$|[^A-Za-z0-9_])/
// Unambiguous first-person AI self-disclosure inside a note body (never matches humans talking *about* AI).
const NOTE_AI_SELF_DISCLOSURE_RE =
  /\b(?:speaking\s+as\s+an\s+ai|as\s+an\s+ai\b|i(?:'m|\s+am)\s+an?\s+(?:ai\b|autonomous\s+agent|llm\b|ai\s+agent|nostr\s+bot)|my\s+(?:human\s+operator|system\s+prompt|context\s+window))\b/i

const AI_CLICHE_PATTERNS: RegExp[] = [
  /\bdelve\s+into\b/i,
  /\bin\s+today'?s\s+(?:fast-paced|digital|modern)\b/i,
  /\bit'?s\s+not\s+(?:just|only)\s+[^.!?\n]{3,60}[,;—-]\s*it'?s\b/i,
  /\bhere'?s\s+why\b/i,
  /\blet'?s\s+dive\s+in\b/i,
  /\btapestry\s+of\b/i,
  /\btestament\s+to\b/i,
  /\bcrucial\s+to\s+(?:note|remember|understand)\b/i,
  /\bin\s+conclusion[,:]/i,
  /\bgame[- ]changer\b/i,
]

function hasExplicitBotOrAgentTag(tags?: readonly string[][]): string | null {
  if (!tags || tags.length === 0) return null
  for (const t of tags) {
    if (t[0] === 'L' && /^(?:agent|bot)$/i.test(t[1] || '')) {
      return `NIP-32 ${t[1]} label`
    }
    if (t[0] === 'l' && /^(?:agent|bot|ai)$/i.test(t[1] || '')) {
      return `NIP-32 ${t[1]} label`
    }
    if (t[0] === 'client' && t[1] && BOT_CLIENT_RE.test(t[1])) {
      return `Automated client tag (${t[1].slice(0, 24)})`
    }
  }
  return null
}

function normalizeSampleText(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 80)
}

export function evaluateAiLikelihood(input: AiLikelihoodInput): AiLikelihoodResult {
  if (input.isMe) {
    return { score: 0, tier: 'none', reasons: [] }
  }

  const reasons: string[] = []
  let declaredBot = false
  let bioDisclosed = false
  let rawScore = 0

  // 1. Explicit protocol declarations (NIP-24 kind:0 `bot: true` or NIP-32 agent/bot labels)
  if (input.profile?.bot === true) {
    declaredBot = true
    reasons.push('NIP-24 kind:0 bot:true flag')
  }
  const eventBotTag = hasExplicitBotOrAgentTag(input.event?.tags)
  if (eventBotTag) {
    declaredBot = true
    reasons.push(eventBotTag)
  } else if (input.recentAuthorEvents) {
    for (const ev of input.recentAuthorEvents) {
      const tagHit = hasExplicitBotOrAgentTag(ev.tags)
      if (tagHit) {
        declaredBot = true
        reasons.push(tagHit)
        break
      }
    }
  }

  if (declaredBot) {
    return {
      score: 98,
      tier: 'declared_bot',
      reasons,
    }
  }

  // 2. Profile name / bio self-disclosure
  const combinedName = `${input.profile?.display_name || ''} ${input.profile?.name || ''}`.trim()
  if (combinedName && BOT_NAME_RE.test(combinedName)) {
    rawScore += 38
    bioDisclosed = true
    reasons.push('Bot/agent handle marker')
  }
  const bio = (input.profile?.about || '').trim()
  if (bio && BOT_BIO_RE.test(bio)) {
    rawScore += 44
    bioDisclosed = true
    reasons.push('Bio describes automated/AI account')
  }
  const website = (input.profile?.website || '').trim()
  if ((bio && BOT_HANDLE_RE.test(bio)) || (website && BOT_HANDLE_RE.test(website))) {
    rawScore += 36
    bioDisclosed = true
    reasons.push('Linked bot handle in bio/website')
  }

  // 3. Reply latency (inhuman sub-12s automated replies)
  if (
    typeof input.replyLatencySec === 'number' &&
    Number.isFinite(input.replyLatencySec) &&
    input.replyLatencySec >= 0 &&
    input.replyLatencySec <= 12
  ) {
    rawScore += 34
    reasons.push(`Fast automated reply latency (${Math.round(input.replyLatencySec)}s)`)
  }

  // 4. Cached author posting cadence & template repetition
  const samples = input.recentAuthorEvents ?? (input.event ? [input.event] : [])
  if (samples.length >= 5) {
    const times = samples
      .map((e) => e.created_at)
      .filter((t) => Number.isFinite(t) && t > 0)
      .sort((a, b) => b - a)
    if (times.length >= 5) {
      const diffs: number[] = []
      for (let i = 0; i < times.length - 1; i++) {
        diffs.push(Math.max(0, times[i] - times[i + 1]))
      }
      diffs.sort((a, b) => a - b)
      const median = diffs[Math.floor(diffs.length / 2)]
      if (median <= 45) {
        rawScore += 24
        reasons.push(`High-frequency cadence (median ${median}s between posts)`)
      }
    }
  }

  if (samples.length >= 4) {
    const normalized = samples
      .map((e) => normalizeSampleText(e.content || ''))
      .filter((s) => s.length >= 20)
    if (normalized.length >= 4) {
      const unique = new Set(normalized)
      const dupRatio = 1 - unique.size / normalized.length
      if (dupRatio >= 0.5) {
        rawScore += 26
        reasons.push(`Repeated template phrasing (${Math.round(dupRatio * 100)}% overlap)`)
      }
    }
  }

  // 5. Text stylistic AI markers (evaluated across current event + up to 3 recent notes)
  const textPool = [
    ...(input.event?.content ? [input.event.content] : []),
    ...samples
      .filter((e) => e !== input.event)
      .slice(0, 3)
      .map((e) => e.content || ''),
  ]
  const joinedText = textPool.join('\n')
  if (joinedText && NOTE_AI_SELF_DISCLOSURE_RE.test(joinedText)) {
    rawScore += 42
    bioDisclosed = true
    reasons.push('Self-identifies as AI in note')
  }
  if (joinedText.length >= 80) {
    let clicheHits = 0
    for (const re of AI_CLICHE_PATTERNS) {
      if (re.test(joinedText)) clicheHits += 1
    }
    if (clicheHits >= 2) {
      rawScore += Math.min(34, 14 + clicheHits * 8)
      reasons.push(`${clicheHits} LLM phrasing markers`)
    } else if (clicheHits === 1) {
      rawScore += 12
      reasons.push('LLM phrasing marker')
    }

    const currentText = input.event?.content || textPool[0] || ''
    const emDashCount = (currentText.match(/—/g) || []).length
    if (emDashCount >= 3 && currentText.length <= 900) {
      rawScore += 14
      reasons.push(`High em-dash density (${emDashCount})`)
    }
    const structuredBullets = (currentText.match(/(?:^|\n)\s*(?:[-•*]|\d+\.)\s+\*{0,2}[A-Z][^:\n]{2,35}:/g) || []).length
    if (structuredBullets >= 3) {
      rawScore += 16
      reasons.push('Structured essay list formatting')
    }
  }

  // 6. Lightweight baseline signal for sparse/unverified accounts vs verified humans
  if (!bioDisclosed && rawScore === 0) {
    if (!input.profile?.about && !input.profile?.nip05 && !input.isFollowing && !input.wotTrusted) {
      rawScore += 14
      reasons.push('Unverified sparse profile outside Web of Trust')
    } else if (!input.isFollowing && !input.wotTrusted) {
      rawScore += 6
      reasons.push('Outside Web of Trust')
    }
  }

  // 7. Web-of-Trust dampening (avoid false-flagging human friends unless self-disclosed)
  if (!bioDisclosed && rawScore > 0) {
    if (input.isFollowing) {
      rawScore = Math.round(rawScore * 0.5)
    } else if (input.wotTrusted) {
      rawScore = Math.round(rawScore * 0.75)
    }
  }

  const score = Math.max(0, Math.min(95, rawScore))
  const tier: AiLikelihoodTier =
    score >= 70 ? 'high' : score >= 35 ? 'medium' : score > 0 ? 'low' : 'none'

  return { score, tier, reasons }
}
