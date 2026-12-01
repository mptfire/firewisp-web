import { useEffect, useMemo, useRef } from 'react'
import type { FeedTab } from '../lib/store/useNostrStore'

/**
 * Deterministic order-independent hash for string arrays so re-ordered relay,
 * follow, hashtag, or WoT lists do not tear down live WebSocket subscriptions.
 */
export function hashStringSet(items: readonly string[], lowercase = true): string {
  if (items.length === 0) return '0:0'
  const set = new Set<string>()
  for (const item of items) {
    const clean = lowercase ? item.trim().toLowerCase() : item.trim()
    if (clean) set.add(clean)
  }
  const sorted = [...set].sort()
  const joined = sorted.join('\u001f')
  let hash = 2166136261
  for (let i = 0; i < joined.length; i++) {
    hash ^= joined.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return `${sorted.length}:${hash >>> 0}`
}

export function areStringSetsEqual(a: readonly string[], b: readonly string[]): boolean {
  return hashStringSet(a) === hashStringSet(b)
}

export function useStableFeedSubscription(params: {
  sessionRestored: boolean
  activeFeedTab: FeedTab
  pubkey: string | null
  followsLoaded: boolean
  follows: readonly string[]
  userReadRelays: readonly string[]
  followedHashtags: readonly string[]
  extendedAuthors: readonly string[]
  /** F2: When true on 'foryou' with populated items, background WoT updates won't tear down active sockets */
  freezeExtendedAuthors?: boolean
  outboxRoutingEnabled?: boolean
  forYouMixKey: string
  activeListSyncKey: string
  feedRefreshTick: number
  subscribeFeed: (tab: FeedTab) => () => void
}): void {
  const followsKey = useMemo(() => hashStringSet(params.follows), [params.follows])
  const relaysKey = useMemo(() => hashStringSet(params.userReadRelays), [params.userReadRelays])
  const hashtagsKey = useMemo(() => hashStringSet(params.followedHashtags), [params.followedHashtags])
  const rawExtendedKey = useMemo(
    () => hashStringSet(params.extendedAuthors),
    [params.extendedAuthors],
  )
  const latchedExtendedKeyRef = useRef(rawExtendedKey)
  if (!params.freezeExtendedAuthors || latchedExtendedKeyRef.current === '0:0') {
    latchedExtendedKeyRef.current = rawExtendedKey
  }
  const extendedKey = latchedExtendedKeyRef.current

  useEffect(() => {
    if (!params.sessionRestored) return
    return params.subscribeFeed(params.activeFeedTab)
  }, [
    params.sessionRestored,
    params.activeFeedTab,
    params.pubkey,
    params.followsLoaded,
    followsKey,
    relaysKey,
    hashtagsKey,
    extendedKey,
    params.outboxRoutingEnabled,
    params.forYouMixKey,
    params.activeListSyncKey,
    params.feedRefreshTick,
    params.subscribeFeed,
  ])
}
