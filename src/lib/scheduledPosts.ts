/**
 * Local scheduled-posts queue (web app).
 * Scope (owner-approved): posts are stored in localStorage and published automatically when due
 * while a Fire Wisp tab is open (30 s sweep from the app shell). No server/relay scheduler.
 */

export interface ScheduledPost {
  id: string
  text: string
  /** Unix seconds when the note should be published. */
  scheduledFor: number
  createdAt: number
}

const STORAGE_KEY = 'firewisp_scheduled_posts_v1'

function storage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

export function listScheduledPosts(): ScheduledPost[] {
  const st = storage()
  if (!st) return []
  try {
    const raw = st.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (p): p is ScheduledPost =>
          Boolean(p) &&
          typeof (p as ScheduledPost).id === 'string' &&
          typeof (p as ScheduledPost).text === 'string' &&
          typeof (p as ScheduledPost).scheduledFor === 'number',
      )
      .sort((a, b) => a.scheduledFor - b.scheduledFor)
  } catch {
    return []
  }
}

function write(posts: ScheduledPost[]) {
  const st = storage()
  if (!st) return
  try {
    st.setItem(STORAGE_KEY, JSON.stringify(posts))
  } catch {
    // storage quota/unavailable — scheduled post simply not persisted
  }
}

export function addScheduledPost(text: string, scheduledForSec: number): ScheduledPost | null {
  const clean = text.trim()
  if (!clean || !Number.isFinite(scheduledForSec)) return null
  const post: ScheduledPost = {
    id: `sp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    text: clean,
    scheduledFor: Math.floor(scheduledForSec),
    createdAt: Math.floor(Date.now() / 1000),
  }
  const next = [...listScheduledPosts(), post].sort((a, b) => a.scheduledFor - b.scheduledFor)
  write(next)
  return post
}

export function removeScheduledPost(id: string): ScheduledPost[] {
  const next = listScheduledPosts().filter((p) => p.id !== id)
  write(next)
  return next
}

/** Remove and return posts whose scheduled time has arrived. */
export function takeDueScheduledPosts(nowSec = Math.floor(Date.now() / 1000)): ScheduledPost[] {
  const all = listScheduledPosts()
  const due = all.filter((p) => p.scheduledFor <= nowSec)
  if (due.length === 0) return []
  write(all.filter((p) => p.scheduledFor > nowSec))
  return due
}

/** Put a post that failed to publish back into the queue (keeps its original schedule). */
export function requeueScheduledPost(post: ScheduledPost): void {
  const all = listScheduledPosts()
  if (all.some((p) => p.id === post.id)) return
  write([...all, post].sort((a, b) => a.scheduledFor - b.scheduledFor))
}
