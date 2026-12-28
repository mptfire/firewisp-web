/**
 * T53 — Cross-Client Replaceable List Change Alert (`kind: 10000 / 3 / 10002 / 10050`).
 *
 * Tracks the last accepted item set + `created_at` per pubkey & list kind.
 * When relays deliver a newer event NOT authored by this tab, computes an exact
 * `added` / `removed` diff and queues a non-blocking banner ("Changed in another app · [Accept]").
 */

export type MonitoredListKind = 10000 | 3 | 10002 | 10050

export interface ReplaceableListChangeAlert {
  id: string
  pubkey: string
  kind: MonitoredListKind
  createdAt: number
  added: string[]
  removed: string[]
  summary: string
  detectedAt: number
}

interface StoredListSnapshot {
  createdAt: number
  items: string[]
}

const SNAP_STORAGE_PREFIX = 'firewisp_list_snap_v1_'
const ALERTS_STORAGE_PREFIX = 'firewisp_list_alerts_v1_'
const LOCAL_PUBLISH_GRACE_SEC = 10

const localPublishedAt = new Map<string, number>()
const memStorage = new Map<string, string>()
const listeners = new Set<() => void>()

function storageGet(key: string): string | null {
  if (typeof localStorage !== 'undefined') {
    try {
      return localStorage.getItem(key)
    } catch {
      // fall back to in-memory
    }
  }
  return memStorage.get(key) ?? null
}

function storageSet(key: string, val: string): void {
  memStorage.set(key, val)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, val)
    } catch {
      // ignore storage quota errors
    }
  }
}

function storageRemove(key: string): void {
  memStorage.delete(key)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(key)
    } catch {
      // ignore
    }
  }
}

function emitChange(): void {
  for (const fn of listeners) {
    try {
      fn()
    } catch {
      // ignore subscriber errors
    }
  }
}

export function subscribeReplaceableListAlerts(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

function snapKey(pubkey: string, kind: MonitoredListKind): string {
  return `${SNAP_STORAGE_PREFIX}${pubkey.toLowerCase()}_${kind}`
}

function alertsKey(pubkey: string): string {
  return `${ALERTS_STORAGE_PREFIX}${pubkey.toLowerCase()}`
}

function readSnapshot(pubkey: string, kind: MonitoredListKind): StoredListSnapshot | null {
  if (!pubkey) return null
  try {
    const raw = storageGet(snapKey(pubkey, kind))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredListSnapshot>
    if (typeof parsed.createdAt !== 'number' || !Array.isArray(parsed.items)) return null
    return {
      createdAt: parsed.createdAt,
      items: parsed.items.filter((x): x is string => typeof x === 'string'),
    }
  } catch {
    return null
  }
}

function writeSnapshot(pubkey: string, kind: MonitoredListKind, snap: StoredListSnapshot): void {
  if (!pubkey) return
  storageSet(snapKey(pubkey, kind), JSON.stringify(snap))
}

export function getPendingListChangeAlerts(pubkey: string): ReplaceableListChangeAlert[] {
  if (!pubkey) return []
  try {
    const raw = storageGet(alertsKey(pubkey))
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as ReplaceableListChangeAlert[]) : []
  } catch {
    return []
  }
}

function writePendingAlerts(pubkey: string, alerts: ReplaceableListChangeAlert[]): void {
  if (!pubkey) return
  storageSet(alertsKey(pubkey), JSON.stringify(alerts.slice(0, 12)))
  emitChange()
}

/**
 * Call immediately when THIS Fire Wisp session publishes a list update so the echoed
 * event does not falsely trigger a "Changed in another app" banner.
 */
export function recordLocalListPublish(
  pubkey: string,
  kind: MonitoredListKind,
  createdAt: number,
  items: readonly string[],
): void {
  if (!pubkey) return
  const normItems = [...new Set(items.map((x) => x.trim().toLowerCase()).filter(Boolean))].sort()
  localPublishedAt.set(`${pubkey.toLowerCase()}:${kind}`, createdAt)
  writeSnapshot(pubkey, kind, { createdAt, items: normItems })
}

function formatSummary(kind: MonitoredListKind, addedCount: number, removedCount: number): string {
  if (kind === 10000) {
    if (removedCount > 0 && addedCount === 0) {
      return `You unmuted ${removedCount} ${removedCount === 1 ? 'item' : 'items'}`
    }
    if (addedCount > 0 && removedCount === 0) {
      return `You muted ${addedCount} ${addedCount === 1 ? 'item' : 'items'}`
    }
    return `Mute list updated (+${addedCount} muted, -${removedCount} unmuted)`
  }
  if (kind === 3) {
    if (addedCount > 0 && removedCount === 0) {
      return `Follow list added ${addedCount} ${addedCount === 1 ? 'account' : 'accounts'}`
    }
    if (removedCount > 0 && addedCount === 0) {
      return `Follow list removed ${removedCount} ${removedCount === 1 ? 'account' : 'accounts'}`
    }
    return `Follow list changed (+${addedCount}, -${removedCount})`
  }
  if (kind === 10002) {
    return `Relay list (NIP-65) changed (+${addedCount}, -${removedCount})`
  }
  return `DM inbox relays (kind 10050) changed (+${addedCount}, -${removedCount})`
}

/**
 * Observe a replaceable list synced from relays. If a baseline exists and this event is newer
 * than our last accepted snapshot (and not our own local publish), record a diff alert.
 */
export function observeRemoteListEvent(params: {
  pubkey: string
  kind: MonitoredListKind
  createdAt: number
  items: readonly string[]
}): ReplaceableListChangeAlert | null {
  const { pubkey, kind, createdAt } = params
  if (!pubkey || !Number.isFinite(createdAt) || createdAt <= 0) return null
  const normItems = [
    ...new Set(params.items.map((x) => x.trim().toLowerCase()).filter(Boolean)),
  ].sort()

  const prev = readSnapshot(pubkey, kind)
  if (!prev) {
    // First time seeing this list on this device — establish baseline silently.
    writeSnapshot(pubkey, kind, { createdAt, items: normItems })
    return null
  }

  if (createdAt <= prev.createdAt) {
    return null
  }

  const localTs = localPublishedAt.get(`${pubkey.toLowerCase()}:${kind}`) ?? 0
  if (Math.abs(createdAt - localTs) <= LOCAL_PUBLISH_GRACE_SEC) {
    writeSnapshot(pubkey, kind, { createdAt, items: normItems })
    return null
  }

  const prevSet = new Set(prev.items)
  const nextSet = new Set(normItems)
  const added = normItems.filter((x) => !prevSet.has(x))
  const removed = prev.items.filter((x) => !nextSet.has(x))

  if (added.length === 0 && removed.length === 0) {
    writeSnapshot(pubkey, kind, { createdAt, items: normItems })
    return null
  }

  const alert: ReplaceableListChangeAlert = {
    id: `${kind}:${createdAt}`,
    pubkey: pubkey.toLowerCase(),
    kind,
    createdAt,
    added,
    removed,
    summary: formatSummary(kind, added.length, removed.length),
    detectedAt: Math.floor(Date.now() / 1000),
  }

  const existing = getPendingListChangeAlerts(pubkey).filter((a) => a.kind !== kind)
  writePendingAlerts(pubkey, [alert, ...existing])
  // Advance snapshot so the same event isn't re-alerted on reload once accepted or queued
  writeSnapshot(pubkey, kind, { createdAt, items: normItems })
  return alert
}

export function acceptListChangeAlert(pubkey: string, alertId: string): void {
  if (!pubkey) return
  const next = getPendingListChangeAlerts(pubkey).filter((a) => a.id !== alertId)
  writePendingAlerts(pubkey, next)
}

export type ParsedListAlertItem =
  | { type: 'pubkey'; pubkey: string }
  | { type: 'event'; eventId: string; label: string }
  | { type: 'hashtag'; label: string }
  | { type: 'word'; label: string }
  | { type: 'relay'; label: string }
  | { type: 'text'; label: string }

const HEX64_RE = /^[0-9a-f]{64}$/i

/**
 * Decode a stored diff item from `ReplaceableListChangeAlert.added`/`removed`
 * into a structured descriptor for display (account link, hashtag, muted word,
 * muted note, or relay URL).
 */
export function parseListAlertItem(kind: MonitoredListKind, raw: string): ParsedListAlertItem {
  const value = raw.trim()
  if (kind === 3 && HEX64_RE.test(value)) {
    return { type: 'pubkey', pubkey: value.toLowerCase() }
  }
  if (kind === 10000) {
    if (value.startsWith('p:')) {
      const pk = value.slice(2).trim()
      if (HEX64_RE.test(pk)) return { type: 'pubkey', pubkey: pk.toLowerCase() }
      return { type: 'text', label: pk }
    }
    if (value.startsWith('t:')) {
      const tag = value.slice(2).trim().replace(/^#+/, '')
      return { type: 'hashtag', label: `#${tag}` }
    }
    if (value.startsWith('word:')) {
      const word = value.slice(5).trim()
      return { type: 'word', label: `"${word}"` }
    }
    if (value.startsWith('e:')) {
      const eid = value.slice(2).trim().toLowerCase()
      if (HEX64_RE.test(eid)) {
        return { type: 'event', eventId: eid, label: `note ${eid.slice(0, 8)}…` }
      }
      return { type: 'text', label: eid }
    }
  }
  if (kind === 10002 || kind === 10050) {
    return { type: 'relay', label: value.replace(/^wss:\/\//i, '') }
  }
  return { type: 'text', label: value }
}

export function clearListChangeAlertsForAccount(pubkey: string): void {
  if (!pubkey) return
  storageRemove(alertsKey(pubkey))
  for (const kind of [10000, 3, 10002, 10050] as const) {
    storageRemove(snapKey(pubkey, kind))
    localPublishedAt.delete(`${pubkey.toLowerCase()}:${kind}`)
  }
  emitChange()
}
