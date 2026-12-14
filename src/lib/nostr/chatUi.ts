export const QUICK_CHAT_REACTIONS = ['👍', '❤️', '😂', '🔥', '⚡'] as const
export const MESSAGE_GROUP_WINDOW_SEC = 180

const MEDIA_URL_ONLY_RE =
  /^https:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|jxl|svg|mp4|webm|mov|m4v|mp3|ogg|oga|opus|wav)(?:[?#]\S*)?$/i

export function isGroupedWithPrevious(
  prev: { sender: string; createdAt: number } | undefined,
  cur: { sender: string; createdAt: number },
  sameDay: boolean,
  windowSec = MESSAGE_GROUP_WINDOW_SEC,
): boolean {
  if (!prev || !sameDay) return false
  if (prev.sender.toLowerCase() !== cur.sender.toLowerCase()) return false
  const delta = cur.createdAt - prev.createdAt
  return delta >= 0 && delta <= windowSec
}

export interface AggregatedReaction {
  emoji: string
  emojiUrl?: string
  count: number
  reactedByMe: boolean
  senders: string[]
}

export function aggregateChatReactions(
  reactions:
    | ReadonlyArray<{ senderPubkey: string; emoji: string; emojiUrl?: string }>
    | undefined,
  myPubkey: string | null,
): AggregatedReaction[] {
  if (!reactions || reactions.length === 0) return []
  const me = myPubkey ? myPubkey.toLowerCase() : null
  const deduped = new Set<string>()
  const groups = new Map<string, AggregatedReaction>()

  for (const r of reactions) {
    const sender = r.senderPubkey.toLowerCase()
    const emoji = r.emoji.trim() || '👍'
    const senderEmojiKey = `${sender}|${emoji}`
    if (deduped.has(senderEmojiKey)) continue
    deduped.add(senderEmojiKey)

    const existing = groups.get(emoji)
    if (existing) {
      existing.count += 1
      existing.senders.push(sender)
      if (me && sender === me) existing.reactedByMe = true
      if (!existing.emojiUrl && r.emojiUrl) existing.emojiUrl = r.emojiUrl
    } else {
      groups.set(emoji, {
        emoji,
        ...(r.emojiUrl ? { emojiUrl: r.emojiUrl } : {}),
        count: 1,
        reactedByMe: Boolean(me && sender === me),
        senders: [sender],
      })
    }
  }

  return [...groups.values()].sort((a, b) => b.count - a.count)
}

export function formatReplyPreviewText(content: string, maxLen = 110): string {
  const collapsed = content.replace(/\s+/g, ' ').trim()
  if (!collapsed) return 'Message'
  if (MEDIA_URL_ONLY_RE.test(collapsed)) return 'Media attachment'
  if (collapsed.length <= maxLen) return collapsed
  return `${collapsed.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`
}

export function findMatchingMessageIds(
  messages: ReadonlyArray<{ id: string; content: string; fileName?: string }>,
  query: string,
): string[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const matches: string[] = []
  for (const m of messages) {
    const textMatch = m.content.toLowerCase().includes(needle)
    const fileMatch = Boolean(m.fileName && m.fileName.toLowerCase().includes(needle))
    if (textMatch || fileMatch) {
      matches.push(m.id)
    }
  }
  return matches
}
