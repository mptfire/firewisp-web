import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import type { Event } from 'nostr-tools/pure'
import { ArrowLeft, ExternalLink, Loader2, Maximize2, MessageSquare, Minimize2, Radio, Search, ShieldCheck, X } from 'lucide-react'
import { useT } from '../lib/i18n'
import { PROFILE_INDEXER_RELAYS } from '../lib/constants'
import { nostrPool } from '../lib/nostr/pool'
import {
  describeAddressableSource,
  extractReplyRefs,
  parseAddressableCoord,
} from '../lib/nostr/content'
import { KIND_LIVE_CHAT_MESSAGE, liveNaddrFromATag } from '../lib/nostr/nip53'
import { parseNip65RelayListEvent, type CachedRelayList } from '../lib/nostr/relayHealth'
import { evaluateNoteSpam, isFastReplyBot } from '../lib/nostr/spamFilter'
import {
  collectThreadFallbackRelays,
  getBroadSweepRelays,
  parseThreadRouteParam,
} from '../lib/nostr/threadFallback'
import { evaluateWotStatus } from '../lib/nostr/wot'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { NoteCard } from '../components/NoteCard'
import { Composer } from '../components/Composer'
import { QuickSearchBar } from '../components/QuickSearchBar'

export interface ThreadViewProps {
  rawEventId?: string
  hintRelays?: string[]
  hintAuthors?: string[]
  variant?: 'page' | 'pane'
  expanded?: boolean
  onClose?: () => void
  onOpenFullPage?: () => void
}

export function ThreadView({
  rawEventId,
  hintRelays: navHintRelays,
  hintAuthors: navHintAuthors,
  variant = 'page',
  expanded = false,
  onClose,
  onOpenFullPage,
}: ThreadViewProps) {
  const t = useT()
  const navigate = useNavigate()
  const isPane = variant === 'pane'
  const parsedParam = useMemo(() => parseThreadRouteParam(rawEventId), [rawEventId])
  const eventId = parsedParam.eventId
  const focusEvent = useNostrStore((s) => (eventId ? s.events[eventId] : undefined))
  // Live-stream chat messages (NIP-53 kind:1311) are not notes and have no note-thread history —
  // their conversation lives in the live stream chat. Detect the stream `a` tag so we can point there.
  const focusLiveChatNaddr = useMemo(
    () =>
      focusEvent && focusEvent.kind === KIND_LIVE_CHAT_MESSAGE
        ? liveNaddrFromATag(focusEvent.tags.find((t) => t[0] === 'a')?.[1])
        : null,
    [focusEvent],
  )
  const parentRef = useMemo(() => (focusEvent ? extractReplyRefs(focusEvent) : {}), [focusEvent])
  const parsedAddressable = useMemo(
    () => parseAddressableCoord(parentRef.rootAddress || parentRef.parentAddress),
    [parentRef.rootAddress, parentRef.parentAddress],
  )
  const rootEvent = useNostrStore((s) =>
    parentRef.rootId && parentRef.rootId !== parentRef.replyId && parentRef.rootId !== eventId
      ? s.events[parentRef.rootId]
      : undefined,
  )
  const parentEvent = useNostrStore((s) =>
    parentRef.replyId && parentRef.replyId !== eventId ? s.events[parentRef.replyId] : undefined,
  )
  const ingestEvent = useNostrStore((s) => s.ingestEvent)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const getCachedReplies = useNostrStore((s) => s.getCachedReplies)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const relays = useSettingsStore((s) => s.relays)
  const spamFilterEnabled = useSettingsStore((s) => s.spamFilterEnabled)
  const replyBotFilterEnabled = useSettingsStore((s) => s.replyBotFilterEnabled)
  const replyBotMaxSeconds = useSettingsStore((s) => s.replyBotMaxSeconds)
  const wotPrioritizeReplies = useSettingsStore((s) => s.wotPrioritizeReplies)
  const setWotPrioritizeReplies = useSettingsStore((s) => s.setWotPrioritizeReplies)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const nip85Enabled = useSettingsStore((s) => s.nip85Enabled)
  const nip85MinRank = useSettingsStore((s) => s.nip85MinRank)
  const wotEntries = useWotStore((s) => s.entries)
  const nip85Scores = useWotStore((s) => s.nip85Scores)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const follows = useNostrStore((s) => s.follows)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)
  const readRelays = useMemo(
    () => [...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays])].slice(0, 10),
    [relays, userReadRelays],
  )

  const [replies, setReplies] = useState<Event[]>(() =>
    eventId ? useNostrStore.getState().getCachedReplies(eventId) : [],
  )
  const [addressableRoot, setAddressableRoot] = useState<Event | null>(null)
  const [siblingComments, setSiblingComments] = useState<Event[]>([])
  const [siblingsExpanded, setSiblingsExpanded] = useState(false)
  const [loading, setLoading] = useState(true)
  const [fallbackProbing, setFallbackProbing] = useState(false)
  const [fallbackRelaysTried, setFallbackRelaysTried] = useState<string[]>([])
  const [sweeping, setSweeping] = useState(false)
  const [sweepResult, setSweepResult] = useState<{ checked: number; found: number } | null>(null)
  const focusNoteRef = useRef<HTMLDivElement | null>(null)
  const userScrolledRef = useRef(false)

  useEffect(() => {
    userScrolledRef.current = false
    if (typeof window === 'undefined') return
    const markUserScrolled = () => {
      userScrolledRef.current = true
    }
    window.addEventListener('wheel', markUserScrolled, { passive: true, once: true })
    window.addEventListener('touchmove', markUserScrolled, { passive: true, once: true })
    window.addEventListener('keydown', markUserScrolled, { passive: true, once: true })
    return () => {
      window.removeEventListener('wheel', markUserScrolled)
      window.removeEventListener('touchmove', markUserScrolled)
      window.removeEventListener('keydown', markUserScrolled)
    }
  }, [eventId])

  useEffect(() => {
    if (isPane) return
    if (!focusEvent || !(rootEvent || parentEvent) || userScrolledRef.current) return
    if (typeof requestAnimationFrame !== 'function') {
      focusNoteRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' })
      return
    }
    const rafId = requestAnimationFrame(() => {
      if (!userScrolledRef.current) {
        focusNoteRef.current?.scrollIntoView({ behavior: 'auto', block: 'start' })
      }
    })
    return () => cancelAnimationFrame(rafId)
  }, [isPane, eventId, focusEvent, rootEvent, parentEvent])

  useEffect(() => {
    if (!eventId) return
    let active = true
    setLoading(true)
    setAddressableRoot(null)
    setSiblingComments([])
    setSiblingsExpanded(false)
    setFallbackProbing(false)
    setFallbackRelaysTried([])
    setSweepResult(null)
    const cachedInitial = getCachedReplies(eventId)
    setReplies(cachedInitial)
    if (cachedInitial.length > 0) {
      void fetchProfiles([...new Set(cachedInitial.map((r) => r.pubkey))])
    }

    void (async () => {
      try {
        const [mainList, replyListLower, replyListUpper] = await Promise.all([
          nostrPool.query(readRelays, { ids: [eventId], limit: 1 }, 4000),
          nostrPool.query(readRelays, { kinds: [1, 1111], '#e': [eventId], limit: 80 }, 4500),
          nostrPool.query(readRelays, { kinds: [1111], '#E': [eventId], limit: 40 }, 4000),
        ])
        if (!active) return
        const replyList = [...replyListLower, ...replyListUpper]
        for (const ev of mainList) ingestEvent(ev)
        for (const ev of replyList) ingestEvent(ev)

        const cachedAfterIngest = getCachedReplies(eventId)
        const authors = new Set<string>()
        const allIds = new Set<string>([eventId])
        for (const ev of [...mainList, ...cachedInitial, ...cachedAfterIngest, ...replyList]) {
          authors.add(ev.pubkey)
          allIds.add(ev.id)
        }

        // Fetch root + parent if this note is itself a reply
        let main = mainList[0] || useNostrStore.getState().events[eventId]
        if (main) {
          const refs = extractReplyRefs(main)
          const ancestorIds = [...new Set([refs.rootId, refs.replyId].filter(
            (x): x is string => Boolean(x && x !== eventId),
          ))]
          if (ancestorIds.length > 0) {
            const parents = await nostrPool.query(readRelays, { ids: ancestorIds }, 3000)
            if (!active) return
            for (const p of parents) {
              ingestEvent(p)
              authors.add(p.pubkey)
              allIds.add(p.id)
            }
          }
        }

        const storeEvents = useNostrStore.getState().events
        const missingIds: string[] = []
        if (!storeEvents[eventId]) {
          missingIds.push(eventId)
        }
        if (main) {
          const refs = extractReplyRefs(main)
          for (const ancId of [refs.rootId, refs.replyId]) {
            if (ancId && ancId !== eventId && !storeEvents[ancId] && !missingIds.includes(ancId)) {
              missingIds.push(ancId)
            }
          }
        }

        // Automatic outbox fallback (NIP-10 e-tag hints + author kind:10002 write relays + nevent1 hints),
        // skipped when strictRelayOnly is enabled.
        if (active && missingIds.length > 0 && !strictRelayOnly) {
          setFallbackProbing(true)
          try {
            const sourceEvents = [...(main ? [main] : []), ...cachedInitial, ...cachedAfterIngest, ...replyList]
            const relayListsMap: Record<string, CachedRelayList> = {
              ...useNostrStore.getState().relayLists,
            }
            let plan = collectThreadFallbackRelays({
              targetIds: missingIds,
              alreadyQueriedRelays: readRelays,
              strictRelayOnly,
              neventRelays: parsedParam.neventRelays,
              neventAuthor: parsedParam.neventAuthor,
              navHintRelays,
              navHintAuthors,
              sourceEvents,
              relayLists: relayListsMap,
            })

            if (plan.relays.length < 3 && plan.missingRelayListAuthors.length > 0) {
              const nip65Events = await nostrPool.query(
                [...PROFILE_INDEXER_RELAYS],
                {
                  kinds: [10002],
                  authors: plan.missingRelayListAuthors,
                  limit: plan.missingRelayListAuthors.length * 2,
                },
                2000,
              )
              if (!active) return
              const fetchedAt = Date.now()
              for (const ev of nip65Events) {
                const parsed = parseNip65RelayListEvent(ev, fetchedAt)
                if (!parsed) continue
                const prev = relayListsMap[parsed.pubkey]
                if (!prev || parsed.created_at > prev.created_at) {
                  relayListsMap[parsed.pubkey] = parsed
                }
              }
              plan = collectThreadFallbackRelays({
                targetIds: missingIds,
                alreadyQueriedRelays: readRelays,
                strictRelayOnly,
                neventRelays: parsedParam.neventRelays,
                neventAuthor: parsedParam.neventAuthor,
                navHintRelays,
                navHintAuthors,
                sourceEvents,
                relayLists: relayListsMap,
              })
            }

            if (active && plan.relays.length > 0) {
              setFallbackRelaysTried(plan.relays)
              const recovered = await nostrPool.query(
                plan.relays,
                { ids: missingIds, limit: missingIds.length },
                3500,
              )
              if (!active) return
              for (const ev of recovered) {
                ingestEvent(ev)
                authors.add(ev.pubkey)
                allIds.add(ev.id)
              }
              main = main || useNostrStore.getState().events[eventId]
              if (main) {
                const refs = extractReplyRefs(main)
                const afterEvents = useNostrStore.getState().events
                const stillMissingAncestors = [...new Set(
                  [refs.rootId, refs.replyId].filter(
                    (x): x is string => Boolean(x && x !== eventId && !afterEvents[x]),
                  ),
                )]
                if (stillMissingAncestors.length > 0) {
                  const ancRelays = [...new Set([...readRelays, ...plan.relays])].slice(0, 8)
                  const ancFound = await nostrPool.query(ancRelays, { ids: stillMissingAncestors }, 3000)
                  if (!active) return
                  for (const ev of ancFound) {
                    ingestEvent(ev)
                    authors.add(ev.pubkey)
                    allIds.add(ev.id)
                  }
                }
              }
            }
          } finally {
            if (active) setFallbackProbing(false)
          }
        }

        // Fetch addressable root + sibling NIP-22 comments when the focused note targets an `A`/`a` coordinate
        // (e.g. Zapstore kind:32267 app review, NIP-23 kind:30023 article, NIP-53 kind:30311 stream, Napplet).
        const resolvedMain = main || useNostrStore.getState().events[eventId]
        if (active && resolvedMain) {
          const mainRefs = extractReplyRefs(resolvedMain)
          const addr = parseAddressableCoord(mainRefs.rootAddress || mainRefs.parentAddress)
          if (addr) {
            const addrRelays =
              addr.kind === 32267 && !strictRelayOnly
                ? [...new Set([...readRelays, 'wss://relay.zapstore.dev'])].slice(0, 12)
                : readRelays
            const [addrRoots, addrSiblings] = await Promise.all([
              nostrPool.query(
                addrRelays,
                { kinds: [addr.kind], authors: [addr.pubkey], '#d': [addr.dTag], limit: 2 },
                3500,
              ),
              nostrPool.query(
                addrRelays,
                { kinds: [1111], '#A': [addr.raw], limit: 40 },
                4000,
              ),
            ])
            if (active) {
              if (addrRoots.length > 0) {
                addrRoots.sort((a, b) => b.created_at - a.created_at)
                setAddressableRoot(addrRoots[0])
                authors.add(addrRoots[0].pubkey)
              }
              const byId = new Map<string, Event>()
              for (const sib of addrSiblings) {
                if (sib.id === eventId) continue
                ingestEvent(sib)
                authors.add(sib.pubkey)
                byId.set(sib.id, sib)
              }
              setSiblingComments(
                [...byId.values()].sort((a, b) => b.created_at - a.created_at),
              )
            }
          }
        }

        void fetchProfiles([...authors])
        setReplies((prev) => {
          const byId = new Map<string, Event>()
          for (const ev of prev) {
            if (
              ev.id !== eventId &&
              ev.tags.some((t) => (t[0] === 'e' || t[0] === 'E') && t[1] === eventId)
            ) {
              byId.set(ev.id, ev)
            }
          }
          for (const ev of cachedAfterIngest) {
            if (ev.id !== eventId) byId.set(ev.id, ev)
          }
          for (const ev of replyList) {
            if (ev.id !== eventId) byId.set(ev.id, ev)
          }
          return [...byId.values()].sort((a, b) => a.created_at - b.created_at)
        })

        // Load reactions, reposts & zaps for the thread so counters populate
        void nostrPool
          .query(
            readRelays,
            { kinds: [5, 6, 7, 9735], '#e': [...allIds].slice(0, 40), limit: 250 },
            3500,
          )
          .then((meta) => {
            if (!active) return
            for (const m of meta) ingestEvent(m)
          })
      } finally {
        if (active) {
          setLoading(false)
          setFallbackProbing(false)
        }
      }
    })()

    return () => {
      active = false
    }
  }, [
    eventId,
    readRelays,
    strictRelayOnly,
    parsedParam.neventRelays,
    parsedParam.neventAuthor,
    navHintRelays,
    navHintAuthors,
    getCachedReplies,
    fetchProfiles,
    ingestEvent,
  ])

  const handleBroadRelaySweep = useCallback(async () => {
    if (!eventId || sweeping) return
    const targetIds: string[] = []
    if (!focusEvent) targetIds.push(eventId)
    if (parentRef.rootId && parentRef.rootId !== eventId && !rootEvent && parentRef.rootId !== parentRef.replyId) {
      targetIds.push(parentRef.rootId)
    }
    if (parentRef.replyId && parentRef.replyId !== eventId && !parentEvent && !targetIds.includes(parentRef.replyId)) {
      targetIds.push(parentRef.replyId)
    }
    const sweepRelays = getBroadSweepRelays([...readRelays, ...fallbackRelaysTried])
    if (targetIds.length === 0 || sweepRelays.length === 0) {
      setSweepResult({ checked: sweepRelays.length, found: 0 })
      return
    }

    setSweeping(true)
    setSweepResult(null)
    try {
      const [foundNotes, foundReplies] = await Promise.all([
        nostrPool.query(sweepRelays, { ids: targetIds, limit: targetIds.length }, 5000),
        !focusEvent
          ? nostrPool.query(sweepRelays, { kinds: [1, 1111], '#e': [eventId], limit: 60 }, 4500)
          : Promise.resolve([] as Event[]),
      ])
      const allFound = [...foundNotes, ...foundReplies]
      for (const ev of allFound) ingestEvent(ev)
      if (allFound.length > 0) {
        void fetchProfiles([...new Set(allFound.map((e) => e.pubkey))])
      }
      if (foundReplies.length > 0) {
        setReplies((prev) => {
          const byId = new Map<string, Event>()
          for (const ev of prev) byId.set(ev.id, ev)
          for (const ev of foundReplies) {
            if (ev.id !== eventId) byId.set(ev.id, ev)
          }
          return [...byId.values()].sort((a, b) => a.created_at - b.created_at)
        })
      }

      const recoveredMain = useNostrStore.getState().events[eventId]
      if (recoveredMain) {
        const refs = extractReplyRefs(recoveredMain)
        const nowEvents = useNostrStore.getState().events
        const ancIds = [...new Set(
          [refs.rootId, refs.replyId].filter(
            (x): x is string => Boolean(x && x !== eventId && !nowEvents[x]),
          ),
        )]
        if (ancIds.length > 0) {
          const ancFound = await nostrPool.query(
            [...new Set([...readRelays, ...sweepRelays])].slice(0, 8),
            { ids: ancIds },
            3000,
          )
          for (const ev of ancFound) ingestEvent(ev)
          if (ancFound.length > 0) {
            void fetchProfiles([...new Set(ancFound.map((e) => e.pubkey))])
          }
        }
      }

      setSweepResult({ checked: sweepRelays.length, found: foundNotes.length })
    } finally {
      setSweeping(false)
    }
  }, [
    eventId,
    sweeping,
    focusEvent,
    parentRef.rootId,
    parentRef.replyId,
    rootEvent,
    parentEvent,
    readRelays,
    fallbackRelaysTried,
    ingestEvent,
    fetchProfiles,
  ])

  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])

  const visibleReplies = useMemo(() => {
    const eventsMap = useNostrStore.getState().events
    const filtered = replies.filter((r) => {
      if (isEventDeleted(r) || isEventMuted(r)) return false
      const refs = extractReplyRefs(r)
      const directParentId = refs.replyId || refs.rootId
      const parentCreatedAt =
        (directParentId ? eventsMap[directParentId]?.created_at : undefined) ??
        focusEvent?.created_at
      if (
        spamFilterEnabled &&
        evaluateNoteSpam(r, {
          myPubkey,
          follows: followSet,
          parentCreatedAt,
          replyBotMaxSeconds: replyBotFilterEnabled ? replyBotMaxSeconds : 0,
        }).isSpam
      ) {
        return false
      }
      if (
        !spamFilterEnabled &&
        replyBotFilterEnabled &&
        replyBotMaxSeconds > 0 &&
        isFastReplyBot(r, parentCreatedAt, {
          myPubkey,
          follows: followSet,
          maxSeconds: replyBotMaxSeconds,
        })
      ) {
        return false
      }
      return true
    })
    if (!wotPrioritizeReplies || !myPubkey) return filtered
    const tierOf = (pk: string) => {
      const st = evaluateWotStatus({
        targetPubkey: pk,
        myPubkey,
        followsSet: followSet,
        entries: wotEntries,
        minVouches: wotMinVouches,
        nip85Scores: nip85Enabled ? nip85Scores : undefined,
        nip85MinRank,
      })
      if (st.hop === 0 || st.hop === 1) return 2
      if (st.trusted) return 1
      return 0
    }
    return [...filtered].sort((a, b) => tierOf(b.pubkey) - tierOf(a.pubkey) || a.created_at - b.created_at)
  }, [
    replies,
    isEventDeleted,
    isEventMuted,
    deletedByAuthor,
    mutedPubkeys,
    mutedHashtags,
    mutedWords,
    privateMutedPubkeys,
    privateMutedHashtags,
    privateMutedWords,
    spamFilterEnabled,
    replyBotFilterEnabled,
    replyBotMaxSeconds,
    focusEvent?.created_at,
    wotPrioritizeReplies,
    wotEntries,
    wotMinVouches,
    nip85Enabled,
    nip85Scores,
    nip85MinRank,
    myPubkey,
    followSet,
  ])

  const addressableContext = useMemo(
    () => (focusEvent ? describeAddressableSource(parentRef, addressableRoot) : null),
    [focusEvent, parentRef, addressableRoot],
  )

  const visibleSiblingComments = useMemo(
    () => siblingComments.filter((c) => !isEventDeleted(c) && !isEventMuted(c)),
    [
      siblingComments,
      isEventDeleted,
      isEventMuted,
      deletedByAuthor,
      mutedPubkeys,
      mutedHashtags,
      mutedWords,
      privateMutedPubkeys,
      privateMutedHashtags,
      privateMutedWords,
    ],
  )

  return (
    <div data-testid={isPane ? 'pane3-thread-view' : undefined}>
      <div
        className={`sticky ${
          isPane ? 'top-0' : 'top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0'
        } z-20 bg-fw-surface-0/95 backdrop-blur-md border-b border-fw-outline-variant`}
      >
        <div className="px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            {!isPane && (
              <button
                onClick={() => navigate(-1)}
                className="p-1.5 rounded-lg hover:bg-fw-surface-3 text-fw-text-secondary cursor-pointer"
                aria-label={t('btn.back')}
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
            )}
            <h1 className="font-bold text-sm sm:text-base truncate">Thread</h1>
            {(loading || fallbackProbing) && (
              <span className="text-[10px] font-semibold text-fw-accent-text uppercase tracking-wider">
                Syncing
              </span>
            )}
          </div>
          {isPane ? (
            <div className="flex items-center gap-1 shrink-0">
              {onOpenFullPage && (
                <button
                  type="button"
                  onClick={onOpenFullPage}
                  data-testid="pane3-toggle-full"
                  title={expanded ? 'Return to 3-pane split view' : 'Expand thread across panes 2 & 3'}
                  aria-label={expanded ? 'Return to split view' : 'Expand to full thread view'}
                  className="px-2 py-1 text-[11px] font-semibold text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2 inline-flex items-center gap-1 transition cursor-pointer"
                >
                  {expanded ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
                  <span>{expanded ? 'Split' : 'Full'}</span>
                </button>
              )}
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  title="Close thread and return to Trending (Esc)"
                  aria-label="Close thread pane"
                  data-testid="pane3-close-thread"
                  className="p-1.5 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : (
            <div className="hidden md:block w-[320px] xl:w-[360px] shrink-0">
              <QuickSearchBar />
            </div>
          )}
        </div>
        {(loading || fallbackProbing) && <div className="fw-live-progress" aria-hidden="true" />}
      </div>

      {focusLiveChatNaddr && (
        <div
          data-testid="thread-live-chat-notice"
          className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2 flex-wrap text-xs text-fw-text-secondary"
        >
          <span>This is a live-stream chat message — its conversation is in the stream chat.</span>
          <Link
            to={`/live/${focusLiveChatNaddr}`}
            className="px-2.5 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary font-semibold"
          >
            Open live stream chat
          </Link>
        </div>
      )}

      {!focusLiveChatNaddr && addressableContext && (
        <div
          data-testid="thread-source-context"
          className="px-4 py-3 border-b border-fw-outline-variant bg-fw-surface-1/90 flex items-start justify-between gap-3 flex-wrap text-xs"
        >
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <MessageSquare className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
              <span className="text-[10px] font-semibold uppercase tracking-wider text-fw-accent-text">
                {addressableContext.kindLabel}
              </span>
              {addressableContext.version && (
                <span className="px-1.5 py-0.5 bg-fw-surface-2 text-[10px] font-mono text-fw-text-secondary">
                  v{addressableContext.version.replace(/^v/i, '')}
                </span>
              )}
            </div>
            <div className="font-semibold text-sm text-fw-text break-words">
              {addressableContext.title}
            </div>
            {addressableContext.subtitle && (
              <p className="text-xs text-fw-muted line-clamp-2 break-words">
                {addressableContext.subtitle}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {addressableContext.internalLink && addressableContext.internalLinkLabel && (
              <Link
                to={addressableContext.internalLink}
                className="px-2.5 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary font-semibold transition"
              >
                {addressableContext.internalLinkLabel}
              </Link>
            )}
            {addressableContext.externalUrl && addressableContext.externalUrlLabel && (
              <a
                href={addressableContext.externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-accent-text font-semibold inline-flex items-center gap-1 transition"
              >
                <span>{addressableContext.externalUrlLabel}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {rootEvent && (
        <div className="opacity-75 border-l-2 border-fw-primary/40 ml-4">
          <NoteCard event={rootEvent} />
        </div>
      )}

      {parentEvent && (
        <div className="opacity-85 border-l-2 border-fw-primary/60 ml-4">
          <NoteCard event={parentEvent} />
        </div>
      )}

      {focusEvent ? (
        <>
          {((parentRef.rootId &&
            parentRef.rootId !== eventId &&
            parentRef.rootId !== parentRef.replyId &&
            !rootEvent) ||
            (parentRef.replyId && parentRef.replyId !== eventId && !parentEvent)) &&
            !loading &&
            !fallbackProbing && (
              <div className="px-4 py-2 border-b border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2 text-xs text-fw-muted flex-wrap">
                <span>
                  {sweepResult && sweepResult.found === 0
                    ? `Checked ${sweepResult.checked} more relays — parent note not found.`
                    : 'Parent note not found on your relays.'}
                </span>
                <button
                  type="button"
                  disabled={sweeping}
                  onClick={() => void handleBroadRelaySweep()}
                  className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-fw-accent-text font-medium inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  {sweeping ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Search className="w-3 h-3" />
                  )}
                  Search across more relays
                </button>
              </div>
            )}
          <div
            ref={focusNoteRef}
            data-focus-note={eventId}
            className="bg-fw-primary-container/45 border-l-2 border-l-fw-primary scroll-mt-20"
          >
            <NoteCard event={focusEvent} hideParentPreview={Boolean(parentEvent || rootEvent)} />
          </div>
          <Composer
            replyTo={focusEvent}
            placeholder={t('compose.reply_placeholder')}
            compact
            onPublished={(ev) =>
              setReplies((prev) =>
                prev.some((r) => r.id === ev.id)
                  ? prev
                  : [...prev, ev].sort((a, b) => a.created_at - b.created_at),
              )
            }
          />
        </>
      ) : loading || fallbackProbing ? (
        <div className="py-16 flex flex-col items-center gap-2.5 text-xs text-fw-muted">
          <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
          <span>
            {fallbackProbing ? 'Checking outbox relay hints…' : 'Loading thread…'}
          </span>
        </div>
      ) : (
        <div className="py-14 px-4 text-center space-y-3">
          <div className="text-sm text-fw-text-secondary">
            Note not found on your configured relays.
          </div>
          {strictRelayOnly && (
            <p className="text-xs text-fw-muted">
              Automatic hint-relay fallback is skipped while Strict Relay-Only mode is enabled.
            </p>
          )}
          {fallbackRelaysTried.length > 0 && (
            <p className="text-xs text-fw-muted">
              Checked {fallbackRelaysTried.length} hint{' '}
              {fallbackRelaysTried.length === 1 ? 'relay' : 'relays'}.
            </p>
          )}
          <div>
            <button
              type="button"
              disabled={sweeping}
              onClick={() => void handleBroadRelaySweep()}
              className="px-4 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 border border-fw-outline-variant text-xs font-semibold text-fw-accent-text inline-flex items-center gap-2 cursor-pointer transition"
            >
              {sweeping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Radio className="w-3.5 h-3.5" />
              )}
              {sweeping ? 'Searching more relays…' : 'Search across more relays'}
            </button>
          </div>
          {sweepResult && sweepResult.found === 0 && (
            <p className="text-xs text-fw-muted">
              Checked {sweepResult.checked} additional relays — note not found.
            </p>
          )}
        </div>
      )}

      <div className="px-4 py-2 text-xs font-semibold uppercase tracking-wider text-fw-muted border-b border-fw-outline-variant flex items-center justify-between gap-2">
        <span>{t('tab.replies')} ({visibleReplies.length})</span>
        {myPubkey && (
          <button
            type="button"
            aria-pressed={wotPrioritizeReplies}
            onClick={() => setWotPrioritizeReplies(!wotPrioritizeReplies)}
            title="Show Web of Trust replies before unknown accounts"
            className={`px-2 py-0.5 text-[10px] font-semibold normal-case tracking-normal inline-flex items-center gap-1 transition cursor-pointer ${
              wotPrioritizeReplies
                ? 'bg-emerald-500/20 text-fw-success-text'
                : 'bg-fw-surface-2/40 text-fw-muted hover:text-fw-text-secondary'
            }`}
          >
            <ShieldCheck className="w-3 h-3" />
            WoT first
          </button>
        )}
      </div>

      {visibleReplies.map((r) => (
        <NoteCard key={r.id} event={r} hideParentPreview showWotBadge />
      ))}

      {visibleSiblingComments.length > 0 && parsedAddressable && (
        <div className="border-t border-fw-outline-variant">
          <button
            type="button"
            onClick={() => setSiblingsExpanded((v) => !v)}
            className="w-full px-4 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-fw-muted hover:text-fw-text hover:bg-fw-surface-1/60 flex items-center justify-between transition cursor-pointer"
          >
            <span>
              Other comments on {addressableContext?.title || parsedAddressable.dTag} ({visibleSiblingComments.length})
            </span>
            <span className="text-[11px] font-medium normal-case text-fw-accent-text">
              {siblingsExpanded ? 'Hide' : 'Show'}
            </span>
          </button>
          {siblingsExpanded &&
            visibleSiblingComments.map((c) => (
              <NoteCard key={c.id} event={c} hideParentPreview showWotBadge />
            ))}
        </div>
      )}
    </div>
  )
}

export function ThreadPage() {
  const { eventId } = useParams<{ eventId: string }>()
  const location = useLocation()
  const navState = (location.state ?? null) as {
    hintRelays?: string[]
    hintAuthors?: string[]
  } | null
  return (
    <ThreadView
      rawEventId={eventId}
      hintRelays={navState?.hintRelays}
      hintAuthors={navState?.hintAuthors}
      variant="page"
    />
  )
}
