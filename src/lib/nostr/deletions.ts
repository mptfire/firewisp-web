import type { Event } from 'nostr-tools/pure'

const HEX_64_RE = /^[0-9a-f]{64}$/i
const ADDRESS_TAG_RE = /^(\d+):([0-9a-f]{64}):(.*)$/i

export const MAX_DELETION_TAGS_PER_EVENT = 200
export const MAX_PENDING_EVENT_DELETIONS = 5_000
export const MAX_ADDRESS_DELETIONS = 1_000

export interface DeletionState {
  /** Author-verified deleted event IDs (safe for bare-ID checks) */
  confirmedDeletedIds: Record<string, true>
  /** Unseen target deletions scoped by `${delEv.pubkey}:${targetId}` */
  pendingEventDeletions: Record<string, true>
  /** Addressable deletions scoped by `${kind}:${pubkey}:${dTag}` -> max created_at */
  addressDeletions: Record<string, number>
}

export function createEmptyDeletionState(): DeletionState {
  return {
    confirmedDeletedIds: {},
    pendingEventDeletions: {},
    addressDeletions: {},
  }
}

export function makeScopedDeletionKey(pubkey: string, eventId: string): string {
  return `${pubkey.toLowerCase()}:${eventId}`
}

export function getEventAddressCoordinate(
  ev: Pick<Event, 'kind' | 'pubkey' | 'tags'>,
): string | null {
  // NIP-01 addressable (parameterized replaceable) kinds: 30000..39999
  if (ev.kind < 30_000 || ev.kind >= 40_000) return null
  const dTag = ev.tags.find((t) => t[0] === 'd')?.[1] ?? ''
  return `${ev.kind}:${ev.pubkey.toLowerCase()}:${dTag}`
}

function evictOverflowFIFO<T>(map: Record<string, T>, maxSize: number): void {
  const keys = Object.keys(map)
  if (keys.length <= maxSize) return
  const excess = keys.length - maxSize
  for (let i = 0; i < excess; i++) {
    delete map[keys[i]]
  }
}

export interface AppliedDeletionResult {
  /** In-memory events removed because author ownership verified */
  purgedEvents: Event[]
  confirmedChanged: boolean
  pendingChanged: boolean
  addressChanged: boolean
  /** All valid e-tag IDs referenced cleanly */
  eTagIds: string[]
}

/**
 * Applies a verified kind: 5 event against mutable draft maps.
 * Enforces NIP-09 author ownership for both `e` tags and `a` tags,
 * kind: 5 self-deletion immunity, and bounded FIFO caps.
 */
export function applyDeletionEvent(
  delEv: Event,
  currentEvents: Record<string, Event>,
  drafts: {
    getConfirmed: () => Record<string, true>
    getPending: () => Record<string, true>
    getAddress: () => Record<string, number>
    readConfirmed: () => Record<string, true>
    readPending: () => Record<string, true>
    readAddress: () => Record<string, number>
  },
): AppliedDeletionResult {
  const result: AppliedDeletionResult = {
    purgedEvents: [],
    confirmedChanged: false,
    pendingChanged: false,
    addressChanged: false,
    eTagIds: [],
  }

  if (delEv.kind !== 5 || !HEX_64_RE.test(delEv.pubkey)) {
    return result
  }

  const delPubkey = delEv.pubkey.toLowerCase()
  let processedTags = 0

  for (const tag of delEv.tags) {
    if (processedTags >= MAX_DELETION_TAGS_PER_EVENT) break
    const tagType = tag[0]
    const tagVal = tag[1]
    if (typeof tagVal !== 'string') continue

    // 1. `e` tag: target specific event ID
    if (tagType === 'e') {
      if (!HEX_64_RE.test(tagVal)) continue
      processedTags++
      result.eTagIds.push(tagVal)

      if (drafts.readConfirmed()[tagVal]) continue

      const existing = currentEvents[tagVal]
      if (existing) {
        // Known target: strictly enforce author ownership + NIP-09 kind: 5 immunity
        if (existing.pubkey.toLowerCase() !== delPubkey || existing.kind === 5) {
          continue
        }
        drafts.getConfirmed()[tagVal] = true
        result.confirmedChanged = true
        result.purgedEvents.push(existing)

        const scopedKey = makeScopedDeletionKey(delPubkey, tagVal)
        if (drafts.readPending()[scopedKey]) {
          delete drafts.getPending()[scopedKey]
          result.pendingChanged = true
        }
      } else {
        // Unseen target: record ONLY under `${delPubkey}:${targetId}`
        const scopedKey = makeScopedDeletionKey(delPubkey, tagVal)
        if (!drafts.readPending()[scopedKey]) {
          const pending = drafts.getPending()
          pending[scopedKey] = true
          result.pendingChanged = true
        }
      }
      continue
    }

    // 2. `a` tag: target addressable event coordinate `<kind>:<pubkey>:<d-tag>`
    if (tagType === 'a') {
      const match = ADDRESS_TAG_RE.exec(tagVal)
      if (!match) continue
      processedTags++

      const targetKind = Number(match[1])
      const targetPubkey = match[2].toLowerCase()
      const dTag = match[3]
      // Enforce NIP-09: embedded pubkey MUST match kind: 5 author, cannot delete kind: 5
      if (targetPubkey !== delPubkey || targetKind === 5) {
        continue
      }

      const normalizedCoord = `${targetKind}:${targetPubkey}:${dTag}`
      const prevTs = drafts.readAddress()[normalizedCoord]
      if (prevTs === undefined || delEv.created_at > prevTs) {
        const addrMap = drafts.getAddress()
        addrMap[normalizedCoord] = delEv.created_at
        result.addressChanged = true
      }

      // Purge any already-stored addressable events matching coord with created_at <= delEv.created_at
      for (const existing of Object.values(currentEvents)) {
        if (existing.pubkey.toLowerCase() !== delPubkey || existing.kind !== targetKind) continue
        if (existing.created_at > delEv.created_at) continue
        if (getEventAddressCoordinate(existing) === normalizedCoord) {
          drafts.getConfirmed()[existing.id] = true
          result.confirmedChanged = true
          result.purgedEvents.push(existing)
        }
      }
    }
  }

  if (result.pendingChanged) {
    evictOverflowFIFO(drafts.getPending(), MAX_PENDING_EVENT_DELETIONS)
  }
  if (result.addressChanged) {
    evictOverflowFIFO(drafts.getAddress(), MAX_ADDRESS_DELETIONS)
  }

  return result
}

/**
 * Checks whether an event (or legacy bare event ID) is deleted.
 * - Bare string: checks ONLY author-verified `confirmedDeletedIds`.
 * - Full Event / header: also checks pubkey-scoped `pendingEventDeletions` and `addressDeletions`.
 */
export function isEventDeleted(
  target:
    | Event
    | (Pick<Event, 'id' | 'pubkey'> & Partial<Pick<Event, 'kind' | 'tags' | 'created_at'>>)
    | string,
  state: DeletionState,
): boolean {
  if (typeof target === 'string') {
    return Boolean(state.confirmedDeletedIds[target])
  }

  // NIP-09: kind: 5 events cannot be deleted
  if (target.kind === 5) return false

  if (state.confirmedDeletedIds[target.id]) {
    return true
  }

  const scopedKey = makeScopedDeletionKey(target.pubkey, target.id)
  if (state.pendingEventDeletions[scopedKey]) {
    return true
  }

  if (
    typeof target.kind === 'number' &&
    Array.isArray(target.tags) &&
    typeof target.created_at === 'number'
  ) {
    const coord = getEventAddressCoordinate({
      kind: target.kind,
      pubkey: target.pubkey,
      tags: target.tags,
    })
    if (coord !== null) {
      const deletedUpTo = state.addressDeletions[coord]
      if (deletedUpTo !== undefined && target.created_at <= deletedUpTo) {
        return true
      }
    }
  }

  return false
}
