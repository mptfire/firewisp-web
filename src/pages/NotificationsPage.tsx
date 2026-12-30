import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  Ban,
  Bell,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Coins,
  Heart,
  Layers,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  Quote,
  Repeat2,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Zap,
} from 'lucide-react'
import { formatRelativeTime } from '../lib/format'
import { useT } from '../lib/i18n'
import { extractEventBlockHeight, extractZapReceiptBlockHeight } from '../lib/blockClock'
import { useAuthStore } from '../lib/store/useAuthStore'
import { getBuiltinEmoteByKey, resolveReactionEmoteSrc } from '../lib/nostr/customEmotes'
import { buildEmojiMapFromRecord, extractNip30EmojiMap } from '../lib/emotes/nip30'
import { EmoteText } from '../components/emotes/EmoteText'
import { isQuoteNotification, stripTrailingQuoteUris } from '../lib/nostr/quote'
import { normalizeReactionEmoji, parseZapReceiptInfo, useNostrStore } from '../lib/store/useNostrStore'
import { extractReplyRefs } from '../lib/nostr/content'
import {
  classifyNotification,
  getNotificationActionText,
  getNotificationReactionSuffix,
} from '../lib/nostr/notificationClassifier'
import { notificationLinkTarget } from '../lib/nostr/notificationLink'
import {
  groupNotificationsByNote,
  type NotificationDisplayRow,
  type NotificationEntryForGrouping,
} from '../lib/nostr/notificationGrouping'
import {
  NOTIFICATION_CHART_TYPES,
  NOTIFICATION_TIMEFRAMES,
  bucketNotificationActivity,
  chartTypeForNotification,
  chartTypeSpec,
  formatNotificationChartValue,
  summariseNotificationActivity,
  type NotificationChartItem,
  type NotificationChartType,
  type NotificationTimeframe,
} from '../lib/nostr/notificationChart'
import { NotificationActivityChart } from '../components/NotificationActivityChart'
import { NOTIF_METRIC_ACCENTS, NotifMetricIcon } from '../components/NotifMetricIcon'
import { fmtGrainsK } from '../lib/store/useScrapStore'
import { evaluateNoteSpam, isFastReplyBot } from '../lib/nostr/spamFilter'
import { evaluateWotStatus } from '../lib/nostr/wot'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { AddToListButton } from '../components/AddToListButton'
import { Avatar } from '../components/Avatar'
import { ReactionEmote } from '../components/ReactionEmote'
import { ReplaceableListAlertBanner } from '../components/ReplaceableListAlertBanner'

export function NotificationsPage() {
  const t = useT()
  const navigate = useNavigate()
  const [selectedChartTypes, setSelectedChartTypes] = useState<NotificationChartType[]>([])
  const toggleChartType = (key: NotificationChartType) =>
    setSelectedChartTypes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    )
  const [searchParams, setSearchParams] = useSearchParams()
  const typesParam = searchParams.get('types') || ''

  // URL ?types=... (from sidebar Notifications submenu) -> selected metric filters
  useEffect(() => {
    const valid = new Set<string>(NOTIFICATION_CHART_TYPES.map((s) => s.key))
    const next: NotificationChartType[] = []
    for (const part of typesParam.split(',')) {
      const v = part.trim()
      if (v && valid.has(v) && !next.includes(v as NotificationChartType)) {
        next.push(v as NotificationChartType)
      }
    }
    setSelectedChartTypes((prev) =>
      prev.length === next.length && prev.every((v, i) => v === next[i]) ? prev : next,
    )
  }, [typesParam])

  // Selected metric filters -> URL ?types=... (replace so history is not spammed)
  useEffect(() => {
    const current = new URLSearchParams(window.location.search).get('types') || ''
    const next = selectedChartTypes.join(',')
    if (current === next) return
    setSearchParams((prev) => {
      const nextParams = new URLSearchParams(prev)
      if (next) nextParams.set('types', next)
      else nextParams.delete('types')
      return nextParams
    }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChartTypes, setSearchParams])
  const [activityTimeframe, setActivityTimeframe] = useState<NotificationTimeframe>('24h')
  const pubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const notificationIds = useNostrStore((s) => s.notificationIds)
  const notificationsLastSeenAt = useNostrStore((s) => s.notificationsLastSeenAt)
  const readNotificationIds = useNostrStore((s) => s.readNotificationIds)
  const markNotificationRead = useNostrStore((s) => s.markNotificationRead)
  const markNotificationsRead = useNostrStore((s) => s.markNotificationsRead)
  const loadingOlderNotifications = useNostrStore((s) => s.loadingOlderNotifications)
  const noMoreOlderNotifications = useNostrStore((s) => s.noMoreOlderNotifications)
  const loadOlderNotifications = useNostrStore((s) => s.loadOlderNotifications)
  const events = useNostrStore((s) => s.events)
  const profiles = useNostrStore((s) => s.profiles)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const spamFilterEnabled = useSettingsStore((s) => s.spamFilterEnabled)
  const replyBotFilterEnabled = useSettingsStore((s) => s.replyBotFilterEnabled)
  const replyBotMaxSeconds = useSettingsStore((s) => s.replyBotMaxSeconds)
  const wotFilterNotifications = useSettingsStore((s) => s.wotFilterNotifications)
  const setWotFilterNotifications = useSettingsStore((s) => s.setWotFilterNotifications)
  const notificationsGrouped = useSettingsStore((s) => s.notificationsGrouped)
  const setNotificationsGrouped = useSettingsStore((s) => s.setNotificationsGrouped)
  const notificationsExpanded = useSettingsStore((s) => s.notificationsExpanded)
  const setNotificationsExpanded = useSettingsStore((s) => s.setNotificationsExpanded)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const nip85Enabled = useSettingsStore((s) => s.nip85Enabled)
  const nip85MinRank = useSettingsStore((s) => s.nip85MinRank)
  const wotEntries = useWotStore((s) => s.entries)
  const nip85Scores = useWotStore((s) => s.nip85Scores)
  const follows = useNostrStore((s) => s.follows)
  const [loading, setLoading] = useState(() => notificationIds.length === 0)
  const [followBusy, setFollowBusy] = useState<Record<string, boolean>>({})
  const [collapsedRowKeys, setCollapsedRowKeys] = useState<Set<string>>(() => new Set())
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null)

  // Reset per-row fold overrides whenever global Grouped or Expand density switches (matches Android).
  useEffect(() => {
    setCollapsedRowKeys(new Set())
    setExpandedRowKey(null)
  }, [notificationsGrouped, notificationsExpanded])

  const isRowExpanded = (rowKey: string): boolean =>
    notificationsExpanded ? !collapsedRowKeys.has(rowKey) : expandedRowKey === rowKey

  const toggleRowExpanded = (rowKey: string) => {
    if (notificationsExpanded) {
      setCollapsedRowKeys((prev) => {
        const next = new Set(prev)
        if (next.has(rowKey)) next.delete(rowKey)
        else next.add(rowKey)
        return next
      })
    } else {
      setExpandedRowKey((prev) => (prev === rowKey ? null : rowKey))
    }
  }

  useEffect(() => {
    if (!pubkey) return
    const timer = setTimeout(() => setLoading(false), 1800)
    return () => clearTimeout(timer)
  }, [pubkey])

  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])

  const { visibleNotificationIds, wotFilteredCount } = useMemo(() => {
    const allMutedPks =
      privateMutedPubkeys.length > 0 ? [...mutedPubkeys, ...privateMutedPubkeys] : mutedPubkeys
    let wotHidden = 0
    const visible = notificationIds.filter((id) => {
      const ev = events[id]
      if (!ev || isEventDeleted(ev) || isEventMuted(ev)) return false
      const actorPk =
        ev.kind === 9735
          ? parseZapReceiptInfo(ev, pubkey ? { expectedRecipientPubkey: pubkey } : undefined).senderPubkey.toLowerCase()
          : ev.pubkey.toLowerCase()
      if (allMutedPks.includes(actorPk)) return false
      if (ev.kind === 1 || ev.kind === 1111) {
        const refs = extractReplyRefs(ev)
        const directParentId = refs.replyId || refs.rootId
        const parentCreatedAt = directParentId ? events[directParentId]?.created_at : undefined
        if (
          spamFilterEnabled &&
          evaluateNoteSpam(ev, {
            myPubkey: pubkey,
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
          isFastReplyBot(ev, parentCreatedAt, {
            myPubkey: pubkey,
            follows: followSet,
            maxSeconds: replyBotMaxSeconds,
          })
        ) {
          return false
        }
      }
      if (wotFilterNotifications && pubkey) {
        const wot = evaluateWotStatus({
          targetPubkey: actorPk,
          myPubkey: pubkey,
          followsSet: followSet,
          entries: wotEntries,
          minVouches: wotMinVouches,
          nip85Scores: nip85Enabled ? nip85Scores : undefined,
          nip85MinRank,
        })
        if (!wot.trusted) {
          wotHidden++
          return false
        }
      }
      return true
    })
    return { visibleNotificationIds: visible, wotFilteredCount: wotHidden }
  }, [
    notificationIds,
    events,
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
    wotFilterNotifications,
    wotEntries,
    wotMinVouches,
    nip85Enabled,
    nip85Scores,
    nip85MinRank,
    pubkey,
    followSet,
  ])

  useEffect(() => {
    if (visibleNotificationIds.length > 0) setLoading(false)
  }, [visibleNotificationIds.length])

  const latestNotifCreatedAt = visibleNotificationIds[0]
    ? events[visibleNotificationIds[0]]?.created_at || 0
    : 0

  const unreadCount = useMemo(() => {
    if (notificationsLastSeenAt <= 0) return 0
    let count = 0
    for (const id of visibleNotificationIds) {
      const ev = events[id]
      if (!ev) continue
      if (ev.created_at <= notificationsLastSeenAt) break
      if (readNotificationIds[id]) continue
      count++
    }
    return count
  }, [visibleNotificationIds, events, notificationsLastSeenAt, readNotificationIds])

  // Activity summary + chart data (Android parity). Classification is computed per item once here
  // and reused for the metric cells, the chart, and the list isolation filter.
  const chartNowSec = Math.floor(Date.now() / 1000)
  const chartItems = useMemo<NotificationChartItem[]>(() => {
    if (!pubkey) return []
    const out: NotificationChartItem[] = []
    for (const id of visibleNotificationIds) {
      const ev = events[id]
      if (!ev) continue
      if (ev.kind === 9735) {
        const zi = parseZapReceiptInfo(ev, { expectedRecipientPubkey: pubkey })
        if (!zi.sats || zi.sats <= 0) continue
      }
      const cls = classifyNotification(ev, { ownPubkey: pubkey, events })
      const sats =
        ev.kind === 9735
          ? parseZapReceiptInfo(ev, { expectedRecipientPubkey: pubkey }).sats || 0
          : undefined
      out.push({ id, ts: ev.created_at, type: cls.type, sats })
    }
    return out
  }, [visibleNotificationIds, events, pubkey])
  const chartTypeById = useMemo(() => {
    const map = new Map<string, NotificationChartType | null>()
    for (const it of chartItems) {
      if (it.id) map.set(it.id, chartTypeForNotification(it.type))
    }
    return map
  }, [chartItems])
  const activitySummary = useMemo(
    () => summariseNotificationActivity(chartItems, activityTimeframe, chartNowSec),
    [chartItems, activityTimeframe, chartNowSec],
  )
  const activityBucketsByType = useMemo(() => {
    const out = new Map<NotificationChartType, ReturnType<typeof bucketNotificationActivity>>()
    for (const key of selectedChartTypes) {
      out.set(
        key,
        bucketNotificationActivity(chartItems, {
          chartType: key,
          timeframe: activityTimeframe,
          nowSec: chartNowSec,
        }),
      )
    }
    return out
  }, [chartItems, selectedChartTypes, activityTimeframe, chartNowSec])
  const displayedNotificationIds = useMemo(
    () =>
      selectedChartTypes.length > 0 && pubkey
        ? visibleNotificationIds.filter((id) => {
            const t = chartTypeById.get(id)
            return t ? selectedChartTypes.includes(t) : false
          })
        : visibleNotificationIds,
    [visibleNotificationIds, selectedChartTypes, chartTypeById, pubkey],
  )

  const displayRows: NotificationDisplayRow[] = useMemo(() => {
    if (!pubkey) return []
    if (!notificationsGrouped) {
      const out: NotificationDisplayRow[] = []
      for (const id of displayedNotificationIds) {
        const ev = events[id]
        if (!ev) continue
        out.push({ kind: 'single', key: id, latestTimestamp: ev.created_at, id })
      }
      return out
    }
    const entries: NotificationEntryForGrouping[] = []
    for (const id of displayedNotificationIds) {
      const ev = events[id]
      if (!ev) continue
      const zapInfo =
        ev.kind === 9735
          ? parseZapReceiptInfo(ev, { expectedRecipientPubkey: pubkey })
          : null
      if (ev.kind === 9735 && (!zapInfo?.sats || zapInfo.sats <= 0)) continue
      const cls = classifyNotification(ev, { ownPubkey: pubkey, events })
      entries.push({
        id,
        event: ev,
        targetEventId: cls.targetEventId,
        isZapPollVote:
          ev.kind === 9735 && ev.tags.some((t) => t[0] === 'poll_option' && Boolean(t[1])),
        zapSats: zapInfo?.sats ?? 0,
        zapComment: zapInfo?.comment ?? '',
        actorPubkey: zapInfo ? zapInfo.senderPubkey : ev.pubkey,
      })
    }
    return groupNotificationsByNote(entries)
  }, [displayedNotificationIds, notificationsGrouped, events, pubkey])

  if (!pubkey) {
    return (
      <div className="p-10 text-center space-y-3">
        <Bell className="w-8 h-8 mx-auto text-fw-accent-text" />
        <h1 className="text-lg font-bold">{t('nav.notifications')}</h1>
        <p className="text-sm text-fw-muted">Sign in to see replies, likes, reposts, and zaps.</p>
        <button
          onClick={openAuthModal}
          className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-sm font-semibold cursor-pointer"
        >
          {t('auth.log_in')}
        </button>
      </div>
    )
  }

  return (
    <div>
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/90 backdrop-blur-md border-b border-fw-outline-variant px-4 py-3.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h1 className="font-bold text-base">{t('nav.notifications')}</h1>
          {unreadCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-fw-success-text text-[10px] font-bold tabular-nums leading-none">
              {unreadCount} unread
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <div
            role="group"
            aria-label="Activity timeframe"
            className="inline-flex items-center gap-0.5 text-[10px] font-semibold"
          >
            {NOTIFICATION_TIMEFRAMES.map((tf) => (
              <button
                key={tf.key}
                type="button"
                aria-pressed={activityTimeframe === tf.key}
                onClick={() => setActivityTimeframe(tf.key)}
                data-testid={`notif-timeframe-${tf.key}`}
                className={`px-2 py-1 rounded-md transition cursor-pointer ${
                  activityTimeframe === tf.key
                    ? 'bg-fw-primary text-fw-on-primary'
                    : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
                }`}
              >
                {tf.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-pressed={wotFilterNotifications}
            onClick={() => setWotFilterNotifications(!wotFilterNotifications)}
            title="Show only notifications from accounts inside your Web of Trust"
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              wotFilterNotifications
                ? 'bg-emerald-500/20 text-fw-success-text'
                : 'text-fw-muted hover:bg-fw-surface-2 hover:text-fw-text'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>WoT only</span>
            {wotFilteredCount > 0 && (
              <span className="text-[10px] opacity-80 tabular-nums">({wotFilteredCount} hid)</span>
            )}
          </button>
          <button
            type="button"
            aria-pressed={notificationsGrouped}
            onClick={() => setNotificationsGrouped(!notificationsGrouped)}
            data-testid="notif-toggle-grouped"
            title={
              notificationsGrouped
                ? 'Grouped by note (zaps, reposts, reactions combined) — click to ungroup'
                : 'Group zaps, reposts, and reactions by note'
            }
            className={`relative px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              notificationsGrouped
                ? 'bg-fw-primary/20 text-fw-accent-text'
                : 'text-fw-muted hover:bg-fw-surface-2 hover:text-fw-text'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Grouped</span>
            {notificationsGrouped && (
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
              />
            )}
          </button>
          <button
            type="button"
            aria-pressed={notificationsExpanded}
            onClick={() => setNotificationsExpanded(!notificationsExpanded)}
            data-testid="notif-toggle-expand"
            title={
              notificationsExpanded
                ? 'Expanded notifications (full note details inline) — click for compact view'
                : 'Expand all notifications to show full note text and referenced notes inline'
            }
            className={`px-2.5 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer ${
              notificationsExpanded
                ? 'bg-fw-primary/20 text-fw-accent-text'
                : 'text-fw-muted hover:bg-fw-surface-2 hover:text-fw-text'
            }`}
          >
            {notificationsExpanded ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
            <span>{notificationsExpanded ? 'Expanded' : 'Expand'}</span>
          </button>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => markNotificationsRead(pubkey, latestNotifCreatedAt)}
              className="px-2.5 py-1 rounded-lg bg-fw-surface-1/70 hover:bg-fw-surface-2 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text flex items-center gap-1.5 transition cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5 text-fw-success-text" />
              Mark all read
            </button>
          )}
        </div>
      </div>

      <ReplaceableListAlertBanner />

      {visibleNotificationIds.length > 0 && (
        <div
          data-testid="notif-summary-bar"
          className="px-4 pt-3 pb-2 border-b border-fw-outline-variant/60"
        >
          <div className="flex flex-wrap items-center gap-1.5">
          </div>
          <div className="grid grid-cols-7 gap-1 mt-1.5">
            {NOTIFICATION_CHART_TYPES.map((spec) => {
              const summary = activitySummary[spec.key]
              const active = selectedChartTypes.includes(spec.key)
              const accent = NOTIF_METRIC_ACCENTS[spec.key]
              const value =
                spec.key === 'zaps'
                  ? formatNotificationChartValue(summary.sats, 'sats')
                  : String(summary.count)
              return (
                <button
                  key={spec.key}
                  type="button"
                  aria-pressed={active}
                  aria-label={`${spec.label}: ${value}. ${active ? 'Selected — click to remove' : 'Click to add to the filter'}`}
                  data-testid={`notif-metric-${spec.key}`}
                  onClick={() => toggleChartType(spec.key)}
                  title={`${spec.label} (${value}) — click to ${active ? 'remove from' : 'add to'} the filter`}
                  className={`w-full inline-flex flex-col items-center justify-center gap-0.5 px-1 py-1.5 rounded-lg transition cursor-pointer ${
                    active ? '' : 'hover:bg-fw-surface-2'
                  }`}
                  style={
                    active
                      ? { backgroundColor: `${accent}24` }
                      : undefined
                  }
                >
                  <NotifMetricIcon
                    type={spec.key}
                    className={`w-7 h-7 shrink-0 transition ${active ? '' : 'grayscale opacity-40'}`}
                  />
                  <span
                    className={`mt-0.5 text-[10px] font-bold tabular-nums leading-none ${
                      active ? '' : 'text-fw-muted'
                    }`}
                    style={{ color: active ? accent : undefined }}
                  >
                    {value}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {selectedChartTypes.length > 0 && (
        <NotificationActivityChart
          timeframe={activityTimeframe}
          series={selectedChartTypes
            .map((key) => {
              const buckets = activityBucketsByType.get(key)
              return buckets ? { chartType: key, buckets } : null
            })
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null)}
          onToggleSeries={toggleChartType}
          onClose={() => setSelectedChartTypes([])}
        />
      )}

      {loading && visibleNotificationIds.length === 0 ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
        </div>
      ) : displayedNotificationIds.length === 0 ? (
        <div className="p-12 text-center space-y-3">
          <div className="text-sm text-fw-muted">
            {selectedChartTypes.length > 0
              ? `No ${selectedChartTypes.map((k) => chartTypeSpec(k).label.toLowerCase()).join(' / ')} notifications in this view.`
              : 'No notifications yet.'}
          </div>
          {notificationIds.length > 0 && !noMoreOlderNotifications && (
            <button
              type="button"
              disabled={loadingOlderNotifications}
              onClick={() => void loadOlderNotifications(pubkey)}
              className="px-4 py-2 rounded-xl bg-fw-surface-2/70 hover:bg-fw-surface-2 text-xs font-medium text-fw-text-secondary disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer transition"
            >
              {loadingOlderNotifications && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
              {loadingOlderNotifications ? 'Loading older…' : 'Load more notifications'}
            </button>
          )}
        </div>
      ) : (
        <>
          {displayRows.map((row) => {
          if (row.kind === 'grouped') {
            const expanded = isRowExpanded(row.key)
            const refEvent = events[row.referencedEventId]
            const refAuthor = refEvent ? profiles[refEvent.pubkey] : undefined
            const refAuthorName =
              refAuthor?.display_name ||
              refAuthor?.name ||
              (refEvent ? `${refEvent.pubkey.slice(0, 10)}…` : '')
            const hasUnread = row.eventIds.some((eid) => {
              const e = events[eid]
              return Boolean(
                e &&
                  notificationsLastSeenAt > 0 &&
                  e.created_at > notificationsLastSeenAt &&
                  !readNotificationIds[e.id],
              )
            })
            const markGroupRead = () => {
              for (const eid of row.eventIds) {
                const e = events[eid]
                if (
                  e &&
                  notificationsLastSeenAt > 0 &&
                  e.created_at > notificationsLastSeenAt &&
                  !readNotificationIds[e.id]
                ) {
                  markNotificationRead(pubkey, e.id)
                }
              }
            }
            const MAX_GROUPED_AVATARS = 6
            const distinctReposters = row.reposts.filter(
              (item, idx, arr) =>
                arr.findIndex((x) => x.actorPubkey.toLowerCase() === item.actorPubkey.toLowerCase()) ===
                idx,
            )
            const distinctReactors = row.reactions.filter(
              (item, idx, arr) =>
                arr.findIndex((x) => x.actorPubkey.toLowerCase() === item.actorPubkey.toLowerCase()) ===
                idx,
            )
            const noteLink = `/note/${row.referencedEventId}`
            return (
              <div
                key={row.key}
                data-testid={`notif-grouped-row-${row.referencedEventId}`}
                className={`px-4 py-3 border-b border-fw-outline-variant hover:bg-fw-surface-2/50 transition ${
                  hasUnread ? 'bg-fw-primary-container/65 border-l-2 border-l-fw-primary' : ''
                }`}
              >
                <div
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest('a,button')) return
                    toggleRowExpanded(row.key)
                  }}
                  className="space-y-2 cursor-pointer"
                >
                  {/* Header counts + timestamp + fold chevron */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-3 flex-wrap min-w-0">
                      {row.zaps.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-fw-zap-text tabular-nums">
                          <Zap className="w-3.5 h-3.5" />
                          {formatNotificationChartValue(row.totalZapSats, 'sats')} sats ({row.zaps.length})
                        </span>
                      )}
                      {row.reposts.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-fw-success-text tabular-nums">
                          <Repeat2 className="w-3.5 h-3.5" />
                          {row.reposts.length}
                        </span>
                      )}
                      {row.reactions.length > 0 && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-fw-liked-text tabular-nums">
                          <Heart className="w-3.5 h-3.5" />
                          {row.reactions.length}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link
                        to={noteLink}
                        onClick={markGroupRead}
                        className="text-[11px] text-fw-muted hover:text-fw-text transition"
                      >
                        {formatRelativeTime(row.latestTimestamp, {
                          dateFormatOptions: { month: 'short', day: 'numeric' },
                        })}
                      </Link>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          toggleRowExpanded(row.key)
                        }}
                        aria-expanded={expanded}
                        aria-label={expanded ? 'Collapse grouped notification' : 'Expand grouped notification'}
                        className="p-1 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
                      >
                        {expanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Zappers strip with individual sat chips */}
                  {row.zaps.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {row.zaps.slice(0, MAX_GROUPED_AVATARS).map((z) => {
                        const zp = profiles[z.actorPubkey]
                        const zName = zp?.display_name || zp?.name || `${z.actorPubkey.slice(0, 8)}…`
                        return (
                          <Link
                            key={z.id}
                            to={`/p/${z.actorPubkey}`}
                            onClick={(e) => e.stopPropagation()}
                            title={`${zName} · ${z.zapSats.toLocaleString()} sats`}
                            className="inline-flex items-center gap-1 pl-0.5 pr-2 py-0.5 rounded-full bg-fw-zap/15 hover:bg-fw-zap/25 transition"
                          >
                            <Avatar src={zp?.picture} pubkey={z.actorPubkey} name={zName} size="xs" />
                            <span className="text-[11px] font-semibold text-fw-zap-text tabular-nums">
                              {formatNotificationChartValue(z.zapSats, 'sats')}
                            </span>
                          </Link>
                        )
                      })}
                      {row.zaps.length > MAX_GROUPED_AVATARS && (
                        <span className="text-[11px] text-fw-muted tabular-nums">
                          +{row.zaps.length - MAX_GROUPED_AVATARS}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Reposters avatar strip */}
                  {distinctReposters.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Repeat2 className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
                      {distinctReposters.slice(0, MAX_GROUPED_AVATARS).map((r) => {
                        const rp = profiles[r.actorPubkey]
                        const rName = rp?.display_name || rp?.name || `${r.actorPubkey.slice(0, 8)}…`
                        return (
                          <Link
                            key={r.id}
                            to={`/p/${r.actorPubkey}`}
                            onClick={(e) => e.stopPropagation()}
                            title={`Reposted by ${rName}`}
                            className="rounded-full hover:opacity-85 transition-opacity"
                          >
                            <Avatar src={rp?.picture} pubkey={r.actorPubkey} name={rName} size="xs" />
                          </Link>
                        )
                      })}
                      {distinctReposters.length > MAX_GROUPED_AVATARS && (
                        <span className="text-[11px] text-fw-muted tabular-nums">
                          +{distinctReposters.length - MAX_GROUPED_AVATARS}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Reactors avatar strip */}
                  {distinctReactors.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Heart className="w-3.5 h-3.5 text-fw-liked-text shrink-0" />
                      {distinctReactors.slice(0, MAX_GROUPED_AVATARS).map((r) => {
                        const rp = profiles[r.actorPubkey]
                        const rName = rp?.display_name || rp?.name || `${r.actorPubkey.slice(0, 8)}…`
                        return (
                          <Link
                            key={r.id}
                            to={`/p/${r.actorPubkey}`}
                            onClick={(e) => e.stopPropagation()}
                            title={`Reacted by ${rName}`}
                            className="rounded-full hover:opacity-85 transition-opacity"
                          >
                            <Avatar src={rp?.picture} pubkey={r.actorPubkey} name={rName} size="xs" />
                          </Link>
                        )
                      })}
                      {distinctReactors.length > MAX_GROUPED_AVATARS && (
                        <span className="text-[11px] text-fw-muted tabular-nums">
                          +{distinctReactors.length - MAX_GROUPED_AVATARS}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Collapsed compact preview */}
                  {!expanded && refEvent?.content && (
                    <Link
                      to={noteLink}
                      onClick={(e) => {
                        e.stopPropagation()
                        markGroupRead()
                      }}
                      className="block text-xs text-fw-text-secondary truncate hover:text-fw-text transition"
                    >
                      <EmoteText
                        text={refEvent.content}
                        emojiMap={extractNip30EmojiMap(refEvent.tags)}
                      />
                    </Link>
                  )}
                </div>

                {/* Expanded detail: referenced note + full zapper breakdown */}
                {expanded && (
                  <div className="mt-2.5 space-y-2">
                    <Link
                      to={noteLink}
                      onClick={markGroupRead}
                      className="block rounded-lg bg-fw-surface-1/80 hover:bg-fw-surface-2/80 px-3 py-2 transition"
                    >
                      {refEvent ? (
                        <>
                          {refAuthorName && (
                            <div className="text-[11px] font-semibold text-fw-muted mb-0.5">
                              {refAuthorName}
                            </div>
                          )}
                          <div className="text-xs text-fw-text whitespace-pre-wrap break-words">
                            <EmoteText
                              text={refEvent.content}
                              emojiMap={extractNip30EmojiMap(refEvent.tags)}
                            />
                          </div>
                        </>
                      ) : (
                        <div className="text-xs text-fw-muted">Open referenced note →</div>
                      )}
                    </Link>
                    {row.zaps.length > 0 && (
                      <div className="pl-2 space-y-1.5">
                        {row.zaps.map((z) => {
                          const zp = profiles[z.actorPubkey]
                          const zName =
                            zp?.display_name || zp?.name || `${z.actorPubkey.slice(0, 10)}…`
                          return (
                            <Link
                              key={z.id}
                              to={`/p/${z.actorPubkey}`}
                              className="flex items-center gap-2 text-xs hover:bg-fw-surface-2/60 rounded-md px-1.5 py-0.5 transition"
                            >
                              <Avatar src={zp?.picture} pubkey={z.actorPubkey} name={zName} size="xs" />
                              <span className="font-medium text-fw-text truncate">{zName}</span>
                              <span className="font-semibold text-fw-zap-text tabular-nums shrink-0">
                                {z.zapSats.toLocaleString()} sats
                              </span>
                              {z.zapComment && (
                                <span className="text-fw-text-secondary truncate">
                                  “{z.zapComment}”
                                </span>
                              )}
                            </Link>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          }

          const id = row.id
          const ev = events[id]
          if (!ev) return null
          // Defensive: invalid/unsettled receipts are dropped at ingest; skip any stragglers.
          if (ev.kind === 9735) {
            const zi = parseZapReceiptInfo(ev, pubkey ? { expectedRecipientPubkey: pubkey } : undefined)
            if (!zi.sats || zi.sats <= 0) return null
          }
          const zapInfo =
            ev.kind === 9735
              ? parseZapReceiptInfo(ev, pubkey ? { expectedRecipientPubkey: pubkey } : undefined)
              : null
          const actorPubkey = zapInfo ? zapInfo.senderPubkey : ev.pubkey
          const p = profiles[actorPubkey]
          const name = p?.display_name || p?.name || `${actorPubkey.slice(0, 10)}…`
          const cls = classifyNotification(ev, { ownPubkey: pubkey, events })
          const linkTarget = notificationLinkTarget(ev, cls, events, actorPubkey)
          const singleExpanded = isRowExpanded(row.key)
          const targetEvent = cls.targetEventId ? events[cls.targetEventId] : undefined
          const targetAuthor = targetEvent ? profiles[targetEvent.pubkey] : undefined
          const targetAuthorName =
            targetAuthor?.display_name ||
            targetAuthor?.name ||
            (targetEvent ? `${targetEvent.pubkey.slice(0, 10)}…` : '')

          const quoteInfo = isQuoteNotification(ev, pubkey, events)
          const Icon =
            ev.kind === 7
              ? Heart
              : ev.kind === 6 || ev.kind === 16
                ? Repeat2
                : ev.kind === 9735
                  ? Zap
                  : ev.kind === 9323
                    ? Coins
                    : quoteInfo.isQuote
                      ? Quote
                      : MessageCircle
          const iconColor =
            ev.kind === 7
              ? 'text-fw-liked-text'
              : ev.kind === 6 || quoteInfo.isQuote
                ? 'text-fw-success-text'
                : ev.kind === 9735
                  ? 'text-fw-zap-text'
                  : 'text-fw-accent-text'

          const reactionKey =
            ev.kind === 7 ? normalizeReactionEmoji(ev.content || '') || '+' : null
          const reactionEmoteImg = reactionKey
            ? resolveReactionEmoteSrc(reactionKey, ev.tags)
            : null
          const reactionEmoteLabel = reactionKey
            ? getBuiltinEmoteByKey(reactionKey)?.label || reactionKey
            : ''

          const actionText = getNotificationActionText(ev, cls, {
            reactionDisplay:
              reactionKey === '+' ? '❤️' : reactionEmoteImg ? reactionEmoteLabel : ev.content || '+',
            zapSats: zapInfo?.sats,
            scrapAmountText:
              cls.scrap !== undefined && cls.scrap ? fmtGrainsK(cls.scrap.amountGrains) : undefined,
          })

          const previewText =
            ev.kind === 9735
              ? zapInfo?.comment
              : ev.kind === 1 || ev.kind === 1111 || ev.kind === 1311
                ? quoteInfo.isQuote
                  ? stripTrailingQuoteUris(ev.content)
                  : ev.content
                : undefined

          const isUnread =
            notificationsLastSeenAt > 0 &&
            ev.created_at > notificationsLastSeenAt &&
            !readNotificationIds[ev.id]
          const isMe = actorPubkey.toLowerCase() === pubkey.toLowerCase()
          const blockHeight =
            ev.kind === 9735 ? extractZapReceiptBlockHeight(ev) : extractEventBlockHeight(ev)

          const profileTarget = `/p/${actorPubkey}`
          const hintAuthors = [
            ...new Set([
              actorPubkey,
              ...ev.tags
                .filter((t) => (t[0] === 'p' || t[0] === 'P') && t[1] && /^[0-9a-f]{64}$/i.test(t[1]))
                .map((t) => t[1].toLowerCase()),
            ]),
          ].slice(0, 6)
          const threadNavState = linkTarget.startsWith('/e/')
            ? { hintAuthors }
            : undefined
          const openNotification = () => {
            if (isUnread) markNotificationRead(pubkey, ev.id)
          }

          return (
            <div
              key={ev.id}
              className={`flex items-start gap-2.5 px-4 py-3 border-b border-fw-outline-variant hover:bg-fw-surface-2/60 transition ${
                isUnread ? 'bg-fw-primary-container/65 border-l-2 border-l-fw-primary' : ''
              }`}
            >
              <div
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a,button')) return
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                  openNotification()
                  navigate(linkTarget, threadNavState ? { state: threadNavState } : undefined)
                }}
                className="flex items-start gap-3 min-w-0 flex-1 cursor-pointer"
              >
                <Icon className={`w-4 h-4 mt-1.5 shrink-0 ${iconColor}`} />
                <Link
                  to={profileTarget}
                  onClick={(e) => e.stopPropagation()}
                  className="shrink-0 rounded-full hover:opacity-90 transition-opacity"
                  aria-label={`View ${name} profile`}
                >
                  <Avatar src={p?.picture} pubkey={actorPubkey} name={name} size="sm" />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-sm truncate">
                      <Link
                        to={profileTarget}
                        onClick={(e) => e.stopPropagation()}
                        className="font-semibold text-fw-text hover:underline"
                      >
                        <EmoteText text={name} emojiMap={buildEmojiMapFromRecord(p?.emojis)} />
                      </Link>{' '}
                      <Link
                        to={linkTarget}
                        onClick={openNotification}
                        onAuxClick={openNotification}
                        className="text-fw-muted"
                      >
                        {ev.kind === 7 && reactionEmoteImg ? (
                          <>
                            reacted{' '}
                            <ReactionEmote
                              src={reactionEmoteImg}
                              alt={reactionEmoteLabel}
                              fallback={reactionKey || ev.content || '+'}
                              className="h-4 w-auto max-w-[36px] object-contain inline-block align-text-bottom"
                            />{' '}
                            {getNotificationReactionSuffix(cls)}
                          </>
                        ) : (
                          actionText
                        )}
                      </Link>
                    </p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {blockHeight !== null && (
                        <>
                          <span
                            className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors"
                            title={`Bitcoin block ${blockHeight.toLocaleString()}`}
                          >
                            {blockHeight.toLocaleString()}
                          </span>
                          <span className="text-[11px] text-fw-muted" aria-hidden="true">·</span>
                        </>
                      )}
                      <Link
                        to={linkTarget}
                        onClick={openNotification}
                        onAuxClick={openNotification}
                        className="text-[11px] text-fw-muted"
                      >
                        {formatRelativeTime(ev.created_at, {
                          dateFormatOptions: { month: 'short', day: 'numeric' },
                        })}
                      </Link>
                      {(previewText || targetEvent?.content) && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            toggleRowExpanded(row.key)
                          }}
                          aria-expanded={singleExpanded}
                          aria-label={singleExpanded ? 'Collapse notification detail' : 'Expand notification detail'}
                          className="p-0.5 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
                        >
                          {singleExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  {previewText && (
                    <Link
                      to={linkTarget}
                      onClick={openNotification}
                      onAuxClick={openNotification}
                      className={`block text-xs text-fw-text-secondary mt-0.5 ${
                        singleExpanded ? 'whitespace-pre-wrap break-words text-fw-text' : 'truncate'
                      }`}
                    >
                      <EmoteText
                        text={previewText}
                        emojiMap={extractNip30EmojiMap(ev.tags)}
                      />
                    </Link>
                  )}
                  {singleExpanded && targetEvent?.content && (
                    <Link
                      to={linkTarget}
                      onClick={openNotification}
                      onAuxClick={openNotification}
                      data-testid={`notif-expanded-target-${ev.id}`}
                      className="block mt-2 rounded-lg bg-fw-surface-1/80 hover:bg-fw-surface-2/80 px-3 py-2 transition"
                    >
                      {targetAuthorName && (
                        <div className="text-[11px] font-semibold text-fw-muted mb-0.5">
                          {targetAuthorName}
                        </div>
                      )}
                      <div className="text-xs text-fw-text-secondary whitespace-pre-wrap break-words">
                        <EmoteText
                          text={targetEvent.content}
                          emojiMap={extractNip30EmojiMap(targetEvent.tags)}
                        />
                      </div>
                    </Link>
                  )}
                </div>
              </div>
              {!isMe && (
                <div className="mt-0.5 shrink-0 flex items-center gap-1">
                  {(() => {
                    const actorPk = actorPubkey.toLowerCase()
                    const isFollowing = followSet.has(actorPk)
                    const busy = Boolean(followBusy[actorPk])
                    return (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (isUnread) markNotificationRead(pubkey, ev.id)
                          setFollowBusy((b) => ({ ...b, [actorPk]: true }))
                          try {
                            await toggleFollow(actorPubkey)
                          } finally {
                            setFollowBusy((b) => ({ ...b, [actorPk]: false }))
                          }
                        }}
                        title={isFollowing ? `Unfollow ${name}` : `Follow ${name}`}
                        aria-label={isFollowing ? `Unfollow ${name}` : `Follow ${name}`}
                        className={`px-2 py-1 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                          isFollowing
                            ? 'bg-fw-surface-2/75 hover:bg-amber-500/15 text-fw-text-secondary hover:text-fw-warning-text'
                            : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-fw-success-text'
                        }`}
                      >
                        {isFollowing ? (
                          <>
                            <UserMinus className="w-3 h-3" />
                            <span>Unf</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3 h-3" />
                            <span>Fol</span>
                          </>
                        )}
                      </button>
                    )
                  })()}
                  <AddToListButton pubkey={actorPubkey} displayName={name} variant="compact" />
                  <button
                    type="button"
                    onClick={() => {
                      if (isUnread) markNotificationRead(pubkey, ev.id)
                      void blockPubkey(actorPubkey, name)
                    }}
                    title={`Block & mute ${name}`}
                    aria-label={`Block ${name}`}
                    className="p-1.5 rounded-lg transition cursor-pointer bg-red-500/10 hover:bg-red-500/25 text-fw-error-text hover:text-fw-error-text"
                  >
                    <Ban className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )
        })}
          {noMoreOlderNotifications ? (
            <div className="py-5 text-center text-xs text-fw-muted">
              No older notifications found on your relays.
            </div>
          ) : (
            <div className="py-5 flex justify-center border-b border-fw-outline-variant/60">
              <button
                type="button"
                disabled={loadingOlderNotifications}
                onClick={() => void loadOlderNotifications(pubkey)}
                className="px-4 py-2 rounded-xl bg-fw-surface-2/70 hover:bg-fw-surface-2 text-xs font-medium text-fw-text-secondary hover:text-fw-text disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer transition"
              >
                {loadingOlderNotifications && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
                {loadingOlderNotifications ? 'Loading older…' : 'Load more notifications'}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
