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

export interface SavedDraft {
  id: string
  /** Normalized 64-hex Nostr pubkey of the account that owns this local draft. */
  authorPubkey: string
  text: string
  createdAt: number
  updatedAt: number
}

export const MAX_SCHEDULED_RETRIES = 5

const STORAGE_KEY = 'firewisp_scheduled_posts_v1'
const DRAFTS_STORAGE_KEY = 'firewisp_saved_drafts_v1'
export const DRAFTS_UPDATED_EVENT = 'fw-drafts-updated'

function notifyDraftsUpdated(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(DRAFTS_UPDATED_EVENT))
  }
}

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
    notifyDraftsUpdated()
  } catch {
    // storage quota/unavailable — scheduled post simply not persisted
  }
}

function readAllDraftsRaw(): SavedDraft[] {
  const st = storage()
  if (!st) return []
  try {
    const raw = st.getItem(DRAFTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((d): d is SavedDraft => {
        if (!d || typeof d !== 'object') return false
        const rec = d as Partial<SavedDraft>
        return (
          typeof rec.id === 'string' &&
          typeof rec.authorPubkey === 'string' &&
          isValidHex64(rec.authorPubkey.toLowerCase()) &&
          typeof rec.text === 'string' &&
          typeof rec.updatedAt === 'number' &&
          Number.isFinite(rec.updatedAt)
        )
      })
      .map((d) => ({
        ...d,
        authorPubkey: d.authorPubkey.toLowerCase(),
        createdAt: typeof d.createdAt === 'number' && Number.isFinite(d.createdAt) ? d.createdAt : d.updatedAt,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

function writeDrafts(drafts: SavedDraft[]) {
  const st = storage()
  if (!st) return
  try {
    if (drafts.length === 0) {
      st.removeItem(DRAFTS_STORAGE_KEY)
    } else {
      st.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(drafts))
    }
    notifyDraftsUpdated()
  } catch {
    // storage quota/unavailable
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

export function updateScheduledPost(
  id: string,
  authorPubkey: string | null | undefined,
  patch: { text?: string; scheduledFor?: number },
): ScheduledPost | null {
  const owner = normalizePubkey(authorPubkey)
  if (!owner) return null
  const all = readAllRaw()
  const idx = all.findIndex((p) => p.id === id && p.authorPubkey === owner)
  if (idx === -1) return null
  const current = all[idx]
  const nextText = patch.text !== undefined ? patch.text.trim() : current.text
  if (!nextText || containsNsecSecret(nextText)) return null
  const nextFor =
    patch.scheduledFor !== undefined
      ? Math.floor(patch.scheduledFor)
      : current.scheduledFor
  if (!Number.isFinite(nextFor)) return null
  const updated: ScheduledPost = {
    ...current,
    text: nextText,
    scheduledFor: nextFor,
    attempts: 0,
  }
  const next = [...all.slice(0, idx), updated, ...all.slice(idx + 1)].sort(
    (a, b) => a.scheduledFor - b.scheduledFor,
  )
  write(next)
  return updated
}

/** Lists saved local drafts belonging strictly to `authorPubkey`. */
export function listSavedDrafts(authorPubkey: string | null | undefined): SavedDraft[] {
  const owner = normalizePubkey(authorPubkey)
  if (!owner) return []
  return readAllDraftsRaw().filter((d) => d.authorPubkey === owner)
}

/** Saves a new local draft or updates an existing draft by ID (nsec-guarded, pubkey-scoped). */
export function saveLocalDraft(
  text: string,
  authorPubkey: string | null | undefined,
  existingId?: string,
): SavedDraft | null {
  const owner = normalizePubkey(authorPubkey)
  const clean = text.trim()
  if (!owner || !clean || containsNsecSecret(clean)) return null
  const nowSec = Math.floor(Date.now() / 1000)
  const all = readAllDraftsRaw()
  if (existingId) {
    const idx = all.findIndex((d) => d.id === existingId && d.authorPubkey === owner)
    if (idx !== -1) {
      const updated: SavedDraft = {
        ...all[idx],
        text: clean,
        updatedAt: nowSec,
      }
      const next = [...all.slice(0, idx), updated, ...all.slice(idx + 1)].sort(
        (a, b) => b.updatedAt - a.updatedAt,
      )
      writeDrafts(next)
      return updated
    }
  }
  const draft: SavedDraft = {
    id: `dr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    authorPubkey: owner,
    text: clean,
    createdAt: nowSec,
    updatedAt: nowSec,
  }
  writeDrafts([draft, ...all])
  return draft
}

export function removeSavedDraft(
  id: string,
  authorPubkey: string | null | undefined,
): SavedDraft[] {
  const owner = normalizePubkey(authorPubkey)
  if (!owner) return []
  const next = readAllDraftsRaw().filter((d) => !(d.id === id && d.authorPubkey === owner))
  writeDrafts(next)
  return next.filter((d) => d.authorPubkey === owner)
}

/** Clears all locally queued scheduled posts and saved drafts (called on hard logout). */
export function clearAllScheduledPosts(): void {
  const st = storage()
  if (!st) return
  try {
    st.removeItem(STORAGE_KEY)
    st.removeItem(DRAFTS_STORAGE_KEY)
    notifyDraftsUpdated()
  } catch {
    // ignore storage errors
  }
}
