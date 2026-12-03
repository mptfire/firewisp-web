import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import {
  Radio,
  UploadCloud,
  Upload,
  Cpu,
  VolumeX,
  Wallet,
  Shield,
  ShieldCheck,
  LayoutGrid,
  ChevronDown,
  Plus,
  Trash2,
  RotateCcw,
  Copy,
  Check,
  ArrowUp,
  Download,
  Loader2,
  Send,
  Smartphone,
  ExternalLink,
  List,
  Database,
  X,
  Zap,
} from 'lucide-react'
import {
  ANDROID_APP_URL,
  DEVELOPER_LUD16,
  DEVELOPER_NAME,
  DEVELOPER_NPUB,
  DEVELOPER_PUBKEY,
  ZAPSTORE_URL,
} from '../lib/constants'
import { Avatar } from '../components/Avatar'
import { formatRelativeTime } from '../lib/format'
import {
  broadcastBackupEvents,
  extractMediaUrlsFromEvents,
  fetchUserBackupEvents,
  parseJsonlBackup,
  resignReplaceableEventForRecovery,
  serializeEventsToJsonl,
  type BackupProgress,
  type ParsedBackupSummary,
} from '../lib/nostr/backup'
import { extractMuteItemsFromTags } from '../lib/nostr/lists'
import { nostrPool } from '../lib/nostr/pool'
import { getWotAuthorsForThreshold } from '../lib/nostr/wot'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { parseNwcUri } from '../lib/nostr/nip57'
import { sanitizePublicRelayUrl, sanitizeRelayUrl } from '../lib/sanitize'

const ZapModal = lazy(() =>
  import('../components/ZapModal').then((m) => ({ default: m.ZapModal })),
)

function relayHealthRow(st: string | undefined): string {
  if (st === 'connected') return 'bg-emerald-500/10 border-emerald-500/35'
  if (st === 'connecting') return 'bg-amber-500/10 border-amber-500/35'
  return 'bg-red-500/10 border-red-500/30'
}

function SettingsSection({
  id,
  title,
  icon: Icon,
  badge,
  isOpen,
  onToggle,
  children,
}: {
  id: string
  title: string
  icon: ComponentType<{ className?: string }>
  badge?: ReactNode
  isOpen: boolean
  onToggle: (id: string) => void
  children: ReactNode
}) {
  return (
    <section className="px-4">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={`settings-panel-${id}`}
        onClick={() => onToggle(id)}
        className="w-full py-3.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
      >
        <span className="font-semibold text-sm flex items-center gap-2 text-white group-hover:text-[#ffd43b] transition min-w-0">
          <Icon className="w-4 h-4 text-[#f59f00] shrink-0" />
          <span className="truncate">{title}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          {badge}
          <ChevronDown
            className={`w-4 h-4 text-[#8c8a82] transition-transform duration-200 ${
              isOpen ? 'rotate-180 text-[#f59f00]' : 'group-hover:text-white'
            }`}
          />
        </span>
      </button>
      {isOpen && (
        <div id={`settings-panel-${id}`} className="pb-4 space-y-3">
          {children}
        </div>
      )}
    </section>
  )
}

export function SettingsPage() {
  const settings = useSettingsStore()
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
  const follows = useNostrStore((s) => s.follows)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const publishRelayList = useNostrStore((s) => s.publishRelayList)
  const publishBlossomList = useNostrStore((s) => s.publishBlossomList)
  const syncMuteList = useNostrStore((s) => s.syncMuteList)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const muteHashtagGlobal = useNostrStore((s) => s.muteHashtagGlobal)
  const unmuteHashtagGlobal = useNostrStore((s) => s.unmuteHashtagGlobal)
  const muteWordGlobal = useNostrStore((s) => s.muteWordGlobal)
  const unmuteWordGlobal = useNostrStore((s) => s.unmuteWordGlobal)
  const pushLocalMutesToNostr = useNostrStore((s) => s.pushLocalMutesToNostr)
  const rawMuteListEvent = useNostrStore((s) => s.rawMuteListEvent)
  const muteListSyncStatus = useNostrStore((s) => s.muteListSyncStatus)
  const muteListHasRemoteEncrypted = useNostrStore((s) => s.muteListHasRemoteEncrypted)
  const muteListPublishing = useNostrStore((s) => s.muteListPublishing)
  const signer = useAuthStore((s) => s.signer)
  const pubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const hasVault = useAuthStore((s) => s.hasEncryptedVault)
  const exportNcryptsec = useAuthStore((s) => s.exportNcryptsec)
  const clearEncryptedVault = useAuthStore((s) => s.clearEncryptedVault)

  const [newRelay, setNewRelay] = useState('')
  const [newBlossom, setNewBlossom] = useState('')
  const [newMuteTag, setNewMuteTag] = useState('')
  const [newMuteWord, setNewMuteWord] = useState('')
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({})
  const toggleSection = (id: string) =>
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }))
  const [mutedUsersOpen, setMutedUsersOpen] = useState(false)
  const [privateMutedUsersOpen, setPrivateMutedUsersOpen] = useState(false)
  const [mutedTagsOpen, setMutedTagsOpen] = useState(false)
  const [muteSyncMsg, setMuteSyncMsg] = useState<string | null>(null)
  const [nwcInput, setNwcInput] = useState(settings.nwcUri)
  const [nwcStatus, setNwcStatus] = useState<string | null>(null)
  const [publishingRelays, setPublishingRelays] = useState(false)
  const [relayPublishStatus, setRelayPublishStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmRelayDrop, setConfirmRelayDrop] = useState(false)
  const [publishingBlossom, setPublishingBlossom] = useState(false)
  const [blossomPublishStatus, setBlossomPublishStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const wotEntries = useWotStore((s) => s.entries)
  const wotUpdatedAt = useWotStore((s) => s.updatedAt)
  const wotFollowsCrawled = useWotStore((s) => s.followsCrawled)
  const wotCrawling = useWotStore((s) => s.crawling)
  const wotCrawlProgress = useWotStore((s) => s.crawlProgress)
  const wotRefresh = useWotStore((s) => s.refreshWotGraph)
  const wotImportJson = useWotStore((s) => s.importSnapshotJson)
  const wotExportJson = useWotStore((s) => s.exportSnapshotJson)
  const wotClearCache = useWotStore((s) => s.clearLocalCache)
  const [wotStatusMsg, setWotStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [nip85ProviderInput, setNip85ProviderInput] = useState(settings.nip85ProviderPubkey)
  const [nip85RelayInput, setNip85RelayInput] = useState(settings.nip85RelayUrl)
  const [nip85Status, setNip85Status] = useState<{ ok: boolean; text: string } | null>(null)
  const wotFileInputRef = useRef<HTMLInputElement | null>(null)
  const loadUserGraph = useNostrStore((s) => s.loadUserGraph)
  const backupFileInputRef = useRef<HTMLInputElement | null>(null)
  const backupAbortRef = useRef<AbortController | null>(null)
  const [backupBusy, setBackupBusy] = useState<'scan' | 'sync' | 'import-sync' | 'recover' | null>(null)
  const [backupProgress, setBackupProgress] = useState<BackupProgress | null>(null)
  const [backupEvents, setBackupEvents] = useState<Event[]>([])
  const [backupMediaUrls, setBackupMediaUrls] = useState<string[]>([])
  const [backupStatus, setBackupStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [backupSyncTarget, setBackupSyncTarget] = useState<string>('__all_write__')
  const [backupCustomRelay, setBackupCustomRelay] = useState('')
  const [importedBackup, setImportedBackup] = useState<ParsedBackupSummary | null>(null)

  useEffect(() => {
    return () => {
      backupAbortRef.current?.abort()
    }
  }, [])

  const downloadTextFile = (filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
  }

  const getBackupSourceRelays = (): string[] => {
    const candidates = [
      ...settings.relays.map((r) => r.url),
      ...userReadRelays,
      ...userWriteRelays,
    ]
    const unique = new Set<string>()
    for (const candidate of candidates) {
      const safe = sanitizeRelayUrl(candidate)
      if (safe) unique.add(safe)
    }
    return Array.from(unique)
  }

  const getWriteRelays = (): string[] => {
    const candidates = [
      ...settings.relays.filter((r) => r.write).map((r) => r.url),
      ...userWriteRelays,
    ]
    const unique = new Set<string>()
    for (const candidate of candidates) {
      const safe = sanitizeRelayUrl(candidate)
      if (safe) unique.add(safe)
    }
    return Array.from(unique)
  }

  const resolveBackupTargetRelays = (): { relays: string[]; error?: string } => {
    if (backupSyncTarget === '__all_write__') {
      const writeList = getWriteRelays()
      return writeList.length > 0
        ? { relays: writeList }
        : { relays: [], error: 'No write relays configured.' }
    }
    if (backupSyncTarget === '__custom__') {
      const clean = sanitizeRelayUrl(backupCustomRelay)
      return clean
        ? { relays: [clean] }
        : {
            relays: [],
            error: 'Enter a valid wss:// relay or local ws://127.0.0.1 / ws://localhost relay URL.',
          }
    }
    const clean = sanitizeRelayUrl(backupSyncTarget)
    return clean ? { relays: [clean] } : { relays: [], error: 'Selected relay URL is invalid.' }
  }

  const scanAccountBackup = async (signal: AbortSignal): Promise<Event[]> => {
    if (!pubkey) {
      throw new Error('Sign in with your Nostr key first to export or sync your history.')
    }
    const relays = getBackupSourceRelays()
    if (relays.length === 0) {
      throw new Error('No valid relays configured to fetch backup history.')
    }
    const events = await fetchUserBackupEvents(pubkey, relays, {
      signal,
      onProgress: (progress) => setBackupProgress(progress),
    })
    setBackupEvents(events)
    setBackupMediaUrls(extractMediaUrlsFromEvents(events))
    return events
  }

  const handleExportBackupJsonl = async () => {
    if (!pubkey) {
      setBackupStatus({ ok: false, text: 'Sign in first to export your Nostr backup.' })
      return
    }
    backupAbortRef.current?.abort()
    const controller = new AbortController()
    backupAbortRef.current = controller
    setBackupBusy('scan')
    setBackupStatus(null)
    try {
      const events = await scanAccountBackup(controller.signal)
      if (controller.signal.aborted) {
        setBackupStatus({ ok: false, text: 'Backup scan cancelled.' })
        return
      }
      if (events.length === 0) {
        setBackupStatus({ ok: false, text: 'No signed events found on your configured relays yet.' })
        return
      }
      const dateStamp = new Date().toISOString().slice(0, 10)
      const jsonl = serializeEventsToJsonl(events)
      downloadTextFile(`firewisp-backup-${pubkey.slice(0, 8)}-${dateStamp}.jsonl`, jsonl, 'application/x-ndjson')
      const mediaCount = extractMediaUrlsFromEvents(events).length
      setBackupStatus({
        ok: true,
        text: `Exported ${events.length} signed events (${mediaCount} media URLs indexed).`,
      })
    } catch (err) {
      setBackupStatus({ ok: false, text: err instanceof Error ? err.message : 'Backup export failed.' })
    } finally {
      setBackupBusy(null)
    }
  }

  const handleDownloadMediaUrlsTxt = async () => {
    if (!pubkey) {
      setBackupStatus({ ok: false, text: 'Sign in first to export your media URL list.' })
      return
    }
    let urls = backupMediaUrls
    if (backupEvents.length === 0) {
      backupAbortRef.current?.abort()
      const controller = new AbortController()
      backupAbortRef.current = controller
      setBackupBusy('scan')
      setBackupStatus(null)
      try {
        const events = await scanAccountBackup(controller.signal)
        if (controller.signal.aborted) {
          setBackupStatus({ ok: false, text: 'Media URL scan cancelled.' })
          return
        }
        urls = extractMediaUrlsFromEvents(events)
      } catch (err) {
        setBackupStatus({ ok: false, text: err instanceof Error ? err.message : 'Media scan failed.' })
        setBackupBusy(null)
        return
      } finally {
        setBackupBusy(null)
      }
    }
    if (urls.length === 0) {
      setBackupStatus({ ok: false, text: 'No HTTPS media URLs found in your scanned notes or imeta tags.' })
      return
    }
    const dateStamp = new Date().toISOString().slice(0, 10)
    downloadTextFile(`firewisp-media-urls-${pubkey.slice(0, 8)}-${dateStamp}.txt`, `${urls.join('\n')}\n`, 'text/plain')
    setBackupStatus({ ok: true, text: `Downloaded ${urls.length} unique media URLs (.txt).` })
  }

  const handleSyncHistoryToRelay = async () => {
    if (!pubkey) {
      setBackupStatus({ ok: false, text: 'Sign in first to sync your history to a relay.' })
      return
    }
    const resolved = resolveBackupTargetRelays()
    if (resolved.error || resolved.relays.length === 0) {
      setBackupStatus({ ok: false, text: resolved.error ?? 'No target relay selected.' })
      return
    }
    backupAbortRef.current?.abort()
    const controller = new AbortController()
    backupAbortRef.current = controller
    setBackupBusy('sync')
    setBackupStatus(null)
    try {
      const events = backupEvents.length > 0 ? backupEvents : await scanAccountBackup(controller.signal)
      if (controller.signal.aborted) {
        setBackupStatus({ ok: false, text: 'Relay sync cancelled.' })
        return
      }
      if (events.length === 0) {
        setBackupStatus({ ok: false, text: 'No events found to sync.' })
        return
      }
      const res = await broadcastBackupEvents(events, resolved.relays, {
        signal: controller.signal,
        onProgress: (progress) => setBackupProgress(progress),
      })
      if (res.cancelled) {
        setBackupStatus({ ok: false, text: `Sync cancelled (${res.published} published before cancel).` })
        return
      }
      setBackupStatus({
        ok: res.published > 0,
        text:
          res.published > 0
            ? `Synced ${res.published} verified events to ${resolved.relays.join(', ')}${res.failed > 0 ? ` (${res.failed} failed)` : ''}.`
            : `Relay sync did not receive ACKs (${res.errors[0] ?? 'relay rejected or timed out'}).`,
      })
    } catch (err) {
      setBackupStatus({ ok: false, text: err instanceof Error ? err.message : 'Relay sync failed.' })
    } finally {
      setBackupBusy(null)
    }
  }

  const handleImportBackupFile = async (file: File) => {
    setBackupStatus(null)
    try {
      const text = await file.text()
      const parsed = parseJsonlBackup(text, pubkey ?? undefined)
      setImportedBackup(parsed)
      if (parsed.validCount === 0) {
        setBackupStatus({
          ok: false,
          text:
            parsed.foreignAuthorCount > 0
              ? `No events matched your signed-in account (${parsed.foreignAuthorCount} foreign author events skipped).`
              : 'No valid signed Nostr events found in that .jsonl file.',
        })
        return
      }
      const notesSkipped = [
        parsed.invalidSignatureCount > 0 ? `${parsed.invalidSignatureCount} invalid sig` : null,
        parsed.foreignAuthorCount > 0 ? `${parsed.foreignAuthorCount} other author` : null,
        parsed.malformedLineCount > 0 ? `${parsed.malformedLineCount} malformed` : null,
      ]
        .filter(Boolean)
        .join(', ')
      setBackupStatus({
        ok: true,
        text: `Verified ${parsed.validCount} event(s) from backup${notesSkipped ? ` (skipped: ${notesSkipped})` : ''}.`,
      })
    } catch (err) {
      setBackupStatus({ ok: false, text: err instanceof Error ? err.message : 'Failed to read .jsonl file.' })
    }
  }

  const handleRebroadcastImported = async () => {
    if (!importedBackup || importedBackup.events.length === 0) return
    const resolved = resolveBackupTargetRelays()
    if (resolved.error || resolved.relays.length === 0) {
      setBackupStatus({ ok: false, text: resolved.error ?? 'No target relay selected.' })
      return
    }
    backupAbortRef.current?.abort()
    const controller = new AbortController()
    backupAbortRef.current = controller
    setBackupBusy('import-sync')
    setBackupStatus(null)
    try {
      const res = await broadcastBackupEvents(importedBackup.events, resolved.relays, {
        signal: controller.signal,
        onProgress: (progress) => setBackupProgress(progress),
      })
      setBackupStatus({
        ok: res.published > 0 && !res.cancelled,
        text: res.cancelled
          ? `Import broadcast cancelled (${res.published} published).`
          : `Rebroadcast ${res.published}/${importedBackup.events.length} verified events to ${resolved.relays.join(', ')}.`,
      })
    } catch (err) {
      setBackupStatus({ ok: false, text: err instanceof Error ? err.message : 'Rebroadcast failed.' })
    } finally {
      setBackupBusy(null)
    }
  }

  const handleRecoverReplaceable = async (backupEv: Event, kindLabel: 'Follows' | 'Mute List') => {
    if (!pubkey || !signer) {
      setBackupStatus({ ok: false, text: 'Connect a signing key or NIP-07 extension first to re-sign recovery lists.' })
      return
    }
    const targetRelays = new Set<string>(getWriteRelays())
    const resolved = resolveBackupTargetRelays()
    for (const r of resolved.relays) targetRelays.add(r)
    const relays = Array.from(targetRelays)
    if (relays.length === 0) {
      setBackupStatus({ ok: false, text: 'No write relays configured to publish the recovered list.' })
      return
    }
    setBackupBusy('recover')
    setBackupStatus(null)
    try {
      const resigned = await resignReplaceableEventForRecovery(backupEv, signer)
      const results = await nostrPool.publish(relays, resigned)
      const okCount = results.filter((r) => r.ok).length
      if (okCount === 0) {
        throw new Error('Relays did not accept the recovered event.')
      }
      if (backupEv.kind === 3) {
        await loadUserGraph(pubkey)
      } else if (backupEv.kind === 10000) {
        await syncMuteList(pubkey)
      }
      setBackupStatus({
        ok: true,
        text: `Recovered & re-signed ${kindLabel} (kind ${backupEv.kind}) to ${okCount}/${relays.length} relay(s).`,
      })
    } catch (err) {
      setBackupStatus({ ok: false, text: err instanceof Error ? err.message : `${kindLabel} recovery failed.` })
    } finally {
      setBackupBusy(null)
    }
  }

  const wotCachedCount = useMemo(() => Object.keys(wotEntries).length, [wotEntries])
  const wotTrustedCount = useMemo(
    () => getWotAuthorsForThreshold(wotEntries, settings.wotMinVouches, 3000).length,
    [wotEntries, settings.wotMinVouches],
  )

  const syncedNip65Relays = useMemo(
    () => [...new Set([...userReadRelays, ...userWriteRelays])],
    [userReadRelays, userWriteRelays],
  )
  const missingNip65Relays = useMemo(() => {
    const localSet = new Set(
      settings.relays
        .map((r) => sanitizePublicRelayUrl(r.url))
        .filter((u): u is string => Boolean(u)),
    )
    return syncedNip65Relays.filter((url) => {
      const clean = sanitizePublicRelayUrl(url)
      return clean ? !localSet.has(clean) : false
    })
  }, [settings.relays, syncedNip65Relays])

  const localUnsyncedMutesCount = useMemo(() => {
    const pubRemote = extractMuteItemsFromTags(rawMuteListEvent?.tags || [])
    const pubPks = new Set(pubRemote.pubkeys)
    const pubTags = new Set(pubRemote.hashtags)
    const pubWords = new Set(pubRemote.words)
    return (
      settings.mutedPubkeys.filter((p) => !pubPks.has(p)).length +
      settings.mutedHashtags.filter((t) => !pubTags.has(t)).length +
      settings.mutedWords.filter((w) => !pubWords.has(w)).length
    )
  }, [rawMuteListEvent, settings.mutedPubkeys, settings.mutedHashtags, settings.mutedWords])

  const totalPrivateMutesCount =
    settings.privateMutedPubkeys.length +
    settings.privateMutedHashtags.length +
    settings.privateMutedWords.length

  const enabledFeedOptionsCount = [
    settings.showLiveNowBar,
    settings.showBookmarksNav,
    settings.showLiveZaps,
    settings.showGlobalAudio,
    settings.showWisps,
    settings.showBlockClock,
    settings.mobileDataSaving,
    settings.hoverProfilePreview,
    settings.hoverStreamPreview,
    settings.inlineMediaPlayback,
    settings.showFireWispTab,
    settings.showExtendedTab,
    settings.showExploreTab,
    settings.showZappedTab,
    settings.forYouIncludeFollows,
    settings.forYouIncludeExtended,
    settings.forYouIncludeTopics,
    settings.forYouIncludeWotZapped,
    settings.forYouIncludeTrending,
  ].filter(Boolean).length

  const totalMutedWords = settings.mutedWords.length + settings.privateMutedWords.length
  const totalMutedTags = settings.mutedHashtags.length + settings.privateMutedHashtags.length
  const totalMutedUsers = settings.mutedPubkeys.length + settings.privateMutedPubkeys.length
  const totalMutedAll = totalMutedWords + totalMutedTags + totalMutedUsers

  useEffect(() => {
    setNwcInput(settings.nwcUri)
  }, [settings.nwcUri])

  const [exportPass, setExportPass] = useState('')
  const [exported, setExported] = useState<string | null>(null)
  const [exportErr, setExportErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (mutedUsersOpen && settings.mutedPubkeys.length > 0) {
      void fetchProfiles(settings.mutedPubkeys)
    }
  }, [mutedUsersOpen, settings.mutedPubkeys, fetchProfiles])

  useEffect(() => {
    if (privateMutedUsersOpen && settings.privateMutedPubkeys.length > 0) {
      void fetchProfiles(settings.privateMutedPubkeys.slice(0, 80))
    }
  }, [privateMutedUsersOpen, settings.privateMutedPubkeys, fetchProfiles])

  const [devZapOpen, setDevZapOpen] = useState(false)
  const devProfile = profiles[DEVELOPER_PUBKEY]
  const devLud16 = devProfile?.lud16 || DEVELOPER_LUD16

  useEffect(() => {
    if (openSections['zap-dev'] && !profiles[DEVELOPER_PUBKEY]) {
      void fetchProfiles([DEVELOPER_PUBKEY])
    }
  }, [openSections, profiles, fetchProfiles])

  return (
    <div className="divide-y divide-[#20222c]">
      <div className="px-4 py-3.5 flex items-center justify-between gap-2">
        <div>
          <h1 className="font-bold text-lg">Settings</h1>
          <p className="text-xs text-[#8c8a82]">
            All preferences stay strictly in your browser. Zero telemetry.
          </p>
        </div>
        {pubkey && (
          <Link
            to="/lists"
            className="px-3 py-1.5 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/35 text-xs font-semibold text-purple-200 flex items-center gap-1.5 shrink-0 transition"
          >
            <List className="w-3.5 h-3.5" />
            Lists
          </Link>
        )}
      </div>

      {/* Optional Feed Tabs */}
      <SettingsSection
        id="feed-tabs"
        title="Feed Tabs"
        icon={LayoutGrid}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            {enabledFeedOptionsCount} active
          </span>
        }
        isOpen={Boolean(openSections['feed-tabs'])}
        onToggle={toggleSection}
      >
        <p className="text-xs text-[#8c8a82]">
          For You, Follows, and your selected sidebar feed (Trending / Extended / Explore / Wisp Relay) are always shown. Enable extra tabs below to pin multiple at once.
        </p>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Live Now streaming bar</div>
            <div className="text-[#8c8a82]">
              Displays active NIP-53 Nostr live streams at the top of your feed. Use the arrow on the bar to switch between compact and full cards.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showLiveNowBar}
            onChange={(e) => settings.setShowLiveNowBar(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Bookmarks in menu</div>
            <div className="text-[#8c8a82]">
              Shows the Bookmarks page in the navigation menu (you can still bookmark notes anytime).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showBookmarksNav}
            onChange={(e) => settings.setShowBookmarksNav(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Live Zaps feed</div>
            <div className="text-[#8c8a82]">
              Displays the live NIP-57 zap scoreboard in the sidebar across feeds &amp; threads (swaps with stream Top Zappers on live streams).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showLiveZaps}
            onChange={(e) => settings.setShowLiveZaps(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Global Audio deck</div>
            <div className="text-[#8c8a82]">
              Displays the persistent Global Audio volume slider (0–200% boost) and live 16-band graphic equalizer in the sidebar.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showGlobalAudio}
            onChange={(e) => settings.setShowGlobalAudio(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show animated Fire Wisps</div>
            <div className="text-[#8c8a82]">
              Displays the roaming orange Fire Wisp sprite and unread notification/feed flame wisps.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showWisps}
            onChange={(e) => settings.setShowWisps(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show desktop Block Clock</div>
            <div className="text-[#8c8a82]">
              Displays the current Bitcoin block height under the Fire Wisp brand header on desktop (fetched via firewisp.de).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showBlockClock}
            onChange={(e) => settings.setShowBlockClock(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Mobile Data Saving mode</div>
            <div className="text-[#8c8a82]">
              Caps multi-bitrate live streams to ≤ 480p (~1.5 Mbps), starts on lowest quality, trims stream pre-buffering, and pauses hover previews to cut bandwidth.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.mobileDataSaving}
            onChange={(e) => settings.setMobileDataSaving(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Hover over avatar for profile preview</div>
            <div className="text-[#8c8a82]">
              Shows a quick desktop preview pane with bio, Web of Trust vouches, and Follow button when hovering user avatars.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.hoverProfilePreview}
            onChange={(e) => settings.setHoverProfilePreview(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Hover to preview live streams</div>
            <div className="text-[#8c8a82]">
              Plays a muted live preview when hovering over stream cards (connects directly to the stream host on hover).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.hoverStreamPreview}
            onChange={(e) => settings.setHoverStreamPreview(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Auto-convert ASCII emoticons</div>
            <div className="text-[#8c8a82]">
              Converts :) , :D , &lt;3 into Unicode emojis as you type (press Backspace right after to undo; URLs and code are untouched).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.asciiEmoticonsEnabled}
            onChange={(e) => settings.setAsciiEmoticonsEnabled(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div className="space-y-0.5">
            <div className="font-medium text-white flex items-center gap-2 flex-wrap">
              <span>Play streams, YouTube &amp; music previews inline</span>
              {!settings.inlineMediaPlayback && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  Privacy mode
                </span>
              )}
            </div>
            <div className="text-[#8c8a82]">
              Turn OFF (Privacy / Out) to block passive YouTube thumbnails, oEmbed, Google iframes, and Apple iTunes lookups—links open in a new tab instead.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.inlineMediaPlayback}
            onChange={(e) => settings.setInlineMediaPlayback(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between gap-3 text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div className="space-y-0.5">
            <div className="font-medium text-white flex items-center gap-2 flex-wrap">
              <span>Strict relay-only mode (disable Primal cache)</span>
              {settings.strictRelayOnly && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300">
                  <ShieldCheck className="w-3 h-3" />
                  Relay-only
                </span>
              )}
            </div>
            <div className="text-[#8c8a82]">
              Blocks passive connections to wss://cache2.primal.net/v1 (trending/hot feed) and wss://relay.primal.net (NIP-45 follower counts), using only your configured relays.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.strictRelayOnly}
            onChange={(e) => settings.setStrictRelayOnly(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Fire Wisp relay tab</div>
            <div className="text-[#8c8a82]">
              Dedicated feed for wss://relay.firewisp.de (12-bit PoW community relay).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showFireWispTab}
            onChange={(e) => settings.setShowFireWispTab(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Extended (2-hop WoT) tab</div>
            <div className="text-[#8c8a82]">
              Posts from accounts endorsed by your follows (friends-of-friends).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showExtendedTab}
            onChange={(e) => settings.setShowExtendedTab(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Explore tab</div>
            <div className="text-[#8c8a82]">
              Curated global Nostr discovery feed with anti-spam filtering.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showExploreTab}
            onChange={(e) => settings.setShowExploreTab(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Show Zapped tab</div>
            <div className="text-[#8c8a82]">
              Posts receiving verified Lightning zaps across Nostr.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showZappedTab}
            onChange={(e) => settings.setShowZappedTab(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">For You: Include Follows</div>
            <div className="text-[#8c8a82]">
              Include direct posts and reposts from your followed accounts in For You.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.forYouIncludeFollows}
            onChange={(e) => settings.setForYouIncludeFollows(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">For You: Include 2-hop Web of Trust</div>
            <div className="text-[#8c8a82]">
              Mix posts from accounts endorsed by your follows (2-hop WoT) into For You.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.forYouIncludeExtended}
            onChange={(e) => settings.setForYouIncludeExtended(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">For You: Include WoT Zapped posts</div>
            <div className="text-[#8c8a82]">
              Include posts zapped by or received within your 1-hop &amp; 2-hop Web of Trust.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.forYouIncludeWotZapped}
            onChange={(e) => settings.setForYouIncludeWotZapped(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">For You: Include Trending posts</div>
            <div className="text-[#8c8a82]">
              Mix spam-filtered global trending highlights into For You.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.forYouIncludeTrending}
            onChange={(e) => settings.setForYouIncludeTrending(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">For You: Include Followed Topics (hashtags)</div>
            <div className="text-[#8c8a82]">
              Include notes matching hashtags from your NIP-51 kind-10015 &amp; kind-30015 Interest lists.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.forYouIncludeTopics}
            onChange={(e) => settings.setForYouIncludeTopics(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>
      </SettingsSection>

      {/* Web of Trust (WoT) */}
      <SettingsSection
        id="wot"
        title="Web of Trust (WoT)"
        icon={ShieldCheck}
        badge={
          <span className="text-[11px] text-emerald-400">
            {pubkey
              ? `${follows.length} follows · ${wotTrustedCount.toLocaleString()} 2-hop`
              : 'Sign in'}
          </span>
        }
        isOpen={Boolean(openSections['wot'])}
        onToggle={toggleSection}
      >
        <p className="text-xs text-[#9a9890]">
          Local 2-hop trust graph built from your follows&apos; follow lists, persisted privately in your browser&apos;s IndexedDB for instant loading without re-crawling every session.
        </p>

        {pubkey ? (
          <>
            <div className="p-3 rounded-xl bg-[#0e0f14] border border-[#232530] space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-medium text-white">
                    {wotTrustedCount.toLocaleString()} trusted 2-hop accounts{' '}
                    <span className="text-[#8c8a82] font-normal">
                      ({wotCachedCount.toLocaleString()} cached · {wotFollowsCrawled || follows.length} follows sampled)
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8c8a82]">
                    {wotCrawling
                      ? `Crawling 2-hop graph… ${wotCrawlProgress}%`
                      : wotUpdatedAt > 0
                        ? `Last updated ${formatRelativeTime(wotUpdatedAt)} ago`
                        : 'Graph not cached locally yet'}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={wotCrawling || follows.length === 0}
                  onClick={async () => {
                    setWotStatusMsg(null)
                    const relaysList = [
                      ...new Set([...settings.getReadRelays(), ...userReadRelays]),
                    ]
                    const list = await wotRefresh({
                      ownerPubkey: pubkey,
                      follows,
                      relays: relaysList,
                      force: true,
                    })
                    useNostrStore.setState({ extendedAuthors: list })
                    setWotStatusMsg({
                      ok: true,
                      text: `Refreshed WoT (${list.length} top 2-hop accounts ready).`,
                    })
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-50 text-[11px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {wotCrawling ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  Refresh WoT now
                </button>
              </div>
              {wotCrawling && (
                <div className="w-full h-1.5 rounded-full bg-[#1d1f29] overflow-hidden">
                  <div
                    className="h-full bg-[#e8590c] transition-all duration-200"
                    style={{ width: `${wotCrawlProgress}%` }}
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-[#15161c] border border-[#232530] flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-white">Min follow vouches</div>
                  <div className="text-[11px] text-[#8c8a82]">Follows endorsing a 2-hop account</div>
                </div>
                <select
                  aria-label="Minimum follow vouches for 2-hop trust"
                  value={settings.wotMinVouches}
                  onChange={(e) => {
                    const val = Number(e.target.value)
                    settings.setWotMinVouches(val)
                    useNostrStore.setState({
                      extendedAuthors: getWotAuthorsForThreshold(wotEntries, val, 250),
                    })
                  }}
                  className="px-2 py-1 rounded-lg bg-[#0e0e11] border border-[#2a2d3a] text-white text-xs cursor-pointer"
                >
                  <option value={1}>1+ follow</option>
                  <option value={2}>2+ follows</option>
                  <option value={3}>3+ follows</option>
                  <option value={5}>5+ follows</option>
                </select>
              </div>

              <div className="p-3 rounded-xl bg-[#15161c] border border-[#232530] flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-white">Auto-refresh cadence</div>
                  <div className="text-[11px] text-[#8c8a82]">Background IndexedDB refresh</div>
                </div>
                <select
                  aria-label="Web of Trust auto-refresh cadence"
                  value={settings.wotAutoRefreshHours}
                  onChange={(e) => settings.setWotAutoRefreshHours(Number(e.target.value))}
                  className="px-2 py-1 rounded-lg bg-[#0e0e11] border border-[#2a2d3a] text-white text-xs cursor-pointer"
                >
                  <option value={12}>Every 12h</option>
                  <option value={24}>Every 24h</option>
                  <option value={72}>Every 72h</option>
                  <option value={0}>Manual only</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                disabled={wotCachedCount === 0}
                onClick={() => {
                  const json = wotExportJson()
                  if (!json) return
                  const blob = new Blob([json], { type: 'application/json' })
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url
                  a.download = `firewisp-wot-${pubkey.slice(0, 8)}.json`
                  a.click()
                  URL.revokeObjectURL(url)
                  setWotStatusMsg({ ok: true, text: 'Exported WoT snapshot JSON.' })
                }}
                className="px-2.5 py-1.5 rounded-lg bg-[#15161c] hover:bg-[#1e212c] border border-[#2a2d3a] text-[#d4d2cb] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#f59f00]" />
                Export JSON
              </button>

              <button
                type="button"
                onClick={() => wotFileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg bg-[#15161c] hover:bg-[#1e212c] border border-[#2a2d3a] text-[#d4d2cb] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-emerald-400" />
                Import JSON
              </button>
              <input
                ref={wotFileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  try {
                    const text = await file.text()
                    const res = await wotImportJson(pubkey, text)
                    if (!res.ok) {
                      setWotStatusMsg({ ok: false, text: res.error || 'Import failed.' })
                    } else {
                      setWotStatusMsg({
                        ok: true,
                        text: `Imported ${res.count.toLocaleString()} WoT entries into IndexedDB.`,
                      })
                    }
                  } catch {
                    setWotStatusMsg({ ok: false, text: 'Failed to read WoT JSON file.' })
                  }
                }}
              />

              <button
                type="button"
                disabled={wotCachedCount === 0}
                onClick={async () => {
                  await wotClearCache(pubkey)
                  useNostrStore.setState({ extendedAuthors: [] })
                  setWotStatusMsg({ ok: true, text: 'Cleared local WoT IndexedDB cache.' })
                }}
                className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear cached WoT
              </button>
            </div>

            {wotStatusMsg && (
              <p className={`text-[11px] ${wotStatusMsg.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                {wotStatusMsg.text}
              </p>
            )}
          </>
        ) : (
          <p className="text-xs text-[#8c8a82]">Sign in to build and cache your personal Web of Trust.</p>
        )}

        <div className="pt-2 border-t border-[#20222c] space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#9a9890]">
            App-Wide WoT Filters
          </div>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
            <span>Prioritize WoT replies first in Threads</span>
            <input
              type="checkbox"
              checked={settings.wotPrioritizeReplies}
              onChange={(e) => settings.setWotPrioritizeReplies(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
            <span>WoT only: Notifications</span>
            <input
              type="checkbox"
              checked={settings.wotFilterNotifications}
              onChange={(e) => settings.setWotFilterNotifications(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
            <span>WoT only: Search results</span>
            <input
              type="checkbox"
              checked={settings.wotFilterSearch}
              onChange={(e) => settings.setWotFilterSearch(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
            <span>WoT only: Zapped feed</span>
            <input
              type="checkbox"
              checked={settings.wotFilterZapped}
              onChange={(e) => settings.setWotFilterZapped(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
            <span>WoT only: Explore feed</span>
            <input
              type="checkbox"
              checked={settings.wotFilterExplore}
              onChange={(e) => settings.setWotFilterExplore(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>
        </div>

        <div className="pt-2 border-t border-[#20222c] space-y-2.5 text-xs">
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="font-medium text-white">NIP-85 Trusted Assertions (Advanced)</div>
              <div className="text-[11px] text-[#8c8a82]">
                Optional external or self-hosted kind-30382 trust rank (e.g. Brainstorm / Vertex / personal relay).
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.nip85Enabled}
              onChange={(e) => settings.setNip85Enabled(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>

          {settings.nip85Enabled && (
            <div className="p-3 rounded-xl bg-[#0e0f14] border border-[#232530] space-y-2">
              <div className="space-y-1">
                <label className="block text-[11px] text-[#9a9890]">
                  Provider Pubkey (hex or npub1…)
                </label>
                <input
                  type="text"
                  value={nip85ProviderInput}
                  onChange={(e) => setNip85ProviderInput(e.target.value)}
                  placeholder="npub1… or 64-char hex pubkey"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#15161c] border border-[#2a2d3a] text-white font-mono text-[11px] focus:outline-none focus:border-[#e8590c]"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-[#9a9890]">
                  Assertion Relay URL (wss://… or local ws://127.0.0.1:4869)
                </label>
                <input
                  type="text"
                  value={nip85RelayInput}
                  onChange={(e) => setNip85RelayInput(e.target.value)}
                  placeholder="wss://nip85.example.com or ws://127.0.0.1:4869"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#15161c] border border-[#2a2d3a] text-white font-mono text-[11px] focus:outline-none focus:border-[#e8590c]"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-[11px] text-[#9a9890]">
                  <span>Min Rank (1–100):</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={settings.nip85MinRank}
                    onChange={(e) => settings.setNip85MinRank(Number(e.target.value) || 20)}
                    className="w-16 px-2 py-1 rounded bg-[#15161c] border border-[#2a2d3a] text-white text-xs"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => {
                    const okPk = settings.setNip85ProviderPubkey(nip85ProviderInput)
                    if (!okPk) {
                      setNip85Status({ ok: false, text: 'Invalid provider pubkey or npub1.' })
                      return
                    }
                    const okRelay = settings.setNip85RelayUrl(nip85RelayInput)
                    if (!okRelay) {
                      setNip85Status({
                        ok: false,
                        text: 'Invalid relay URL (use wss:// or local ws://127.0.0.1 / ws://localhost).',
                      })
                      return
                    }
                    setNip85Status({ ok: true, text: 'Saved NIP-85 provider settings.' })
                  }}
                  className="px-3 py-1 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] text-white text-[11px] font-semibold cursor-pointer"
                >
                  Save NIP-85
                </button>
              </div>

              {nip85Status && (
                <p className={`text-[11px] ${nip85Status.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                  {nip85Status.text}
                </p>
              )}

              <p className="text-[11px] text-[#7c7a72]">
                Power-user tip: local mobile/desktop relays such as Citrine (<code className="text-[#c2bfb7]">ws://127.0.0.1:4869</code>), Haven, or Nostr Vault can also be added directly under Nostr Relays below.
              </p>
            </div>
          )}
        </div>
      </SettingsSection>

      {/* Backup, Export & Relay Sync */}
      <SettingsSection
        id="backup"
        title="Backup, Export (.jsonl) & Relay Sync"
        icon={Database}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            {backupEvents.length > 0 ? `${backupEvents.length} cached` : '.jsonl & relay sync'}
          </span>
        }
        isOpen={Boolean(openSections['backup'])}
        onToggle={toggleSection}
      >
        <p className="text-xs text-[#9a9890] leading-relaxed">
          Your signed Nostr events (profile, follows, mute lists, Blossom servers, notes, and articles) can be exported as a standard portable <code className="text-[#c2bfb7]">.jsonl</code> archive, synced in one click to a personal or local relay (Citrine, Haven, Nostr Vault), or restored after an accidental overwrite.
        </p>

        {!pubkey ? (
          <div className="p-3 rounded-xl bg-[#0e0f14] border border-[#232530] flex items-center justify-between gap-3 text-xs">
            <span className="text-[#9a9890]">Sign in with your Nostr account to back up or restore your events.</span>
            <button
              type="button"
              onClick={openAuthModal}
              className="px-3 py-1.5 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] text-white font-semibold shrink-0 cursor-pointer"
            >
              Sign in
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Export section */}
            <div className="p-3 rounded-xl bg-[#0e0f14] border border-[#232530] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">1. Portable File Archive</div>
                  <div className="text-[11px] text-[#8c8a82]">
                    {backupEvents.length > 0
                      ? `Cached scan: ${backupEvents.length} verified events • ${backupMediaUrls.length} unique media URLs`
                      : 'Scans your configured read, write, and NIP-65 relays (verifying every event signature).'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={handleExportBackupJsonl}
                  className="px-3 py-1.5 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-50 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {backupBusy === 'scan' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Export All Data (.jsonl)
                </button>

                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={handleDownloadMediaUrlsTxt}
                  className="px-3 py-1.5 rounded-lg bg-[#15161c] hover:bg-[#1e212c] border border-[#2a2d3a] disabled:opacity-50 text-[#d4d2cb] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#38bdf8]" />
                  Download Media URLs (.txt)
                </button>
              </div>
            </div>

            {/* 1-Click Relay Sync */}
            <div className="p-3 rounded-xl bg-[#0e0f14] border border-[#232530] space-y-2.5">
              <div>
                <div className="text-xs font-semibold text-white">2. Relay Sync (Local or Personal Relay)</div>
                <div className="text-[11px] text-[#8c8a82]">
                  Mirror your signed history to Citrine (<code className="text-[#c2bfb7]">ws://127.0.0.1:4869</code>), Haven, Nostr Vault, or your configured write relays.
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={backupSyncTarget}
                  onChange={(e) => setBackupSyncTarget(e.target.value)}
                  disabled={backupBusy !== null}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#15161c] border border-[#2a2d3a] text-white text-xs focus:outline-none focus:border-[#e8590c]"
                >
                  <option value="__all_write__">All configured write relays</option>
                  {settings.relays.map((r) => {
                    const isLocal =
                      r.url.startsWith('ws://127.0.0.1') || r.url.startsWith('ws://localhost')
                    return (
                      <option key={r.url} value={r.url}>
                        {r.url}
                        {isLocal ? ' (local)' : ''}
                      </option>
                    )
                  })}
                  <option value="__custom__">Custom relay URL…</option>
                </select>

                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={handleSyncHistoryToRelay}
                  className="px-3 py-1.5 rounded-lg bg-[#1a2232] hover:bg-[#222d42] border border-[#2e3c57] disabled:opacity-50 text-[#e2e8f0] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  {backupBusy === 'sync' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#38bdf8]" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-[#38bdf8]" />
                  )}
                  Sync My History → Relay
                </button>
              </div>

              {backupSyncTarget === '__custom__' && (
                <input
                  type="text"
                  value={backupCustomRelay}
                  onChange={(e) => setBackupCustomRelay(e.target.value)}
                  placeholder="wss://my-relay.example or ws://127.0.0.1:4869"
                  disabled={backupBusy !== null}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#15161c] border border-[#2a2d3a] text-white font-mono text-xs focus:outline-none focus:border-[#e8590c]"
                />
              )}
            </div>

            {/* Import & Replaceable List Recovery */}
            <div className="p-3 rounded-xl bg-[#0e0f14] border border-[#232530] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-white">3. Restore & Import (.jsonl)</div>
                  <div className="text-[11px] text-[#8c8a82]">
                    Verifies every cryptographic signature before offering archive rebroadcast or list recovery.
                  </div>
                </div>

                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={() => backupFileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-[#15161c] hover:bg-[#1e212c] border border-[#2a2d3a] disabled:opacity-50 text-[#d4d2cb] text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-400" />
                  Load Backup (.jsonl)
                </button>
                <input
                  ref={backupFileInputRef}
                  type="file"
                  accept=".jsonl,.ndjson,application/x-ndjson,text/plain"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) {
                      await handleImportBackupFile(file)
                    }
                  }}
                />
              </div>

              {importedBackup && importedBackup.validCount > 0 && (
                <div className="p-2.5 rounded-lg bg-[#15161c] border border-[#232530] space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#c2bfb7]">
                    <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                      <Check className="w-3.5 h-3.5" />
                      {importedBackup.validCount} verified events
                    </span>
                    <span>Notes: {importedBackup.kindCounts[1] ?? 0}</span>
                    <span>Media URLs: {importedBackup.mediaUrls.length}</span>
                    {importedBackup.latestProfileEvent && <span>Profile: kind 0</span>}
                    {importedBackup.latestFollowsEvent && (
                      <span>
                        Follows:{' '}
                        {
                          importedBackup.latestFollowsEvent.tags.filter(
                            (t) => t[0] === 'p' && t[1],
                          ).length
                        }{' '}
                        pubkeys
                      </span>
                    )}
                    {importedBackup.latestMuteEvent && <span>Mute list: kind 10000</span>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={backupBusy !== null}
                      onClick={handleRebroadcastImported}
                      className="px-2.5 py-1.5 rounded-lg bg-[#1a2232] hover:bg-[#222d42] border border-[#2e3c57] disabled:opacity-50 text-[#e2e8f0] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {backupBusy === 'import-sync' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Send className="w-3 h-3 text-[#38bdf8]" />
                      )}
                      Rebroadcast Archive to Relay
                    </button>

                    {importedBackup.latestFollowsEvent && (
                      <button
                        type="button"
                        disabled={backupBusy !== null || !signer}
                        onClick={() =>
                          importedBackup.latestFollowsEvent &&
                          handleRecoverReplaceable(importedBackup.latestFollowsEvent, 'Follows')
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#221a14] hover:bg-[#2d2118] border border-[#5a3922] disabled:opacity-50 text-[#fb923c] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore Follows (kind 3)
                      </button>
                    )}

                    {importedBackup.latestMuteEvent && (
                      <button
                        type="button"
                        disabled={backupBusy !== null || !signer}
                        onClick={() =>
                          importedBackup.latestMuteEvent &&
                          handleRecoverReplaceable(importedBackup.latestMuteEvent, 'Mute List')
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-[#221a14] hover:bg-[#2d2118] border border-[#5a3922] disabled:opacity-50 text-[#fb923c] text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore Mute List (kind 10000)
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {backupBusy && backupProgress && (
              <div className="p-2.5 rounded-lg bg-[#15161c] border border-[#2a2d3a] flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-[#d4d2cb] min-w-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e8590c] shrink-0" />
                  <span className="truncate">{backupProgress.message ?? 'Working…'}</span>
                </div>
                {(backupBusy === 'scan' || backupBusy === 'sync' || backupBusy === 'import-sync') && (
                  <button
                    type="button"
                    onClick={() => backupAbortRef.current?.abort()}
                    className="px-2 py-1 rounded bg-[#232530] hover:bg-[#2f3240] text-[#d4d2cb] text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Cancel
                  </button>
                )}
              </div>
            )}

            {backupStatus && (
              <p className={`text-xs ${backupStatus.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                {backupStatus.text}
              </p>
            )}
          </div>
        )}
      </SettingsSection>

      {/* Relays */}
      <SettingsSection
        id="relays"
        title="Nostr Relays"
        icon={Radio}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            {settings.relays.length} relays
          </span>
        }
        isOpen={Boolean(openSections['relays'])}
        onToggle={toggleSection}
      >
        <div className="flex justify-end">
          <button
            type="button"
            onClick={settings.resetRelays}
            className="text-xs text-[#9a9890] hover:text-white flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> Reset defaults
          </button>
        </div>

        <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-[#15161c] border border-[#232530] text-xs cursor-pointer">
          <div>
            <div className="font-medium text-white">NIP-65 Outbox Routing</div>
            <div className="text-[#8c8a82]">
              Route feeds and replies using authors&apos; declared NIP-65 write/read relays. Turn OFF for Strict Read Relays Only.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.outboxRoutingEnabled}
            onChange={(e) => settings.setOutboxRoutingEnabled(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <div className="space-y-1.5">
          {settings.relays.map((r) => {
            const st = relayStatuses[r.url]
            const dot =
              st === 'connected'
                ? 'bg-emerald-400'
                : st === 'connecting'
                  ? 'bg-amber-400'
                  : 'bg-[#4b4d5a]'
            return (
              <div
                key={r.url}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${relayHealthRow(st)}`}
                title={st === 'connected' ? 'Connected' : st === 'connecting' ? 'Connecting…' : 'Offline / unreachable'}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
                  <span className="font-mono truncate">{r.url}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => settings.toggleRelayMode(r.url, 'read')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                      r.read ? 'bg-[#e8590c]/20 text-[#ff922b]' : 'bg-[#20222c] text-[#7c7a72]'
                    }`}
                  >
                    R
                  </button>
                  <button
                    onClick={() => settings.toggleRelayMode(r.url, 'write')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                      r.write ? 'bg-emerald-500/20 text-emerald-300' : 'bg-[#20222c] text-[#7c7a72]'
                    }`}
                  >
                    W
                  </button>
                  <button
                    onClick={() => settings.removeRelay(r.url)}
                    className="p-1 text-[#7c7a72] hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (settings.addRelay(newRelay)) {
              setNewRelay('')
              setConfirmRelayDrop(false)
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={newRelay}
            onChange={(e) => setNewRelay(e.target.value)}
            placeholder="wss://relay.example.com"
            className="flex-1 px-3 py-2 rounded-xl bg-[#15161c] border border-[#2a2d3a] text-xs font-mono focus:outline-none focus:border-[#e8590c]"
          />
          <button
            type="submit"
            className="px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </form>

        {/* Publish NIP-65 Relay List (kind 10002) */}
        <div className="pt-1 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] text-[#8c8a82]">
              Broadcast your relay list to Nostr so all clients sync your Read/Write relays (NIP-65).
            </span>
            <button
              type="button"
              disabled={publishingRelays}
              onClick={async () => {
                if (!signer?.canSign) {
                  openAuthModal()
                  return
                }
                if (missingNip65Relays.length > 0 && !confirmRelayDrop) {
                  setConfirmRelayDrop(true)
                  return
                }
                setConfirmRelayDrop(false)
                setRelayPublishStatus(null)
                setPublishingRelays(true)
                try {
                  const res = await publishRelayList(settings.relays)
                  setRelayPublishStatus({
                    ok: true,
                    text: `Published ${res.publishedCount} relays (kind 10002) to ${res.okCount}/${res.totalRelays} relays.`,
                  })
                } catch (err) {
                  setRelayPublishStatus({
                    ok: false,
                    text: err instanceof Error ? err.message : 'Failed to publish relay list',
                  })
                } finally {
                  setPublishingRelays(false)
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
            >
              {publishingRelays ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {publishingRelays
                ? 'Publishing…'
                : confirmRelayDrop
                  ? 'Confirm Replace NIP-65'
                  : 'Publish to Nostr (kind 10002)'}
            </button>
          </div>

          {confirmRelayDrop && missingNip65Relays.length > 0 && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex items-center justify-between gap-2 flex-wrap">
              <span>
                Your current Nostr NIP-65 list has {missingNip65Relays.length} extra{' '}
                {missingNip65Relays.length === 1 ? 'relay' : 'relays'} not in the editor above. Load them first or click Confirm to replace.
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    settings.importRelays(
                      syncedNip65Relays.map((url) => ({
                        url,
                        read: userReadRelays.includes(url),
                        write: userWriteRelays.includes(url),
                      })),
                    )
                    setConfirmRelayDrop(false)
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-semibold cursor-pointer"
                >
                  Load NIP-65 first
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRelayDrop(false)}
                  className="px-2 py-1 rounded-lg bg-[#1d1f29] text-[#c2bfb7] hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {relayPublishStatus && (
            <p
              className={`text-xs ${
                relayPublishStatus.ok ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {relayPublishStatus.text}
            </p>
          )}
        </div>

        {syncedNip65Relays.length > 0 && (
          <div className="pt-2 space-y-1.5">
            <div className="text-[11px] font-medium text-[#9a9890] flex items-center justify-between gap-2 flex-wrap">
              <span>Synced from your Nostr NIP-65 list (kind 10002)</span>
              <div className="flex items-center gap-2">
                {missingNip65Relays.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      settings.importRelays(
                        syncedNip65Relays.map((url) => ({
                          url,
                          read: userReadRelays.includes(url),
                          write: userWriteRelays.includes(url),
                        })),
                      )
                      setConfirmRelayDrop(false)
                    }}
                    className="px-2 py-0.5 rounded-lg bg-[#1b1d27] hover:bg-[#252838] border border-[#2d3042] text-[10px] font-semibold text-[#ff922b] flex items-center gap-1 cursor-pointer"
                    title="Copy your published NIP-65 relays into the editable list above"
                  >
                    <Download className="w-3 h-3" />
                    Load into editor ({missingNip65Relays.length})
                  </button>
                )}
                <span className="text-[10px] text-[#6f6d66]">
                  {syncedNip65Relays.length} relays
                </span>
              </div>
            </div>
            {syncedNip65Relays.map((url) => {
              const st = relayStatuses[url]
              const dot =
                st === 'connected'
                  ? 'bg-emerald-400'
                  : st === 'connecting'
                    ? 'bg-amber-400'
                    : 'bg-[#4b4d5a]'
              const isR = userReadRelays.includes(url)
              const isW = userWriteRelays.includes(url)
              return (
                <div
                  key={url}
                  className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl border text-xs ${relayHealthRow(st)}`}
                  title={st === 'connected' ? 'Connected' : st === 'connecting' ? 'Connecting…' : 'Offline / unreachable'}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
                    <span className="font-mono truncate text-[#d4d2cb]">{url}</span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isR && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#e8590c]/15 text-[#ff922b]">
                        R
                      </span>
                    )}
                    {isW && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300">
                        W
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </SettingsSection>

      {/* Blossom media servers */}
      <SettingsSection
        id="blossom"
        title="Blossom Media Servers"
        icon={UploadCloud}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            {settings.blossomServers.length} servers
          </span>
        }
        isOpen={Boolean(openSections['blossom'])}
        onToggle={toggleSection}
      >
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[#8c8a82]">BUD-03 (kind 10063)</span>
        </div>
        <div className="space-y-1.5">
          {settings.blossomServers.map((url, idx) => (
            <div
              key={url}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#15161c] border border-[#232530] text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono truncate">{url}</span>
                {idx === 0 && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase bg-emerald-500/15 text-emerald-300 shrink-0">
                    Primary
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {idx > 0 && (
                  <button
                    type="button"
                    onClick={() => settings.setPrimaryBlossomServer(url)}
                    title="Move to top as primary Blossom server"
                    className="px-2 py-1 rounded-lg bg-[#1d1f29] hover:bg-[#262936] text-[10px] font-medium text-[#d4d2cb] hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <ArrowUp className="w-3 h-3 text-[#f59f00]" />
                    Primary
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => settings.removeBlossomServer(url)}
                  title="Remove Blossom server"
                  aria-label={`Remove Blossom server ${url}`}
                  className="p-1 text-[#7c7a72] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (settings.addBlossomServer(newBlossom)) setNewBlossom('')
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={newBlossom}
            onChange={(e) => setNewBlossom(e.target.value)}
            placeholder="https://blossom.example.com"
            className="flex-1 px-3 py-2 rounded-xl bg-[#15161c] border border-[#2a2d3a] text-xs font-mono focus:outline-none focus:border-[#e8590c]"
          />
          <button
            type="submit"
            className="px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </form>

        {/* Publish BUD-03 Blossom Server List (kind 10063) */}
        <div className="pt-1 space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] text-[#8c8a82]">
              Save this server order to Nostr so Fire Wisp Web, Android, and other clients use it automatically.
            </span>
            <button
              type="button"
              disabled={publishingBlossom || settings.blossomServers.length === 0}
              onClick={async () => {
                if (!signer?.canSign) {
                  openAuthModal()
                  return
                }
                setBlossomPublishStatus(null)
                setPublishingBlossom(true)
                try {
                  const res = await publishBlossomList(settings.blossomServers)
                  setBlossomPublishStatus({
                    ok: true,
                    text: `Published ${res.publishedCount} Blossom ${res.publishedCount === 1 ? 'server' : 'servers'} (kind 10063) to ${res.okCount}/${res.totalRelays} relays.`,
                  })
                } catch (err) {
                  setBlossomPublishStatus({
                    ok: false,
                    text: err instanceof Error ? err.message : 'Failed to publish Blossom list',
                  })
                } finally {
                  setPublishingBlossom(false)
                }
              }}
              className="px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
            >
              {publishingBlossom ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {publishingBlossom ? 'Publishing…' : 'Publish to Nostr (kind 10063)'}
            </button>
          </div>
          {blossomPublishStatus && (
            <p
              className={`text-xs ${
                blossomPublishStatus.ok ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {blossomPublishStatus.text}
            </p>
          )}
        </div>
      </SettingsSection>

      {/* NIP-13 Anti-Spam PoW */}
      <SettingsSection
        id="pow"
        title="NIP-13 Anti-Spam Proof-of-Work"
        icon={Cpu}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            {settings.notePowEnabled ? `${settings.notePowBits}b` : 'Off'} /{' '}
            {settings.reactionPowEnabled ? `${settings.reactionPowBits}b` : 'Off'}
          </span>
        }
        isOpen={Boolean(openSections['pow'])}
        onToggle={toggleSection}
      >
        <p className="text-xs text-[#8c8a82]">
          Fire Wisp Relay requires at least 12 bits of PoW on public posts and reactions. Mining
          runs in a background Web Worker.
        </p>

        <div className="space-y-3 p-3 rounded-xl bg-[#15161c] border border-[#232530]">
          <label className="flex items-center justify-between text-xs">
            <span>Note PoW ({settings.notePowBits} bits)</span>
            <input
              type="checkbox"
              checked={settings.notePowEnabled}
              onChange={(e) => settings.setNotePowEnabled(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>
          {settings.notePowEnabled && (
            <input
              type="range"
              min={12}
              max={22}
              value={settings.notePowBits}
              onChange={(e) => settings.setNotePowBits(Number(e.target.value))}
              className="w-full accent-[#e8590c]"
            />
          )}

          <label className="flex items-center justify-between text-xs pt-2 border-t border-[#232530]">
            <span>Reaction PoW ({settings.reactionPowBits} bits)</span>
            <input
              type="checkbox"
              checked={settings.reactionPowEnabled}
              onChange={(e) => settings.setReactionPowEnabled(e.target.checked)}
              className="accent-[#e8590c]"
            />
          </label>
          {settings.reactionPowEnabled && (
            <input
              type="range"
              min={8}
              max={20}
              value={settings.reactionPowBits}
              onChange={(e) => settings.setReactionPowBits(Number(e.target.value))}
              className="w-full accent-[#e8590c]"
            />
          )}
        </div>
      </SettingsSection>

      {/* Lightning NWC */}
      <SettingsSection
        id="wallet"
        title="Lightning Wallet (NWC — NIP-47)"
        icon={Wallet}
        badge={
          settings.nwcUri ? (
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-emerald-300">
              Connected
            </span>
          ) : (
            <span className="text-[11px] text-[#8c8a82]">Not connected</span>
          )
        }
        isOpen={Boolean(openSections['wallet'])}
        onToggle={toggleSection}
      >
        <p className="text-xs text-[#8c8a82]">
          Connect Alby, Primal, CoinOS, or Zeus for one-click zaps (or use WebLN / QR invoices
          without connecting a wallet). Best practice: use a spending-capped zap budget URI.
        </p>
        <div className="flex gap-2">
          <input
            type="password"
            value={nwcInput}
            onChange={(e) => {
              setNwcInput(e.target.value)
              setNwcStatus(null)
            }}
            autoComplete="off"
            spellCheck={false}
            placeholder="nostr+walletconnect://…"
            className="flex-1 px-3 py-2 rounded-xl bg-[#15161c] border border-[#2a2d3a] text-xs font-mono focus:outline-none focus:border-[#e8590c]"
          />
          <button
            type="button"
            onClick={() => {
              if (!nwcInput.trim()) {
                settings.setNwcUri('')
                setNwcStatus('Cleared NWC connection')
                return
              }
              if (!parseNwcUri(nwcInput)) {
                setNwcStatus('Invalid nostr+walletconnect:// URI')
                return
              }
              settings.setNwcUri(nwcInput, settings.nwcRememberDevice)
              setNwcStatus(
                settings.nwcRememberDevice
                  ? 'NWC wallet saved on this device until you remove it'
                  : 'NWC wallet saved for this browser tab session',
              )
            }}
            className="px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] text-xs font-semibold cursor-pointer"
          >
            Save
          </button>
          {settings.nwcUri && (
            <button
              type="button"
              onClick={() => {
                settings.setNwcUri('')
                setNwcInput('')
                setNwcStatus('Removed NWC wallet')
              }}
              className="px-3 py-2 rounded-xl bg-[#1a1c24] hover:bg-red-500/20 border border-[#2a2d3a] hover:border-red-500/40 text-xs text-red-300 cursor-pointer"
            >
              Remove
            </button>
          )}
        </div>
        <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Remember NWC wallet on this device</div>
            <div className="text-[#8c8a82]">
              {settings.nwcRememberDevice
                ? 'Stays saved across refreshes, restarts, and sign-outs until you click Remove.'
                : 'Tab session only — survives page refreshes and sign-outs, clears when you close the tab or click Remove.'}
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.nwcRememberDevice}
            onChange={(e) => settings.setNwcRememberDevice(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>
        {nwcStatus && <p className="text-xs text-[#f59f00]">{nwcStatus}</p>}
      </SettingsSection>

      {/* Muted Words, Hashtags & Users */}
      <SettingsSection
        id="mutes"
        title="Muted Words, Hashtags & Users"
        icon={VolumeX}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            {totalMutedAll > 0
              ? `${totalMutedWords} words · ${totalMutedTags} tags · ${totalMutedUsers} users`
              : 'None'}
          </span>
        }
        isOpen={Boolean(openSections['mutes'])}
        onToggle={toggleSection}
      >
        {pubkey && (
          <div className="flex items-center justify-end gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {signer?.canSign && localUnsyncedMutesCount > 0 && (
                <button
                  type="button"
                  disabled={muteListPublishing || muteListSyncStatus === 'syncing'}
                  onClick={async () => {
                    setMuteSyncMsg(null)
                    try {
                      const res = await pushLocalMutesToNostr()
                      if (res.pushedCount === 0) {
                        setMuteSyncMsg('All local mutes are already in your Nostr kind-10000 list.')
                      } else {
                        setMuteSyncMsg(
                          `Encrypted & synced ${res.pushedCount} local ${res.pushedCount === 1 ? 'entry' : 'entries'} to Nostr (${res.okCount}/${res.totalRelays} relays).`,
                        )
                      }
                    } catch (err) {
                      setMuteSyncMsg(
                        err instanceof Error ? err.message : 'Failed to sync local mutes to Nostr',
                      )
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-50 text-white text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  {muteListPublishing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Send className="w-3 h-3" />
                  )}
                  Sync {localUnsyncedMutesCount} Local → Nostr
                </button>
              )}
              <button
                type="button"
                disabled={muteListSyncStatus === 'syncing' || muteListPublishing}
                onClick={async () => {
                  setMuteSyncMsg(null)
                  const res = await syncMuteList(pubkey)
                  if (res.status === 'locked') {
                    setMuteSyncMsg(
                      'Encrypted Nostr mute list found, but your signer did not decrypt it (approve NIP-44/NIP-04 in your extension or sign in with a signing key).',
                    )
                  } else if (res.status === 'empty') {
                    setMuteSyncMsg('No kind-10000 mute list found on your connected relays.')
                  } else {
                    setMuteSyncMsg(
                      `Synced from Nostr: ${res.privateCount} encrypted private + ${res.publicCount} public muted users.`,
                    )
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-[#1d1f29] hover:bg-[#262936] disabled:opacity-50 border border-[#2a2d3a] text-[11px] font-medium text-[#d4d2cb] hover:text-white flex items-center gap-1.5 cursor-pointer"
              >
                {muteListSyncStatus === 'syncing' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#f59f00]" />
                ) : (
                  <RotateCcw className="w-3 h-3 text-[#f59f00]" />
                )}
                {muteListSyncStatus === 'syncing' ? 'Syncing…' : 'Sync Nostr Mute List'}
              </button>
            </div>
          </div>
        )}
        <p className="text-[11px] text-[#8c8a82]">
          {signer?.canSign
            ? 'Global Nostr sync enabled (NIP-51 kind 10000): blocking users, hashtags, and words/domains automatically encrypts (NIP-44) and syncs across your Nostr clients while preserving all existing entries.'
            : 'Sign in with a signing key to sync blocks, muted hashtags, and muted words globally via encrypted Nostr kind 10000.'}
        </p>
        {muteListSyncStatus === 'locked' && muteListHasRemoteEncrypted && (
          <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">
            Your Nostr account has an encrypted private mute list (kind 10000) that hasn&apos;t been decrypted yet. Click <strong>Sync Nostr Mute List</strong> and approve decryption in your signer so new blocks merge safely without overwriting it.
          </p>
        )}
        {muteSyncMsg && <p className="text-xs text-[#f59f00]">{muteSyncMsg}</p>}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (newMuteTag.trim()) {
              void muteHashtagGlobal(newMuteTag)
              setNewMuteTag('')
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={newMuteTag}
            onChange={(e) => setNewMuteTag(e.target.value)}
            placeholder="Mute #hashtag…"
            className="flex-1 px-3 py-2 rounded-xl bg-[#15161c] border border-[#2a2d3a] text-xs focus:outline-none focus:border-[#e8590c]"
          />
          <button
            type="submit"
            disabled={muteListPublishing}
            className="px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] disabled:opacity-50 text-xs font-semibold cursor-pointer"
          >
            Mute
          </button>
        </form>
        <div className="space-y-1">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (newMuteWord.trim().length >= 2) {
                void muteWordGlobal(newMuteWord)
                setNewMuteWord('')
              }
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={newMuteWord}
              onChange={(e) => setNewMuteWord(e.target.value)}
              placeholder="Mute word or domain… (e.g. evmnest)"
              className="flex-1 px-3 py-2 rounded-xl bg-[#15161c] border border-[#2a2d3a] text-xs focus:outline-none focus:border-[#e8590c]"
            />
            <button
              type="submit"
              disabled={muteListPublishing || newMuteWord.trim().length < 2}
              className="px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              Mute word
            </button>
          </form>
          <p className="text-[11px] text-[#8c8a82]">
            Hides matching posts, replies, quotes &amp; live chat across all relays (case-insensitive).
          </p>
        </div>
        {settings.mutedHashtags.length > 0 && (
          <div className="rounded-xl bg-[#15161c] border border-[#232530] overflow-hidden">
            <button
              type="button"
              onClick={() => setMutedTagsOpen((o) => !o)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-[#d4d2cb] hover:bg-white/[0.03] cursor-pointer"
            >
              <span>Muted hashtags — Local &amp; Public ({settings.mutedHashtags.length})</span>
              <ChevronDown
                className={`w-4 h-4 text-[#8c8a82] transition-transform ${mutedTagsOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {mutedTagsOpen && (
              <div className="px-3 pb-3 pt-1 flex flex-wrap gap-1.5 border-t border-[#20222c] max-h-48 overflow-y-auto">
                {settings.mutedHashtags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => void unmuteHashtagGlobal(tag)}
                    className="px-2.5 py-1 rounded-full bg-[#1a1c24] border border-[#2d3040] text-xs text-[#d4d2cb] hover:border-red-400 cursor-pointer"
                  >
                    #{tag} ×
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {settings.mutedPubkeys.length > 0 && (
          <div className="rounded-xl bg-[#15161c] border border-[#232530] overflow-hidden">
            <button
              type="button"
              onClick={() => setMutedUsersOpen((o) => !o)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-[#d4d2cb] hover:bg-white/[0.03] cursor-pointer"
            >
              <span>Blocked / Muted users — Local &amp; Public ({settings.mutedPubkeys.length})</span>
              <ChevronDown
                className={`w-4 h-4 text-[#8c8a82] transition-transform ${mutedUsersOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {mutedUsersOpen && (
              <div className="divide-y divide-[#20222c] border-t border-[#20222c] max-h-64 overflow-y-auto">
                {settings.mutedPubkeys.map((pk) => {
                  const p = profiles[pk]
                  let npub = pk
                  try {
                    npub = nip19.npubEncode(pk)
                  } catch {
                    // keep hex
                  }
                  const label = p?.display_name || p?.name
                  return (
                    <div
                      key={pk}
                      className="flex items-center justify-between gap-2 text-xs px-3 py-2"
                    >
                      <div className="min-w-0">
                        {label && <div className="text-[#f4f1ea] font-medium truncate">{label}</div>}
                        <div className="font-mono text-[11px] text-[#8c8a82] truncate">
                          {npub.slice(0, 26)}…
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void unblockPubkey(pk, label)}
                        className="text-red-400 hover:text-red-300 hover:underline shrink-0 cursor-pointer"
                      >
                        Unblock
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
        {totalPrivateMutesCount > 0 && (
          <div className="rounded-xl bg-[#15161c] border border-emerald-500/25 overflow-hidden">
            <button
              type="button"
              onClick={() => setPrivateMutedUsersOpen((o) => !o)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-[#d4d2cb] hover:bg-white/[0.03] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                Encrypted Private Mutes — Nostr kind-10000 ({totalPrivateMutesCount})
              </span>
              <ChevronDown
                className={`w-4 h-4 text-[#8c8a82] transition-transform ${privateMutedUsersOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {privateMutedUsersOpen && (
              <div className="divide-y divide-[#20222c] border-t border-[#20222c] max-h-72 overflow-y-auto">
                <div className="px-3 py-1.5 text-[11px] text-[#8c8a82] bg-[#111218]">
                  Encrypted with NIP-44 on Nostr (kind 10000) · Decrypted in RAM only (never saved to localStorage). Unblocking syncs across all clients.
                </div>
                {settings.privateMutedHashtags.length > 0 && (
                  <div className="px-3 py-2 space-y-1.5">
                    <div className="text-[11px] text-[#9a9890] font-medium">
                      Private muted hashtags ({settings.privateMutedHashtags.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {settings.privateMutedHashtags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => void unmuteHashtagGlobal(tag)}
                          className="px-2 py-0.5 rounded-full bg-[#1a1c24] border border-emerald-500/25 text-[11px] text-[#d4d2cb] hover:border-red-400 cursor-pointer"
                        >
                          #{tag} ×
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {settings.privateMutedWords.length > 0 && (
                  <div className="px-3 py-2 space-y-1.5">
                    <div className="text-[11px] text-[#9a9890] font-medium">
                      Private muted words ({settings.privateMutedWords.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {settings.privateMutedWords.map((word) => (
                        <button
                          key={word}
                          type="button"
                          onClick={() => void unmuteWordGlobal(word)}
                          className="px-2 py-0.5 rounded-full bg-[#1a1c24] border border-emerald-500/25 text-[11px] text-[#d4d2cb] hover:border-red-400 cursor-pointer"
                        >
                          {word} ×
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {settings.privateMutedPubkeys.map((pk) => {
                  const p = profiles[pk]
                  let npub = pk
                  try {
                    npub = nip19.npubEncode(pk)
                  } catch {
                    // keep hex
                  }
                  const label = p?.display_name || p?.name
                  return (
                    <div
                      key={pk}
                      className="flex items-center justify-between gap-2 text-xs px-3 py-2"
                    >
                      <div className="min-w-0">
                        {label && <div className="text-[#f4f1ea] font-medium truncate">{label}</div>}
                        <div className="font-mono text-[11px] text-[#8c8a82] truncate">
                          {npub.slice(0, 26)}…
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void unblockPubkey(pk, label)}
                        className="text-red-400 hover:text-red-300 hover:underline shrink-0 cursor-pointer"
                      >
                        Unblock
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )}
        {settings.mutedWords.length > 0 && (
          <div className="rounded-xl bg-[#15161c] border border-[#232530] p-3 space-y-2">
            <div className="text-xs font-medium text-[#d4d2cb]">
              Muted words ({settings.mutedWords.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {settings.mutedWords.map((word) => (
                <button
                  key={word}
                  type="button"
                  onClick={() => void unmuteWordGlobal(word)}
                  className="px-2.5 py-1 rounded-full bg-[#1a1c24] border border-[#2d3040] text-xs text-[#d4d2cb] hover:border-red-400 cursor-pointer"
                >
                  {word} ×
                </button>
              ))}
            </div>
          </div>
        )}
      </SettingsSection>

      <SettingsSection
        id="privacy"
        title="Privacy & Key Backup"
        icon={Shield}
        badge={
          <span className="text-[11px] text-[#8c8a82]">
            Spam filter {settings.spamFilterEnabled ? 'on' : 'off'}
          </span>
        }
        isOpen={Boolean(openSections['privacy'])}
        onToggle={toggleSection}
      >

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Anti-spam filter in Explore</div>
            <div className="text-[#8c8a82]">
              Filters bot floods, invisible-char spam, hashtag/mention stuffing, and scam links.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.spamFilterEnabled}
            onChange={(e) => settings.setSpamFilterEnabled(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Hide stray replies in Explore</div>
            <div className="text-[#8c8a82]">
              Show top-level notes in Explore instead of out-of-context reply spam.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.hideRepliesInExplore}
            onChange={(e) => settings.setHideRepliesInExplore(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Strict PoW-only Explore (12+ bits)</div>
            <div className="text-[#8c8a82]">
              Only show notes in Explore with verified NIP-13 Proof-of-Work (zero bot spam).
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.requirePowInExplore}
            onChange={(e) => settings.setRequirePowInExplore(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Include Fire Wisp client tag on posts</div>
            <div className="text-[#8c8a82]">
              Turn OFF to omit the NIP-89 client tag from your published notes.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.clientTagEnabled}
            onChange={(e) => settings.setClientTagEnabled(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">
              Stamp Bitcoin block height on posts, replies &amp; reactions
            </div>
            <div className="text-[#8c8a82]">
              Adds a standard NIP-01 blockheight tag from /api/block-height so Fire Wisp displays the Bitcoin block beside the timestamp.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.blockHeightTagEnabled}
            onChange={(e) => settings.setBlockHeightTagEnabled(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-[#15161c] border border-[#232530] cursor-pointer">
          <div>
            <div className="font-medium text-white">Auto-load external media in DMs</div>
            <div className="text-[#8c8a82]">
              OFF by default to protect your IP address — encrypted DM images and videos require a click to reveal.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.dmAutoLoadMedia}
            onChange={(e) => settings.setDmAutoLoadMedia(e.target.checked)}
            className="accent-[#e8590c]"
          />
        </label>

        {signer?.exportSecretKey && (
          <div className="p-3.5 rounded-xl bg-[#15161c] border border-[#232530] space-y-2.5">
            <div className="text-xs font-semibold">Export NIP-49 Encrypted Key (ncryptsec1)</div>
            <div className="flex gap-2">
              <input
                type="password"
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="Passphrase (min 8 chars)"
                className="flex-1 px-3 py-2 rounded-lg bg-[#0e0e11] border border-[#2a2d3a] text-xs"
              />
              <button
                onClick={() => {
                  setExportErr(null)
                  try {
                    setExported(exportNcryptsec(exportPass))
                  } catch (e) {
                    setExportErr(e instanceof Error ? e.message : String(e))
                  }
                }}
                className="px-3 py-2 rounded-lg bg-[#e8590c] text-xs font-semibold cursor-pointer"
              >
                Encrypt
              </button>
            </div>
            {exportErr && <p className="text-xs text-red-400">{exportErr}</p>}
            {exported && (
              <div className="flex items-center gap-2">
                <code className="flex-1 text-[11px] text-emerald-300 truncate bg-[#0e0e11] px-2 py-1 rounded">
                  {exported}
                </code>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(exported)
                      setCopied(true)
                      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
                      copyTimerRef.current = setTimeout(() => {
                        copyTimerRef.current = null
                        setCopied(false)
                      }, 1800)
                    } catch {
                      useNostrStore.getState().setToast('Clipboard permission unavailable')
                    }
                  }}
                  className="px-2.5 py-1 rounded bg-[#1d1f29] text-xs flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        )}

        {hasVault && (
          <button
            onClick={clearEncryptedVault}
            className="text-xs text-red-300 hover:underline cursor-pointer"
          >
            Remove saved encrypted browser vault
          </button>
        )}
      </SettingsSection>

      {/* Fire Wisp for Android */}
      <SettingsSection
        id="android"
        title="Fire Wisp for Android"
        icon={Smartphone}
        badge={<span className="text-[11px] text-[#8c8a82]">APK · Zapstore</span>}
        isOpen={Boolean(openSections['android'])}
        onToggle={toggleSection}
      >
        <div className="p-3.5 rounded-2xl bg-[#15161c] border border-[#232530] space-y-3">
          <p className="text-xs text-[#9a9890] leading-relaxed">
            Built-in fail-closed Tor, Amber signer, NIP-49 backups, and a self-custodial Lightning
            wallet.
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={ANDROID_APP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[160px] px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] text-xs font-semibold text-center text-white flex items-center justify-center gap-1.5 transition"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Download APK
            </a>
            <a
              href={ZAPSTORE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[160px] px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-medium text-center text-[#d4d2cb] flex items-center justify-center gap-1.5 transition"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Also on Zapstore
            </a>
          </div>
        </div>
      </SettingsSection>

      {/* Zap the Developer */}
      <SettingsSection
        id="zap-dev"
        title="Zap the Developer"
        icon={Zap}
        badge={<span className="text-[11px] text-[#f59f00]">{DEVELOPER_NAME} ⚡</span>}
        isOpen={Boolean(openSections['zap-dev'])}
        onToggle={toggleSection}
      >
        <div className="p-3.5 rounded-2xl bg-[#15161c] border border-[#232530] space-y-3">
          <div className="flex items-center gap-3">
            <Avatar
              src={devProfile?.picture}
              pubkey={DEVELOPER_PUBKEY}
              name={DEVELOPER_NAME}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-white">{DEVELOPER_NAME}</div>
              <div className="text-[11px] text-[#f59f00] truncate">{devLud16}</div>
              <div className="text-[10px] font-mono text-[#7c7a72] truncate">
                {DEVELOPER_NPUB}
              </div>
            </div>
          </div>

          <p className="text-xs text-[#9a9890] leading-relaxed">
            Enjoying Fire Wisp? Send a Lightning zap to support ongoing web &amp; Android development, relays, and new features.
          </p>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setDevZapOpen(true)}
              className="flex-1 min-w-[160px] px-3.5 py-2 rounded-xl bg-[#f59f00] hover:bg-[#eab308] text-xs font-bold text-[#14151e] flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Zap className="w-3.5 h-3.5" />
              Zap {DEVELOPER_NAME}
            </button>
            <Link
              to={`/p/${DEVELOPER_PUBKEY}`}
              className="flex-1 min-w-[160px] px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-medium text-center text-[#d4d2cb] flex items-center justify-center gap-1.5 transition"
            >
              View Profile
            </Link>
          </div>
        </div>

        {devZapOpen && (
          <Suspense fallback={null}>
            <ZapModal
              recipientPubkey={DEVELOPER_PUBKEY}
              recipientName={DEVELOPER_NAME}
              lud16={devLud16}
              onClose={() => setDevZapOpen(false)}
            />
          </Suspense>
        )}
      </SettingsSection>
    </div>
  )
}
