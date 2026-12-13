import type { Event, UnsignedEvent } from 'nostr-tools/pure'

const STORAGE_KEY = 'firewisp_replaceable_baseline_v1'
const MAX_ENTRIES = 64

export type TrackedReplaceableKind = 0 | 3 | 10000

export interface ReplaceableOverwriteWarning {
  kind: TrackedReplaceableKind
  reason: 'shrink' | 'spike' | 'blank-profile'
  prevCount: number
  nextCount: number
  message: string
}

type BaselineMap = Record<string, { count: number; updatedAt: number }>

const memoryBaselines: BaselineMap = {}

function loadBaselines(): BaselineMap {
  if (typeof localStorage === 'undefined') return { ...memoryBaselines }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...memoryBaselines }
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...memoryBaselines }
    }
    const out: BaselineMap = { ...memoryBaselines }
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof (v as { count?: unknown }).count === 'number' &&
        Number.isFinite((v as { count: number }).count)
      ) {
        out[k] = {
          count: Math.max(0, Math.floor((v as { count: number }).count)),
          updatedAt:
            typeof (v as { updatedAt?: unknown }).updatedAt === 'number'
              ? (v as { updatedAt: number }).updatedAt
              : 0,
        }
      }
    }
    return out
  } catch {
    return { ...memoryBaselines }
  }
}

function saveBaselines(map: BaselineMap): void {
  const entries = Object.entries(map)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_ENTRIES)
  const trimmed = Object.fromEntries(entries)
  for (const k of Object.keys(memoryBaselines)) delete memoryBaselines[k]
  Object.assign(memoryBaselines, trimmed)
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed))
  } catch {
    // Ignore storage quota errors
  }
}

function baselineKey(pubkey: string, kind: TrackedReplaceableKind): string {
  return `${pubkey.toLowerCase()}:${kind}`
}

const PROFILE_CORE_FIELDS = [
  'name',
  'display_name',
  'about',
  'picture',
  'banner',
  'nip05',
  'lud16',
  'website',
] as const

/** Counts non-empty core fields in a kind: 0 profile event or metadata draft. */
export function countProfileFieldsFromEvent(
  evOrContent: Pick<Event, 'content'> | Record<string, unknown>,
): number {
  let obj: Record<string, unknown> | null = null
  if ('content' in evOrContent && typeof evOrContent.content === 'string') {
    try {
      const parsed = JSON.parse(evOrContent.content) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>
      }
    } catch {
      return 0
    }
  } else {
    obj = evOrContent as Record<string, unknown>
  }
  if (!obj) return 0
  let count = 0
  for (const key of PROFILE_CORE_FIELDS) {
    const v = obj[key]
    if (typeof v === 'string' && v.trim().length > 0) count++
  }
  return count
}

/** Counts unique `p`-tags in a kind: 3 follow list event. */
export function countFollowTags(tags: readonly string[][]): number {
  const seen = new Set<string>()
  for (const t of tags) {
    if (t[0] === 'p' && typeof t[1] === 'string' && /^[0-9a-f]{64}$/i.test(t[1])) {
      seen.add(t[1].toLowerCase())
    }
  }
  return seen.size
}

/** Counts unique public/private mute items (`p`, `t`, `word`, `e`) for kind: 10000. */
export function countMuteListItems(tags: readonly string[][]): number {
  const seen = new Set<string>()
  for (const t of tags) {
    if ((t[0] === 'p' || t[0] === 't' || t[0] === 'word' || t[0] === 'e') && t[1]) {
      seen.add(`${t[0]}:${t[1].toLowerCase()}`)
    }
  }
  return seen.size
}

export function recordReplaceableBaseline(
  pubkey: string,
  kind: TrackedReplaceableKind,
  count: number,
): void {
  if (!pubkey || !Number.isFinite(count) || count < 0) return
  const map = loadBaselines()
  map[baselineKey(pubkey, kind)] = {
    count: Math.floor(count),
    updatedAt: Date.now(),
  }
  saveBaselines(map)
}

export function resetReplaceableBaselinesForTests(): void {
  for (const k of Object.keys(memoryBaselines)) delete memoryBaselines[k]
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

export function clearAllReplaceableBaselines(): void {
  resetReplaceableBaselinesForTests()
}

export function clearReplaceableBaselinesForAccount(pubkey: string): void {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!cleanPk) return
  const prefix = `${cleanPk}:`
  for (const k of Object.keys(memoryBaselines)) {
    if (k.startsWith(prefix)) delete memoryBaselines[k]
  }
  const map = loadBaselines()
  let changed = false
  for (const k of Object.keys(map)) {
    if (k.startsWith(prefix)) {
      delete map[k]
      changed = true
    }
  }
  if (changed) saveBaselines(map)
}

export function checkReplaceableOverwrite(
  pubkey: string,
  kind: TrackedReplaceableKind,
  nextCount: number,
  opts?: { baselineCount?: number },
): ReplaceableOverwriteWarning | null {
  if (!pubkey || !Number.isFinite(nextCount) || nextCount < 0) return null
  const stored = loadBaselines()[baselineKey(pubkey, kind)]?.count ?? 0
  const prevCount = Math.max(stored, opts?.baselineCount ?? 0)
  if (prevCount === 0) return null

  if (kind === 0) {
    if (prevCount >= 3 && nextCount === 0) {
      return {
        kind,
        reason: 'blank-profile',
        prevCount,
        nextCount,
        message: `Warning: This will overwrite your profile (${prevCount} populated fields) with a completely blank profile. Continue?`,
      }
    }
    return null
  }

  const lost = prevCount - nextCount
  if (prevCount >= 10 && lost >= 10 && lost / prevCount >= 0.5) {
    const label = kind === 3 ? 'follow list' : 'mute list'
    return {
      kind,
      reason: 'shrink',
      prevCount,
      nextCount,
      message: `Warning: Publishing this ${label} would shrink it from ${prevCount} to ${nextCount} entries (${lost} removed). This may indicate a stale relay response. Continue?`,
    }
  }

  if (kind === 3 && prevCount >= 10) {
    const added = nextCount - prevCount
    if (added >= 100 && nextCount >= prevCount * 2) {
      return {
        kind,
        reason: 'spike',
        prevCount,
        nextCount,
        message: `Warning: This follow list jumps from ${prevCount} to ${nextCount} follows (+${added}). Verify this belongs to the active account before overwriting. Continue?`,
      }
    }
  }

  return null
}

/** Prompts the user when a destructive replaceable overwrite is detected in a browser UI. */
export function confirmReplaceableOverwrite(warning: ReplaceableOverwriteWarning | null): boolean {
  if (!warning) return true
  if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true
  return window.confirm(warning.message)
}

export function countEventReplaceableItems(
  ev: Pick<UnsignedEvent, 'kind' | 'tags' | 'content'>,
): number {
  if (ev.kind === 0) return countProfileFieldsFromEvent(ev)
  if (ev.kind === 3) return countFollowTags(ev.tags)
  if (ev.kind === 10000) return countMuteListItems(ev.tags)
  return 0
}
