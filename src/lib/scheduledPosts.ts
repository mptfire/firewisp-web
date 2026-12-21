/**
 * Local scheduled-posts queue (web app).
 * Scope (owner-approved): posts are stored in localStorage scoped by `authorPubkey` and published
 * automatically when due while a Fire Wisp tab is open (30 s sweep from the app shell). No
 * server/relay scheduler.
 */
import { containsNsecSecret } from './nostr/nsecGuard'
import { isValidHex64 } from './sanitize'

export interface ScheduledPost {
  id: string
  /** Normalized 64-hex Nostr pubkey of the account that scheduled this post. */
  authorPubkey: string
  text: string
  /** Unix seconds when the note should be published. */
  scheduledFor: number
  createdAt: number
  /** Publish retry counter (bounded by MAX_SCHEDULED_RETRIES). */
  attempts?: number
}

export const MAX_SCHEDULED_RETRIES = 5

const STORAGE_KEY = 'firewisp_scheduled_posts_v1'

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

function normalizePubkey(pk: string | null | undefined): string | null {
  if (!pk) return null
  const clean = pk.trim().toLowerCase()
  return isValidHex64(clean) ? clean : null
}

function readAllRaw(): ScheduledPost[] {
  const st = storage()
  if (!st) return []
  try {
    const raw = st.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((p): p is ScheduledPost => {
        if (!p || typeof p !== 'object') return false
        const rec = p as Partial<ScheduledPost>
        return (
          typeof rec.id === 'string' &&
          typeof rec.authorPubkey === 'string' &&
          isValidHex64(rec.authorPubkey.toLowerCase()) &&
          typeof rec.text === 'string' &&
          typeof rec.scheduledFor === 'number' &&
          Number.isFinite(rec.scheduledFor)
        )
      })
      .map((p) => ({
        ...p,
        authorPubkey: p.authorPubkey.toLowerCase(),
        attempts: typeof p.attempts === 'number' && Number.isFinite(p.attempts) ? p.attempts : 0,
      }))
      .sort((a, b) => a.scheduledFor - b.scheduledFor)
  } catch {
    return []
  }
}

function write(posts: ScheduledPost[]) {
  const st = storage()
  if (!st) return
  try {
    if (posts.length === 0) {
      st.removeItem(STORAGE_KEY)
    } else {
      st.setItem(STORAGE_KEY, JSON.stringify(posts))
    }
  } catch {
    // storage quota/unavailable — scheduled post simply not persisted
  }
}

/** Lists scheduled posts belonging to `authorPubkey` (never returns unscoped or other-account items). */
export function listScheduledPosts(authorPubkey: string | null | undefined): ScheduledPost[] {
  const owner = normalizePubkey(authorPubkey)
  if (!owner) return []
  return readAllRaw().filter((p) => p.authorPubkey === owner)
}

export function addScheduledPost(
  text: string,
  scheduledForSec: number,
  authorPubkey: string | null | undefined,
): ScheduledPost | null {
  const owner = normalizePubkey(authorPubkey)
  const clean = text.trim()
  if (!owner || !clean || !Number.isFinite(scheduledForSec)) return null
  if (containsNsecSecret(clean)) return null
  const post: ScheduledPost = {
    id: `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    authorPubkey: owner,
    text: clean,
    scheduledFor: Math.floor(scheduledForSec),
    createdAt: Math.floor(Date.now() / 1000),
    attempts: 0,
  }
  const next = [...readAllRaw(), post].sort((a, b) => a.scheduledFor - b.scheduledFor)
  write(next)
  return post
}

export function removeScheduledPost(
  id: string,
  authorPubkey: string | null | undefined,
): ScheduledPost[] {
  const owner = normalizePubkey(authorPubkey)
  if (!owner) return []
  const next = readAllRaw().filter((p) => !(p.id === id && p.authorPubkey === owner))
  write(next)
  return next.filter((p) => p.authorPubkey === owner)
}

/** Remove and return due posts belonging strictly to `authorPubkey` (other accounts untouched). */
export function takeDueScheduledPosts(
  authorPubkey: string | null | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): ScheduledPost[] {
  const owner = normalizePubkey(authorPubkey)
  if (!owner) return []
  const all = readAllRaw()
  const due = all.filter((p) => p.authorPubkey === owner && p.scheduledFor <= nowSec)
  if (due.length === 0) return []
  const dueIds = new Set(due.map((p) => p.id))
  write(all.filter((p) => !dueIds.has(p.id)))
  return due
}

/**
 * Put a post that failed to publish back into the queue up to `MAX_SCHEDULED_RETRIES`.
 * Returns false and drops the entry once the retry budget is exhausted.
 */
export function requeueScheduledPost(post: ScheduledPost): boolean {
  const owner = normalizePubkey(post.authorPubkey)
  if (!owner) return false
  const nextAttempts = (post.attempts ?? 0) + 1
  if (nextAttempts >= MAX_SCHEDULED_RETRIES) return false
  const all = readAllRaw()
  if (all.some((p) => p.id === post.id)) return true
  const updated: ScheduledPost = {
    ...post,
    authorPubkey: owner,
    attempts: nextAttempts,
  }
  write([...all, updated].sort((a, b) => a.scheduledFor - b.scheduledFor))
  return true
}

/** Clears all locally queued scheduled posts (called on hard logout). */
export function clearAllScheduledPosts(): void {
  const st = storage()
  if (!st) return
  try {
    st.removeItem(STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
}
