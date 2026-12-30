import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import {
  Radio,
  Upload,
  Cpu,
  VolumeX,
  Shield,
  ShieldCheck,
  LayoutGrid,
  ChevronDown,
  Plus,
  Trash2,
  RotateCcw,
  Copy,
  Check,
  Download,
  Loader2,
  Send,
  List,
  Database,
  X,
  Zap,
  Activity,
  Cloud,
  Globe,
  Info,
  Palette,
  Smartphone,
  Wallet,
} from 'lucide-react'
import { AboutSection } from '../components/settings/AboutSection'
import { AndroidSection } from '../components/settings/AndroidSection'
import { AppearanceSection } from '../components/settings/AppearanceSection'
import { SettingsContextInspector } from '../components/settings/SettingsContextInspector'
import { TranslationSection } from '../components/settings/TranslationSection'
import { BlossomSection } from '../components/settings/BlossomSection'
import { DmRelaysCard } from '../components/settings/DmRelaysCard'
import { PowSection } from '../components/settings/PowSection'
import { useT } from '../lib/i18n'
import {
  getRelayHealthRating,
  getUnhealthyRelays,
  RelayHealthBadge,
  relayHealthDotClass,
  relayHealthRowBg,
  relayUrlChipClass,
  useRelayHealthVersion,
} from '../components/settings/RelayHealthBadge'
import { ReplaceableListAlertBanner } from '../components/ReplaceableListAlertBanner'
import { SettingsSection, type SettingsGroupAccent } from '../components/settings/SettingsSection'
import { WalletSection } from '../components/settings/WalletSection'
import { WotSocialGraphPanel } from '../components/settings/WotSocialGraphPanel'
import { WotStatsCard } from '../components/settings/WotStatsCard'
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
import {
  fetchHiddenWordsList,
  parseHiddenWordsListRef,
} from '../lib/nostr/hiddenWordsLists'
import { MAX_REPLY_BOT_SECONDS } from '../lib/nostr/spamFilter'
import { nostrPool } from '../lib/nostr/pool'
import { probeRelaysBatch } from '../lib/nostr/relayHealthProbe'
import { Nip07Signer } from '../lib/nostr/signer'
import {
  getWotAuthorsForThreshold,
  KIND_NIP85_PROVIDER_LIST,
  NIP85_BRAINSTORM_RELAY,
  parseNip85ProviderListEvent,
} from '../lib/nostr/wot'
import { hasSavedVaultForPubkey, useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { sanitizePublicRelayUrl, sanitizeRelayUrl } from '../lib/sanitize'

type SettingsGroupId = 'all' | SettingsGroupAccent

const SETTINGS_GROUP_PILLS: ReadonlyArray<{
  id: SettingsGroupId
  label: string
  dotClass?: string
}> = [
  { id: 'all', label: 'All' },
  { id: 'interface', label: 'Interface', dotClass: 'bg-fw-primary' },
  { id: 'network', label: 'Network & Zaps', dotClass: 'bg-sky-400' },
  { id: 'safety', label: 'Safety & Data', dotClass: 'bg-emerald-400' },
  { id: 'apps', label: 'Apps', dotClass: 'bg-violet-400' },
]

const GROUP_HEADER_BARS: Record<
  SettingsGroupAccent,
  { title: string; barClass: string; textClass: string }
> = {
  interface: {
    title: 'Interface & Personalization',
    barClass: 'bg-fw-primary',
    textClass: 'text-fw-accent-text',
  },
  network: {
    title: 'Network, Media & Zaps',
    barClass: 'bg-sky-500 dark:bg-sky-400',
    textClass: 'text-sky-800 dark:text-sky-400',
  },
  safety: {
    title: 'Trust, Safety & Data',
    barClass: 'bg-emerald-400',
    textClass: 'text-fw-success-text',
  },
  apps: {
    title: 'Apps & Info',
    barClass: 'bg-violet-500 dark:bg-violet-400',
    textClass: 'text-violet-800 dark:text-violet-400',
  },
}

function SettingsGroupBanner({
  group,
  isOpen,
  onToggle,
}: {
  group: SettingsGroupAccent
  isOpen: boolean
  onToggle: (group: SettingsGroupAccent) => void
}) {
  const cfg = GROUP_HEADER_BARS[group]
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={() => onToggle(group)}
      className="w-full px-4 py-2.5 bg-fw-surface-1/60 hover:bg-fw-surface-2/70 transition flex items-center justify-between gap-2 text-left cursor-pointer"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span aria-hidden="true" className={`w-2 h-2 rounded-full shrink-0 ${cfg.barClass}`} />
        <h2 className={`text-[11px] font-bold uppercase tracking-wider ${cfg.textClass}`}>
          {cfg.title}
        </h2>
      </div>
      <ChevronDown
        className={`w-4 h-4 text-fw-muted transition-transform shrink-0 ${
          isOpen ? 'rotate-180' : ''
        }`}
      />
    </button>
  )
}

export function SettingsPage() {
  const t = useT()
  const settings = useSettingsStore()
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
  const userDmRelays = useNostrStore((s) => s.userDmRelays)
  useRelayHealthVersion()
  const follows = useNostrStore((s) => s.follows)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const publishRelayList = useNostrStore((s) => s.publishRelayList)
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
  const userEmojiPacks = useNostrStore((s) => s.userEmojiPacks)
  const userEmojiPacksLoading = useNostrStore((s) => s.userEmojiPacksLoading)
  const loadUserEmojiPacks = useNostrStore((s) => s.loadUserEmojiPacks)
  const signer = useAuthStore((s) => s.signer)
  const pubkey = useAuthStore((s) => s.pubkey)
  const authMethod = useAuthStore((s) => s.method)
  const savedAccountsCount = useAuthStore((s) => s.accounts.length)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const hasVault = useAuthStore((s) => s.hasEncryptedVault)
  const exportNcryptsecAsync = useAuthStore((s) => s.exportNcryptsecAsync)
  const clearEncryptedVault = useAuthStore((s) => s.clearEncryptedVault)
  const hardLogout = useAuthStore((s) => s.hardLogout)

  const [newRelay, setNewRelay] = useState('')
  const [newMuteTag, setNewMuteTag] = useState('')
  const [newMuteWord, setNewMuteWord] = useState('')
  const [wordListInput, setWordListInput] = useState('')
  const [wordListBusy, setWordListBusy] = useState(false)
  const [wordListStatus, setWordListStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [activeGroup, setActiveGroup] = useState<SettingsGroupId>('all')
  const [openGroups, setOpenGroups] = useState<Record<SettingsGroupAccent, boolean>>({
    interface: true,
    network: true,
    safety: true,
    apps: true,
  })
  const toggleGroup = (group: SettingsGroupAccent) =>
    setOpenGroups((prev) => ({ ...prev, [group]: !prev[group] }))
  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => ({
    appearance: true,
  }))
  const [selectedRailSection, setSelectedRailSection] = useState<string>('appearance')
  const [isDesktopLg, setIsDesktopLg] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  )
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(min-width: 1024px)')
    const onChange = () => setIsDesktopLg(mq.matches)
    onChange()
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const toggleSection = (id: string) => {
    setSelectedRailSection(id)
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }))
  }
  const selectStudioSection = (id: string, group: SettingsGroupAccent) => {
    setSelectedRailSection(id)
    setActiveGroup(group)
    setOpenGroups((prev) => ({ ...prev, [group]: true }))
    setOpenSections({ [id]: true })
  }
  const showGroup = (group: SettingsGroupAccent) =>
    isDesktopLg ? true : activeGroup === 'all' || activeGroup === group
  const showStudioSection = (id: string) => !isDesktopLg || selectedRailSection === id
  const isSectionOpen = (id: string) =>
    isDesktopLg ? selectedRailSection === id : Boolean(openSections[id])
  const [mutedUsersOpen, setMutedUsersOpen] = useState(false)
  const [privateMutedUsersOpen, setPrivateMutedUsersOpen] = useState(false)
  const [mutedTagsOpen, setMutedTagsOpen] = useState(false)
  const [muteSyncMsg, setMuteSyncMsg] = useState<string | null>(null)
  const [publishingRelays, setPublishingRelays] = useState(false)
  const [relayPublishStatus, setRelayPublishStatus] = useState<{ ok: boolean; text: string } | null>(null)
  const [confirmRelayDrop, setConfirmRelayDrop] = useState(false)
  const [probingRelays, setProbingRelays] = useState(false)
  const [relayProbeProgress, setRelayProbeProgress] = useState<{ done: number; total: number } | null>(null)
  const [relayProbeSummary, setRelayProbeSummary] = useState<string | null>(null)
  const relayProbeAbortRef = useRef<AbortController | null>(null)
  const wotEntries = useWotStore((s) => s.entries)
  const wotHop3Entries = useWotStore((s) => s.hop3Entries)
  const wotMuteCounts = useWotStore((s) => s.muteCounts)
  const wotCrawlMethod = useWotStore((s) => s.crawlMethod)
  const wotUpdatedAt = useWotStore((s) => s.updatedAt)
  const wotFollowsCrawled = useWotStore((s) => s.followsCrawled)
  const wotCrawling = useWotStore((s) => s.crawling)
  const wotCrawlProgress = useWotStore((s) => s.crawlProgress)
  const wotRefresh = useWotStore((s) => s.refreshWotGraph)
  const wotImportJson = useWotStore((s) => s.importSnapshotJson)
  const wotExportJson = useWotStore((s) => s.exportSnapshotJson)
  const wotClearCache = useWotStore((s) => s.clearLocalCache)
  const wotHistory = useWotStore((s) => s.history)
  const wotClearHistory = useWotStore((s) => s.clearHistory)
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
  const [archivalRelayInput, setArchivalRelayInput] = useState(settings.archivalRelay)
  const [archivalRelayMsg, setArchivalRelayMsg] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    setArchivalRelayInput(settings.archivalRelay)
  }, [settings.archivalRelay])

  const [searchParams, setSearchParams] = useSearchParams()
  const requestedSection = searchParams.get('section')
  const autoCheckHealth = searchParams.get('checkHealth') === '1'
  const autoCheckedRef = useRef(false)
  useEffect(() => {
    if (requestedSection === 'relays' || requestedSection === 'wallet') {
      setSelectedRailSection(requestedSection)
      setActiveGroup((prev) => (prev === 'all' || prev === 'network' ? prev : 'network'))
      setOpenGroups((prev) => (prev.network ? prev : { ...prev, network: true }))
      setOpenSections((prev) => (prev[requestedSection] ? prev : { ...prev, [requestedSection]: true }))
    }
  }, [requestedSection])

  useEffect(() => {
    return () => {
      backupAbortRef.current?.abort()
      relayProbeAbortRef.current?.abort()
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

  const unhealthyConfiguredRelays = getUnhealthyRelays(
    [...settings.relays.map((r) => r.url), ...syncedNip65Relays, ...userDmRelays],
    relayStatuses,
  )

  const runRelayHealthCheck = async () => {
    relayProbeAbortRef.current?.abort()
    const controller = new AbortController()
    relayProbeAbortRef.current = controller
    const targets = [
      ...settings.relays.map((r) => r.url),
      ...syncedNip65Relays,
      ...userDmRelays,
    ]
    setProbingRelays(true)
    setRelayProbeSummary(null)
    setRelayProbeProgress({ done: 0, total: new Set(targets).size })
    try {
      const res = await probeRelaysBatch(targets, {
        signal: controller.signal,
        concurrency: 4,
        timeoutMs: 4_500,
        onProgress: (done, total) => setRelayProbeProgress({ done, total }),
      })
      if (!controller.signal.aborted) {
        const healthy = res.filter((r) => r.ok).length
        const down = res.length - healthy
        setRelayProbeSummary(
          down > 0
            ? `Checked ${res.length} relays: ${healthy} healthy, ${down} unreachable.`
            : `Checked ${res.length} relays: all healthy.`,
        )
      }
    } finally {
      if (!controller.signal.aborted) {
        setProbingRelays(false)
        setRelayProbeProgress(null)
      }
    }
  }

  useEffect(() => {
    if (!autoCheckHealth || autoCheckedRef.current) return
    autoCheckedRef.current = true
    const next = new URLSearchParams(searchParams)
    next.delete('checkHealth')
    setSearchParams(next, { replace: true })
    void runRelayHealthCheck()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheckHealth])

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
    settings.showListeningNowStrip,
    settings.showBookmarksNav,
    settings.showLiveZaps,
    settings.showTopZappers,
    settings.showGlobalAudio,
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

  const [currentVaultPass, setCurrentVaultPass] = useState('')
  const [exportPass, setExportPass] = useState('')
  const [exportBusy, setExportBusy] = useState(false)
  const [exported, setExported] = useState<string | null>(null)
  const [exportErr, setExportErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const exportClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savedAccounts = useAuthStore((s) => s.accounts)
  const activeAccountHasVault = hasSavedVaultForPubkey(pubkey, savedAccounts)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      if (exportClearTimerRef.current) clearTimeout(exportClearTimerRef.current)
      setExported(null)
      setExportPass('')
      setCurrentVaultPass('')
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

  const connectedRelayCount = Object.values(relayStatuses).filter((s) => s === 'connected').length
  const totalRelayCount = Math.max(Object.keys(relayStatuses).length, settings.relays.length, 1)
  const walletConnectedCount =
    (settings.nwcUri?.trim() ? 1 : 0) + (settings.swcUri?.trim() ? 1 : 0)

  const studioNavGroups: ReadonlyArray<{
    heading: string
    group: SettingsGroupAccent
    items: ReadonlyArray<{
      id: string
      label: string
      icon: typeof Palette
      badge?: string
      badgeTone?: 'muted' | 'ok' | 'warn'
    }>
  }> = [
    {
      heading: 'Interface',
      group: 'interface',
      items: [
        { id: 'appearance', label: 'Appearance', icon: Palette },
        { id: 'language-translation', label: 'Language & Translate', icon: Globe },
        {
          id: 'feed-tabs',
          label: 'Feed & Widgets',
          icon: LayoutGrid,
          badge: `${enabledFeedOptionsCount}`,
          badgeTone: 'muted',
        },
      ],
    },
    {
      heading: 'Network & Zaps',
      group: 'network',
      items: [
        {
          id: 'relays',
          label: 'Nostr Relays',
          icon: Radio,
          badge:
            unhealthyConfiguredRelays.length > 0
              ? `${unhealthyConfiguredRelays.length} alert`
              : `${settings.relays.length}`,
          badgeTone: unhealthyConfiguredRelays.length > 0 ? 'warn' : 'muted',
        },
        {
          id: 'blossom',
          label: 'Blossom Media',
          icon: Cloud,
          badge: `${settings.blossomServers.length}`,
          badgeTone: 'muted',
        },
        {
          id: 'wallet',
          label: 'Wallets',
          icon: Wallet,
          badge: walletConnectedCount > 0 ? 'Live' : undefined,
          badgeTone: 'ok',
        },
        {
          id: 'pow',
          label: 'Proof of Work',
          icon: Cpu,
          badge: settings.notePowEnabled ? `${settings.notePowBits}b` : 'Off',
          badgeTone: 'muted',
        },
      ],
    },
    {
      heading: 'Safety & Data',
      group: 'safety',
      items: [
        { id: 'wot', label: 'Web of Trust & Spam', icon: ShieldCheck, badge: '2-Hop', badgeTone: 'ok' },
        { id: 'backup', label: 'Backup & Export', icon: Database },
        {
          id: 'mutes',
          label: 'Muted Lists',
          icon: VolumeX,
          badge: totalMutedAll > 0 ? `${totalMutedAll}` : undefined,
          badgeTone: 'muted',
        },
        { id: 'privacy', label: 'Privacy & Account', icon: Shield },
      ],
    },
    {
      heading: 'Apps & Info',
      group: 'apps',
      items: [
        { id: 'android', label: 'Fire Wisp Android', icon: Smartphone },
        { id: 'about', label: 'About', icon: Info },
      ],
    },
  ]

  return (
    <div className="min-h-dvh flex bg-fw-surface-0">
      {/* Pane 2: Settings Category Studio Rail (desktop lg+, clean without stray Lists link) */}
      <aside
        data-testid="settings-studio-rail"
        className="hidden lg:flex flex-col w-[228px] shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 px-3 py-5 sticky top-0 h-dvh overflow-y-auto fw-no-scrollbar"
      >
        <div className="px-2.5 pb-4">
          <h1 className="font-extrabold text-lg tracking-tight text-fw-text">{t('settings.title')}</h1>
          <p className="text-[11px] text-fw-muted mt-0.5">Local only · Zero telemetry</p>
        </div>

        <nav className="space-y-4 flex-1" aria-label="Settings sections">
          {studioNavGroups.map((grp) => (
            <div key={grp.heading} className="space-y-0.5">
              <div className="px-2.5 pb-1 text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
                {grp.heading}
              </div>
              {grp.items.map((item) => {
                const Icon = item.icon
                const active = selectedRailSection === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    onClick={() => selectStudioSection(item.id, grp.group)}
                    className={`w-full px-2.5 py-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                      active
                        ? 'bg-fw-surface-1 border border-fw-primary text-fw-text font-bold'
                        : 'border border-transparent text-fw-text-secondary hover:bg-fw-surface-1/80 hover:text-fw-text'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          active ? 'text-fw-accent-text' : 'text-fw-muted'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span
                        className={`text-[10px] font-bold tabular-nums shrink-0 ${
                          item.badgeTone === 'warn'
                            ? 'text-fw-warning-text'
                            : item.badgeTone === 'ok'
                              ? 'text-fw-success-text'
                              : 'text-fw-muted'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </nav>
      </aside>

      {/* Pane 3: Balanced Center Settings Canvas (capped at 740px on desktop so option cards never bloat) */}
      <div className="flex-1 min-w-0 lg:flex lg:px-4 lg:py-6">
      <div className="w-full divide-y divide-fw-outline-variant lg:divide-y-0">
      <div className="lg:hidden px-4 py-3.5 flex items-center justify-between gap-2">
        <div>
          <h1 className="font-bold text-lg">{t('settings.title')}</h1>
          <p className="text-xs text-fw-muted">
            All preferences stay strictly in your browser. Zero telemetry.
          </p>
        </div>
        {pubkey && (
          <Link
            to="/lists"
            className="px-3 py-1.5 bg-purple-500/15 hover:bg-purple-500/25 text-xs font-semibold text-fw-verified-text flex items-center gap-1.5 shrink-0 transition"
          >
            <List className="w-3.5 h-3.5" />
            {t('nav.lists')}
          </Link>
        )}
      </div>

      <ReplaceableListAlertBanner />

      {/* Category underline tabs (mobile/tablet < lg; desktop lg+ uses Settings Studio Rail) */}
      <div
        role="tablist"
        aria-label="Settings categories"
        className="lg:hidden px-4 flex flex-wrap items-center gap-1 border-b border-fw-outline-variant bg-fw-surface-1/40"
      >
        {SETTINGS_GROUP_PILLS.map((pill) => {
          const active = activeGroup === pill.id
          return (
            <button
              key={pill.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                const nextGroup = pill.id
                setActiveGroup(nextGroup)
                if (nextGroup !== 'all') {
                  setOpenGroups((prev) => (prev[nextGroup] ? prev : { ...prev, [nextGroup]: true }))
                }
              }}
              className={`px-3 py-2 border-b-2 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                active
                  ? 'border-fw-primary text-fw-text bg-fw-surface-2/40'
                  : 'border-transparent text-fw-text-secondary hover:bg-fw-surface-2/30 hover:text-fw-text'
              }`}
            >
              {pill.dotClass && (
                <span aria-hidden="true" className={`w-2 h-2 ${pill.dotClass}`} />
              )}
              <span>{pill.label}</span>
            </button>
          )
        })}
      </div>

      {/* Group 1: Interface & Personalization */}
      {showGroup('interface') && (
        <>
          {!isDesktopLg && (
            <SettingsGroupBanner
              group="interface"
              isOpen={openGroups.interface}
              onToggle={toggleGroup}
            />
          )}
          {(isDesktopLg || openGroups.interface) && (
            <>
              {showStudioSection('appearance') && (
                <AppearanceSection
                  isOpen={isSectionOpen('appearance')}
                  onToggle={toggleSection}
                />
              )}

              {showStudioSection('language-translation') && (
                <TranslationSection
                  isOpen={isSectionOpen('language-translation')}
                  onToggle={toggleSection}
                />
              )}

              {/* Feed Tabs & Widgets */}
              {showStudioSection('feed-tabs') && (
              <SettingsSection
            id="feed-tabs"
            title="Feed & Widgets"
            icon={LayoutGrid}
            accent="interface"
            badge={
              <span className="text-[11px] text-fw-muted">
                {enabledFeedOptionsCount} active
              </span>
            }
            isOpen={isSectionOpen('feed-tabs')}
            onToggle={toggleSection}
          >
        <div className="rounded-xl border border-fw-outline-variant/80 bg-fw-surface-0/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-fw-text">Right Pane 3 Widgets</h4>
            <span className="text-[11px] text-fw-muted">Spaces &amp; Listening are optional — reorder via Customize in Pane 3</span>
          </div>
          <div className="grid grid-cols-2 xl:grid-cols-3 gap-2">
          <button
            type="button"
            aria-pressed={settings.pane3Widgets.includes('hot-posts')}
            data-testid="settings-widget-hot-posts"
            onClick={() => settings.togglePane3Widget('hot-posts')}
            className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
              settings.pane3Widgets.includes('hot-posts')
                ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-fw-text">Hot Posts</span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  settings.pane3Widgets.includes('hot-posts')
                    ? 'bg-fw-primary border-fw-primary'
                    : 'bg-fw-surface-0 border-fw-outline'
                }`}
              >
                {settings.pane3Widgets.includes('hot-posts') && <span className="w-1.5 h-1.5 bg-fw-on-primary" />}
              </span>
            </div>
            <span className="block text-[10px] text-fw-muted mt-1">Compact trending notes</span>
          </button>
          <button
            type="button"
            aria-pressed={settings.pane3Widgets.includes('trending-tags')}
            data-testid="settings-widget-trending-tags"
            onClick={() => settings.togglePane3Widget('trending-tags')}
            className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
              settings.pane3Widgets.includes('trending-tags')
                ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-fw-text">Trending Tags</span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  settings.pane3Widgets.includes('trending-tags')
                    ? 'bg-fw-primary border-fw-primary'
                    : 'bg-fw-surface-0 border-fw-outline'
                }`}
              >
                {settings.pane3Widgets.includes('trending-tags') && <span className="w-1.5 h-1.5 bg-fw-on-primary" />}
              </span>
            </div>
            <span className="block text-[10px] text-fw-muted mt-1">Top hashtags</span>
          </button>
          <button
            type="button"
            aria-pressed={settings.pane3Widgets.includes('live-zaps')}
            data-testid="settings-widget-live-zaps"
            onClick={() => settings.togglePane3Widget('live-zaps')}
            className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
              settings.pane3Widgets.includes('live-zaps')
                ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-fw-text">Live Zaps</span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  settings.pane3Widgets.includes('live-zaps')
                    ? 'bg-fw-primary border-fw-primary'
                    : 'bg-fw-surface-0 border-fw-outline'
                }`}
              >
                {settings.pane3Widgets.includes('live-zaps') && <span className="w-1.5 h-1.5 bg-fw-on-primary" />}
              </span>
            </div>
            <span className="block text-[10px] text-fw-muted mt-1">Zap ticker (NIP-57)</span>
          </button>
          <button
            type="button"
            aria-pressed={settings.pane3Widgets.includes('live-now')}
            data-testid="settings-widget-live-now"
            onClick={() => settings.togglePane3Widget('live-now')}
            className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
              settings.pane3Widgets.includes('live-now')
                ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-fw-text">Live Now</span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  settings.pane3Widgets.includes('live-now')
                    ? 'bg-fw-primary border-fw-primary'
                    : 'bg-fw-surface-0 border-fw-outline'
                }`}
              >
                {settings.pane3Widgets.includes('live-now') && <span className="w-1.5 h-1.5 bg-fw-on-primary" />}
              </span>
            </div>
            <span className="block text-[10px] text-fw-muted mt-1">Live streams list</span>
          </button>
          <button
            type="button"
            aria-pressed={settings.pane3Widgets.includes('spaces')}
            data-testid="settings-widget-spaces"
            onClick={() => settings.togglePane3Widget('spaces')}
            className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
              settings.pane3Widgets.includes('spaces')
                ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-fw-text">Spaces</span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  settings.pane3Widgets.includes('spaces')
                    ? 'bg-fw-primary border-fw-primary'
                    : 'bg-fw-surface-0 border-fw-outline'
                }`}
              >
                {settings.pane3Widgets.includes('spaces') && <span className="w-1.5 h-1.5 bg-fw-on-primary" />}
              </span>
            </div>
            <span className="block text-[10px] text-fw-muted mt-1">Optional · audio rooms</span>
          </button>
          <button
            type="button"
            aria-pressed={settings.pane3Widgets.includes('listening')}
            data-testid="settings-widget-listening"
            onClick={() => settings.togglePane3Widget('listening')}
            className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
              settings.pane3Widgets.includes('listening')
                ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-xs font-bold text-fw-text">Listening</span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${
                  settings.pane3Widgets.includes('listening')
                    ? 'bg-fw-primary border-fw-primary'
                    : 'bg-fw-surface-0 border-fw-outline'
                }`}
              >
                {settings.pane3Widgets.includes('listening') && <span className="w-1.5 h-1.5 bg-fw-on-primary" />}
              </span>
            </div>
            <span className="block text-[10px] text-fw-muted mt-1">Optional · NIP-38 music</span>
          </button>
          </div>
        </div>

        <div className="rounded-xl border border-fw-outline-variant/80 bg-fw-surface-0/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-fw-text">Live Now & streams bar</h4>
            <span className="text-[11px] text-fw-muted">Live bars, audio & leaderboards</span>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Show Live Now streaming bar</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Active NIP-53 Nostr live streams on Home.
            </div>
          </div>
          <input
            id="fw-setting-show-live-now-bar"
            name="setting-show-live-now-bar"
            type="checkbox"
            checked={settings.showLiveNowBar}
            onChange={(e) => settings.setShowLiveNowBar(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Dock Live Now preview in right sidebar</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Compact card under Quick Search on desktop.
            </div>
          </div>
          <input
            id="fw-setting-live-bar-sidebar"
            name="setting-live-bar-sidebar"
            type="checkbox"
            checked={settings.liveBarPlacement === 'sidebar'}
            onChange={(e) => settings.setLiveBarPlacement(e.target.checked ? 'sidebar' : 'feed')}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Show Listening pill in Live Now bar</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Highlights Favorites &amp; Follows playing music via NIP-38.
            </div>
          </div>
          <input
            id="fw-setting-show-listening-now"
            name="setting-show-listening-now"
            type="checkbox"
            checked={settings.showListeningNowStrip}
            onChange={(e) => settings.setShowListeningNowStrip(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Show Top Zappers / Top Scrappers on live streams</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Lightning + Scruple stream leaderboard card.
            </div>
          </div>
          <input
            id="fw-setting-show-top-zappers"
            name="setting-show-top-zappers"
            type="checkbox"
            checked={settings.showTopZappers}
            onChange={(e) => settings.setShowTopZappers(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Show Global Audio deck</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Persistent 0–200% boost slider and 16-band hardware LED equalizer.
            </div>
          </div>
          <input
            id="fw-setting-show-global-audio"
            name="setting-show-global-audio"
            type="checkbox"
            checked={settings.showGlobalAudio}
            onChange={(e) => settings.setShowGlobalAudio(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
          </div>
        </div>

        <div className="rounded-xl border border-fw-outline-variant/80 bg-fw-surface-0/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-fw-text">Left navigation & clock</h4>
            <span className="text-[11px] text-fw-muted">Rail links & Bitcoin clock</span>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Show Bookmarks in menu</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Pin Bookmarks to the left nav (always accessible in Profile).
            </div>
          </div>
          <input
            id="fw-setting-show-bookmarks-nav"
            name="setting-show-bookmarks-nav"
            type="checkbox"
            checked={settings.showBookmarksNav}
            onChange={(e) => settings.setShowBookmarksNav(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Show desktop Block Clock</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Bitcoin block height under the brand header on desktop.
            </div>
          </div>
          <input
            id="fw-setting-show-block-clock"
            name="setting-show-block-clock"
            type="checkbox"
            checked={settings.showBlockClock}
            onChange={(e) => settings.setShowBlockClock(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
          </div>
        </div>

        <div className="rounded-xl border border-fw-outline-variant/80 bg-fw-surface-0/40 p-3 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-fw-text">Feed sources &amp; For You mix</h4>
            <span className="text-[11px] text-fw-muted">Blended sources for For You</span>
          </div>
        {/* Visual Card Grid 1: Pinned Extra Feed Tabs */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
              Extra feed sources
            </span>
            <span className="text-[11px] text-fw-muted">Core feeds live in left Feeds menu</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                {
                  id: 'fw-setting-show-firewisp-tab',
                  label: 'Fire Wisp Relay',
                  sub: '12b PoW feed',
                  checked: settings.showFireWispTab,
                  onChange: settings.setShowFireWispTab,
                },
                {
                  id: 'fw-setting-show-extended-tab',
                  label: 'Extended',
                  sub: '2-hop WoT',
                  checked: settings.showExtendedTab,
                  onChange: settings.setShowExtendedTab,
                },
                {
                  id: 'fw-setting-show-explore-tab',
                  label: 'Explore',
                  sub: 'Global curated',
                  checked: settings.showExploreTab,
                  onChange: settings.setShowExploreTab,
                },
                {
                  id: 'fw-setting-show-zapped-tab',
                  label: 'Zapped',
                  sub: 'Top Lightning',
                  checked: settings.showZappedTab,
                  onChange: settings.setShowZappedTab,
                },
              ] as const
            ).map((tab) => (
              <label
                key={tab.id}
                className={`p-3 rounded-[10px] cursor-pointer transition flex flex-col gap-0.5 ${
                  tab.checked
                    ? 'border border-fw-primary bg-fw-primary/[0.06] text-fw-text'
                    : 'border border-fw-outline-variant bg-fw-surface-1/60 hover:bg-fw-surface-2 text-fw-text-secondary'
                }`}
              >
                <input
                  id={tab.id}
                  type="checkbox"
                  checked={tab.checked}
                  onChange={(e) => tab.onChange(e.target.checked)}
                  className="sr-only"
                />
                <span className="text-xs font-bold">{tab.label}</span>
                <span className="text-[10px] text-fw-muted">{tab.sub}</span>
              </label>
            ))}
          </div>
        </div>
        {/* Visual Chip Mixer: For You Feed Mix */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
              For You Feed Mix
            </span>
            <span className="text-[11px] text-fw-muted">Toggle sources blended into For You</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                {
                  id: 'fw-setting-foryou-follows',
                  label: 'Follows',
                  checked: settings.forYouIncludeFollows,
                  onChange: settings.setForYouIncludeFollows,
                },
                {
                  id: 'fw-setting-foryou-extended',
                  label: '2-Hop WoT',
                  checked: settings.forYouIncludeExtended,
                  onChange: settings.setForYouIncludeExtended,
                },
                {
                  id: 'fw-setting-foryou-wot-zapped',
                  label: 'WoT Zapped',
                  checked: settings.forYouIncludeWotZapped,
                  onChange: settings.setForYouIncludeWotZapped,
                },
                {
                  id: 'fw-setting-foryou-trending',
                  label: 'Trending',
                  checked: settings.forYouIncludeTrending,
                  onChange: settings.setForYouIncludeTrending,
                },
                {
                  id: 'fw-setting-foryou-topics',
                  label: 'Followed #Topics',
                  checked: settings.forYouIncludeTopics,
                  onChange: settings.setForYouIncludeTopics,
                },
              ] as const
            ).map((src) => (
              <label
                key={src.id}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                  src.checked
                    ? 'border border-fw-primary bg-fw-surface-1 text-fw-accent-text'
                    : 'border border-fw-outline-variant bg-fw-surface-1/60 text-fw-muted hover:text-fw-text'
                }`}
              >
                <input
                  id={src.id}
                  type="checkbox"
                  checked={src.checked}
                  onChange={(e) => src.onChange(e.target.checked)}
                  className="sr-only"
                />
                <span>{src.checked ? '✓' : '+'}</span>
                <span>{src.label}</span>
              </label>
            ))}
          </div>
        </div>
        </div>

        <div className="rounded-xl border border-fw-outline-variant/80 bg-fw-surface-0/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-fw-text">Hover previews & emotes</h4>
            <span className="text-[11px] text-fw-muted">Preview cards & reaction packs</span>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Hover over avatar for profile preview</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Quick bio, WoT vouches, and Follow button on desktop hover.
            </div>
          </div>
          <input
            id="fw-setting-hover-profile-preview"
            name="setting-hover-profile-preview"
            type="checkbox"
            checked={settings.hoverProfilePreview}
            onChange={(e) => settings.setHoverProfilePreview(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Hover to preview live streams</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Muted live preview when hovering over stream cards.
            </div>
          </div>
          <input
            id="fw-setting-hover-stream-preview"
            name="setting-hover-stream-preview"
            type="checkbox"
            checked={settings.hoverStreamPreview}
            onChange={(e) => settings.setHoverStreamPreview(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Auto-convert ASCII emoticons</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Converts :) , :D , &lt;3 into emoji as you type (Backspace undoes).
            </div>
          </div>
          <input
            id="fw-setting-ascii-emoticons"
            name="setting-ascii-emoticons"
            type="checkbox"
            checked={settings.asciiEmoticonsEnabled}
            onChange={(e) => settings.setAsciiEmoticonsEnabled(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
        <div className="md:col-span-2">
<div className="p-3.5 rounded-[10px] border border-fw-outline-variant bg-fw-surface-1 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <div className="font-medium text-fw-text">Emote Packs</div>
              <div className="text-fw-muted">
                Choose your default reaction &amp; composer picker tab and which packs appear.
              </div>
            </div>
            <select
              id="fw-setting-default-emote-pack"
              value={settings.defaultEmotePack}
              onChange={(e) =>
                settings.setDefaultEmotePack(
                  e.target.value as 'standard' | 'firewisp' | 'custom',
                )
              }
              aria-label="Default emote pack"
              className="px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
            >
              <option value="standard">Standard Emoji (Default)</option>
              <option value="firewisp">Fire Wisp Emotes</option>
              <option value="custom">My Nostr Packs (NIP-30)</option>
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <label className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 cursor-pointer">
              <span className="text-fw-text font-medium">Standard Emoji</span>
              <input
                id="fw-setting-emote-standard"
                type="checkbox"
                checked={settings.emotePackStandardEnabled}
                onChange={(e) => settings.setEmotePackStandardEnabled(e.target.checked)}
                className="accent-fw-primary"
              />
            </label>
            <label className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 cursor-pointer">
              <span className="text-fw-text font-medium">Fire Wisp (34)</span>
              <input
                id="fw-setting-emote-firewisp"
                type="checkbox"
                checked={settings.emotePackFireWispEnabled}
                onChange={(e) => settings.setEmotePackFireWispEnabled(e.target.checked)}
                className="accent-fw-primary"
              />
            </label>
            <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60">
              <label className="flex items-center gap-2 cursor-pointer min-w-0">
                <input
                  id="fw-setting-emote-custom"
                  type="checkbox"
                  checked={settings.emotePackUserNip30Enabled}
                  onChange={(e) => settings.setEmotePackUserNip30Enabled(e.target.checked)}
                  className="accent-fw-primary"
                />
                <span className="text-fw-text font-medium truncate">
                  My Packs ({userEmojiPacks.length})
                </span>
              </label>
              {pubkey && (
                <button
                  type="button"
                  disabled={userEmojiPacksLoading}
                  onClick={() => void loadUserEmojiPacks(pubkey)}
                  className="px-2 py-0.5 rounded bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-accent-text disabled:opacity-50 cursor-pointer shrink-0"
                >
                  {userEmojiPacksLoading ? '…' : 'Sync'}
                </button>
              )}
            </div>
          </div>
        </div>
          </div>
          </div>
        </div>

        <div className="rounded-xl border border-fw-outline-variant/80 bg-fw-surface-0/40 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h4 className="text-xs font-bold text-fw-text">Playback privacy & data</h4>
            <span className="text-[11px] text-fw-muted">Media loading & relay privacy</span>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-2">
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div>
            <div className="text-xs font-semibold text-fw-text">Mobile Data Saving mode</div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Caps live streams to ≤ 480p and pauses hover previews.
            </div>
          </div>
          <input
            id="fw-setting-mobile-data-saving"
            name="setting-mobile-data-saving"
            type="checkbox"
            checked={settings.mobileDataSaving}
            onChange={(e) => settings.setMobileDataSaving(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div className="space-y-0.5">
            <div className="font-medium text-fw-text flex items-center gap-2 flex-wrap">
              <span>Play streams, YouTube &amp; music previews inline</span>
              {!settings.inlineMediaPlayback && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-fw-primary/12 text-[10px] font-semibold text-fw-accent-text">
                  <ShieldCheck className="w-3 h-3" />
                  Privacy mode
                </span>
              )}
            </div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Turn OFF to block passive YouTube thumbnails, oEmbed, and music lookups.
            </div>
          </div>
          <input
            id="fw-setting-inline-media"
            name="setting-inline-media"
            type="checkbox"
            checked={settings.inlineMediaPlayback}
            onChange={(e) => settings.setInlineMediaPlayback(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
<label className="flex items-start justify-between gap-3 rounded-xl border border-fw-outline-variant bg-fw-surface-1/60 px-3 py-2.5 cursor-pointer hover:bg-fw-surface-2/60 transition">
          <div className="space-y-0.5">
            <div className="font-medium text-fw-text flex items-center gap-2 flex-wrap">
              <span>Strict relay-only mode (disable external cache relays)</span>
              {settings.strictRelayOnly && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-[10px] font-semibold text-fw-success-text">
                  <ShieldCheck className="w-3 h-3" />
                  Relay-only
                </span>
              )}
            </div>
            <div className="text-[11px] text-fw-muted leading-snug mt-0.5">
              Uses only your configured relays, blocking passive cache-relay &amp; follower-count lookups.
            </div>
          </div>
          <input
            id="fw-setting-strict-relay-only"
            name="setting-strict-relay-only"
            type="checkbox"
            checked={settings.strictRelayOnly}
            onChange={(e) => settings.setStrictRelayOnly(e.target.checked)}
            className="accent-fw-primary w-4 h-4 mt-0.5 shrink-0 cursor-pointer"
          />
        </label>
          </div>
        </div>

      </SettingsSection>
              )}
            </>
          )}
        </>
      )}

      {/* Group 2: Network, Media & Zaps */}
      {showGroup('network') && (
        <>
          {!isDesktopLg && (
            <SettingsGroupBanner
              group="network"
              isOpen={openGroups.network}
              onToggle={toggleGroup}
            />
          )}
          {(isDesktopLg || openGroups.network) && (
            <>
              {/* Relays */}
              {showStudioSection('relays') && (
              <SettingsSection
            id="relays"
            title="Nostr Relays"
            icon={Radio}
            accent="network"
            badge={
              <span className="text-[11px] text-fw-muted flex items-center gap-1.5">
                <span>{settings.relays.length} relays</span>
                {unhealthyConfiguredRelays.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] font-semibold text-fw-warning-text">
                    {unhealthyConfiguredRelays.length} unhealthy
                  </span>
                )}
              </span>
            }
            isOpen={isSectionOpen('relays')}
            onToggle={toggleSection}
          >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={probingRelays}
              onClick={() => void runRelayHealthCheck()}
              className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-xs font-medium text-fw-text-secondary hover:text-fw-text flex items-center gap-1.5 cursor-pointer transition"
              title="Run a direct local WS + EOSE + NIP-11 health probe against your listed relays (zero third-party APIs)"
            >
              {probingRelays ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Activity className="w-3 h-3 text-fw-accent-text" />
              )}
              {probingRelays && relayProbeProgress
                ? `Checking ${relayProbeProgress.done}/${relayProbeProgress.total}…`
                : 'Check health'}
            </button>
            {relayProbeSummary && (
              <span className="text-[11px] text-fw-muted">{relayProbeSummary}</span>
            )}
          </div>
          <button
            type="button"
            onClick={settings.resetRelays}
            className="text-xs text-fw-muted hover:text-fw-text flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" /> Reset defaults
          </button>
        </div>

        {unhealthyConfiguredRelays.length > 0 && (
          <div className="px-3 py-2 rounded-xl bg-amber-500/10 text-xs text-fw-warning-text flex items-center justify-between gap-2 flex-wrap">
            <span>
              {unhealthyConfiguredRelays.length}{' '}
              {unhealthyConfiguredRelays.length === 1 ? 'relay has' : 'relays have'} been unreachable for 5+ days (
              <span className="font-mono">
                {unhealthyConfiguredRelays
                  .slice(0, 3)
                  .map((u) => u.replace(/^wss:\/\//, ''))
                  .join(', ')}
              </span>
              ). Consider removing dead relays and publishing your updated NIP-65 list.
            </span>
            {!probingRelays && (
              <button
                type="button"
                onClick={() => void runRelayHealthCheck()}
                className="px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-[11px] font-semibold text-fw-warning-text shrink-0 cursor-pointer"
              >
                Re-check
              </button>
            )}
          </div>
        )}

        <label className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl bg-fw-surface-1 text-xs cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">NIP-65 Outbox Routing</div>
            <div className="text-fw-muted">
              Route feeds and replies using authors&apos; declared NIP-65 write/read relays. Turn OFF for Strict Read Relays Only.
            </div>
          </div>
          <input
            id="fw-setting-outbox-routing"
            name="setting-outbox-routing"
            type="checkbox"
            checked={settings.outboxRoutingEnabled}
            onChange={(e) => settings.setOutboxRoutingEnabled(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <div className="space-y-1.5">
          {settings.relays.map((r) => {
            const st = relayStatuses[r.url]
            const rating = getRelayHealthRating(r.url, st)
            return (
              <div
                key={r.url}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs ${relayHealthRowBg(rating.tier)}`}
                title={rating.tooltip}
              >
                <div className="flex items-center min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg font-mono truncate max-w-full ${relayUrlChipClass(rating.tier)}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${relayHealthDotClass(rating.tier)}`} />
                    <span className="truncate">{r.url}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <RelayHealthBadge rating={rating} />
                  <button
                    onClick={() => settings.toggleRelayMode(r.url, 'read')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                      r.read ? 'bg-fw-primary/20 text-fw-accent-text' : 'bg-fw-surface-2 text-fw-muted'
                    }`}
                  >
                    R
                  </button>
                  <button
                    onClick={() => settings.toggleRelayMode(r.url, 'write')}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                      r.write ? 'bg-emerald-500/20 text-fw-success-text' : 'bg-fw-surface-2 text-fw-muted'
                    }`}
                  >
                    W
                  </button>
                  <button
                    onClick={() => settings.removeRelay(r.url)}
                    className="p-1 text-fw-muted hover:text-fw-error-text cursor-pointer"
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
            id="fw-setting-add-relay"
            name="setting-add-relay"
            type="text"
            value={newRelay}
            onChange={(e) => setNewRelay(e.target.value)}
            placeholder="wss://relay.example.com"
            className="flex-1 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs font-mono focus:outline-none focus:border-fw-primary"
          />
          <button
            type="submit"
            className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </form>

        {authMethod === 'nip07' && typeof window !== 'undefined' && typeof window.nostr?.getRelays === 'function' && (
          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-fw-muted">
              Optional: pull relays configured inside your NIP-07 browser extension.
            </span>
            <button
              type="button"
              onClick={async () => {
                try {
                  const extRelays = await Nip07Signer.getExtensionRelays()
                  if (extRelays.length === 0) {
                    setRelayPublishStatus({
                      ok: false,
                      text: 'No valid relays returned by NIP-07 extension.',
                    })
                    return
                  }
                  const added = settings.importRelays(extRelays)
                  setRelayPublishStatus({
                    ok: true,
                    text:
                      added > 0
                        ? `Imported ${added} new ${added === 1 ? 'relay' : 'relays'} from NIP-07 extension.`
                        : `Extension relays already present (${extRelays.length} checked).`,
                  })
                } catch (err) {
                  setRelayPublishStatus({
                    ok: false,
                    text: err instanceof Error ? err.message : 'Failed to read extension relays',
                  })
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-text-secondary shrink-0 cursor-pointer transition"
            >
              Import from Extension
            </button>
          </div>
        )}

        {/* Publish NIP-65 Relay List (kind 10002) */}
        <div className="pt-1 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] text-fw-muted">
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
                    text: res.skipped
                      ? 'Relay list already matches Nostr (no changes to publish).'
                      : `Published ${res.publishedCount} relays (kind 10002) to ${res.okCount}/${res.totalRelays} relays.`,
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
              className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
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
            <div className="p-2.5 rounded-xl bg-amber-500/10 text-xs text-fw-warning-text flex items-center justify-between gap-2 flex-wrap">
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
                  className="px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-fw-warning-text font-semibold cursor-pointer"
                >
                  Load NIP-65 first
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRelayDrop(false)}
                  className="px-2 py-1 rounded-lg bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {relayPublishStatus && (
            <p
              className={`text-xs ${
                relayPublishStatus.ok ? 'text-fw-success-text' : 'text-fw-error-text'
              }`}
            >
              {relayPublishStatus.text}
            </p>
          )}
        </div>

        {syncedNip65Relays.length > 0 && (
          <div className="pt-2 space-y-1.5">
            <div className="text-[11px] font-medium text-fw-muted flex items-center justify-between gap-2 flex-wrap">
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
                    className="px-2 py-0.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[10px] font-semibold text-fw-accent-text flex items-center gap-1 cursor-pointer"
                    title="Copy your published NIP-65 relays into the editable list above"
                  >
                    <Download className="w-3 h-3" />
                    Load into editor ({missingNip65Relays.length})
                  </button>
                )}
                <span className="text-[10px] text-fw-muted">
                  {syncedNip65Relays.length} relays
                </span>
              </div>
            </div>
            {syncedNip65Relays.map((url) => {
              const st = relayStatuses[url]
              const rating = getRelayHealthRating(url, st)
              const isR = userReadRelays.includes(url)
              const isW = userWriteRelays.includes(url)
              return (
                <div
                  key={url}
                  className={`flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl text-xs ${relayHealthRowBg(rating.tier)}`}
                  title={rating.tooltip}
                >
                  <div className="flex items-center min-w-0">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg font-mono truncate max-w-full ${relayUrlChipClass(rating.tier)}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${relayHealthDotClass(rating.tier)}`} />
                      <span className="truncate">{url}</span>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <RelayHealthBadge rating={rating} />
                    {isR && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-fw-primary/15 text-fw-accent-text">
                        R
                      </span>
                    )}
                    {isW && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-fw-success-text">
                        W
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
            <DmRelaysCard relayStatuses={relayStatuses} />
          </SettingsSection>
              )}

          {/* Blossom media servers */}
          {showStudioSection('blossom') && (
            <BlossomSection isOpen={isSectionOpen('blossom')} onToggle={toggleSection} />
          )}

          {showStudioSection('wallet') && (
            <WalletSection isOpen={isSectionOpen('wallet')} onToggle={toggleSection} />
          )}

          {showStudioSection('pow') && (
            <PowSection isOpen={isSectionOpen('pow')} onToggle={toggleSection} />
          )}
            </>
          )}
        </>
      )}

      {/* Group 3: Trust, Safety & Data */}
      {showGroup('safety') && (
        <>
          {!isDesktopLg && (
            <SettingsGroupBanner
              group="safety"
              isOpen={openGroups.safety}
              onToggle={toggleGroup}
            />
          )}
          {(isDesktopLg || openGroups.safety) && (
            <>
              {/* Web of Trust (WoT) */}
              {showStudioSection('wot') && (
              <SettingsSection
            id="wot"
            title="Web of Trust (WoT)"
            icon={ShieldCheck}
            accent="safety"
            badge={
              <span className="text-[11px] text-fw-success-text">
                {pubkey
                  ? `${follows.length} follows · ${wotTrustedCount.toLocaleString()} 2-hop`
                  : 'Sign in'}
              </span>
            }
            isOpen={isSectionOpen('wot')}
            onToggle={toggleSection}
          >
        <p className="text-xs text-fw-muted">
          Local 2-hop trust graph built from your follows&apos; follow lists, persisted privately in your browser&apos;s IndexedDB for instant loading without re-crawling every session.
        </p>

        {pubkey ? (
          <>
            <div className="p-3 rounded-xl bg-fw-surface-0 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="font-medium text-fw-text">
                    {wotTrustedCount.toLocaleString()} trusted 2-hop accounts{' '}
                    <span className="text-fw-muted font-normal">
                      ({wotCachedCount.toLocaleString()} cached · {wotFollowsCrawled || follows.length} follows sampled)
                    </span>
                  </div>
                  <div className="text-[11px] text-fw-muted">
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
                  className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-[11px] font-semibold text-fw-on-primary inline-flex items-center gap-1.5 cursor-pointer"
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
                <div className="w-full h-1.5 rounded-full bg-fw-surface-2 overflow-hidden">
                  <div
                    className="h-full bg-fw-primary transition-all duration-200"
                    style={{ width: `${wotCrawlProgress}%` }}
                  />
                </div>
              )}
            </div>

            <WotStatsCard
              pubkey={pubkey}
              followsCount={follows.length}
              trusted2HopCount={wotTrustedCount}
              total2HopCount={wotCachedCount}
              wotMinVouches={settings.wotMinVouches}
              history={wotHistory}
              onClearHistory={async (pk) => {
                await wotClearHistory(pk)
                setWotStatusMsg({ ok: true, text: 'Cleared local WoT stats history.' })
              }}
            />

            <WotSocialGraphPanel
              ownerPubkey={pubkey}
              follows={follows}
              entries={wotEntries}
              hop3Entries={wotHop3Entries}
              muteCounts={wotMuteCounts}
              wotMinVouches={settings.wotMinVouches}
            />

            <div className="p-3 rounded-xl bg-fw-surface-1 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted">
                  WoT v2 Graph Options
                </div>
                <span className="px-2 py-0.5 rounded-[2px] border border-fw-outline-variant bg-fw-surface-0 text-[10px] font-semibold text-fw-text-secondary">
                  Sync: {wotCrawlMethod === 'negentropy' ? 'Negentropy' : 'REQ'}
                </span>
              </div>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div>
                  <div className="font-medium text-fw-text">NIP-77 Negentropy delta sync</div>
                  <div className="text-[11px] text-fw-muted">
                    Uses wss://relay.firewisp.de Negentropy set reconciliation before falling back to chunked REQ.
                  </div>
                </div>
                <input
                  id="fw-setting-wot-negentropy"
                  name="setting-wot-negentropy"
                  type="checkbox"
                  checked={settings.wotUseNegentropy}
                  onChange={(e) => settings.setWotUseNegentropy(e.target.checked)}
                  className="accent-fw-primary"
                />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer">
                <div>
                  <div className="font-medium text-fw-text">Opt-in 3rd-hop crawl (Web Worker)</div>
                  <div className="text-[11px] text-fw-muted">
                    Samples your top 2-hop accounts off the main thread. Uses extra relay bandwidth when refreshing.
                  </div>
                </div>
                <input
                  id="fw-setting-wot-3rd-hop"
                  name="setting-wot-3rd-hop"
                  type="checkbox"
                  checked={settings.wotEnable3rdHop}
                  onChange={(e) => settings.setWotEnable3rdHop(e.target.checked)}
                  className="accent-fw-primary"
                />
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-fw-outline-variant">
                <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-[200px]">
                  <input
                    id="fw-setting-wot-collective-mute"
                    name="setting-wot-collective-mute"
                    type="checkbox"
                    checked={settings.wotCollectiveMuteDownrank}
                    onChange={(e) => settings.setWotCollectiveMuteDownrank(e.target.checked)}
                    className="accent-fw-primary"
                  />
                  <div>
                    <div className="font-medium text-fw-text">Collective follow mute down-ranking</div>
                    <div className="text-[11px] text-fw-muted">
                      Untrusts unknown accounts muted across your follows&apos; kind-10000 mute lists.
                    </div>
                  </div>
                </label>
                <select
                  aria-label="Collective follow mute threshold"
                  disabled={!settings.wotCollectiveMuteDownrank}
                  value={settings.wotCollectiveMuteThreshold}
                  onChange={(e) => settings.setWotCollectiveMuteThreshold(Number(e.target.value))}
                  className="px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-fw-text text-xs cursor-pointer disabled:opacity-50"
                >
                  <option value={2}>2+ mutes</option>
                  <option value={3}>3+ mutes</option>
                  <option value={5}>5+ mutes</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-fw-surface-1 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-fw-text">Min follow vouches</div>
                  <div className="text-[11px] text-fw-muted">Follows endorsing a 2-hop account</div>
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
                  className="px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-fw-text text-xs cursor-pointer"
                >
                  <option value={1}>1+ follow</option>
                  <option value={2}>2+ follows</option>
                  <option value={3}>3+ follows</option>
                  <option value={5}>5+ follows</option>
                </select>
              </div>

              <div className="p-3 rounded-xl bg-fw-surface-1 flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-fw-text">Auto-refresh cadence</div>
                  <div className="text-[11px] text-fw-muted">Background IndexedDB refresh</div>
                </div>
                <select
                  aria-label="Web of Trust auto-refresh cadence"
                  value={settings.wotAutoRefreshHours}
                  onChange={(e) => settings.setWotAutoRefreshHours(Number(e.target.value))}
                  className="px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-fw-text text-xs cursor-pointer"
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
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-fw-accent-text" />
                Export JSON
              </button>

              <button
                type="button"
                onClick={() => wotFileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-fw-success-text" />
                Import JSON
              </button>
              <input
                ref={wotFileInputRef}
                id="fw-setting-wot-import-file"
                name="setting-wot-import-file"
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (!file) return
                  if (
                    typeof window !== 'undefined' &&
                    !window.confirm(
                      'WoT snapshots are unsigned JSON files. Only import a snapshot you exported yourself. Continue?',
                    )
                  ) {
                    return
                  }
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
                className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-fw-error-text disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear cached WoT
              </button>
            </div>

            {wotStatusMsg && (
              <p className={`text-[11px] ${wotStatusMsg.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
                {wotStatusMsg.text}
              </p>
            )}
          </>
        ) : (
          <p className="text-xs text-fw-muted">Sign in to build and cache your personal Web of Trust.</p>
        )}

        <div className="pt-2 border-t border-fw-outline-variant space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted">
            App-Wide WoT Filters
          </div>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-fw-surface-1 cursor-pointer">
            <span>Prioritize WoT replies first in Threads</span>
            <input
              id="fw-setting-wot-prioritize-replies"
              name="setting-wot-prioritize-replies"
              type="checkbox"
              checked={settings.wotPrioritizeReplies}
              onChange={(e) => settings.setWotPrioritizeReplies(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-fw-surface-1 cursor-pointer">
            <span>WoT only: Notifications</span>
            <input
              id="fw-setting-wot-filter-notifications"
              name="setting-wot-filter-notifications"
              type="checkbox"
              checked={settings.wotFilterNotifications}
              onChange={(e) => settings.setWotFilterNotifications(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-fw-surface-1 cursor-pointer">
            <span>WoT only: Search results</span>
            <input
              id="fw-setting-wot-filter-search"
              name="setting-wot-filter-search"
              type="checkbox"
              checked={settings.wotFilterSearch}
              onChange={(e) => settings.setWotFilterSearch(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-fw-surface-1 cursor-pointer">
            <span>WoT only: Zapped feed</span>
            <input
              id="fw-setting-wot-filter-zapped"
              name="setting-wot-filter-zapped"
              type="checkbox"
              checked={settings.wotFilterZapped}
              onChange={(e) => settings.setWotFilterZapped(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-fw-surface-1 cursor-pointer">
            <span>WoT only: Explore feed</span>
            <input
              id="fw-setting-wot-filter-explore"
              name="setting-wot-filter-explore"
              type="checkbox"
              checked={settings.wotFilterExplore}
              onChange={(e) => settings.setWotFilterExplore(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>
        </div>

        <div className="pt-2 border-t border-fw-outline-variant space-y-2.5 text-xs">
          <label className="flex items-center justify-between cursor-pointer">
            <div>
              <div className="font-medium text-fw-text">NIP-85 Trusted Assertions (Advanced)</div>
              <div className="text-[11px] text-fw-muted">
                Optional external or self-hosted kind-30382 trust rank (e.g. Brainstorm / Vertex / personal relay).
              </div>
            </div>
            <input
              id="fw-setting-nip85-enabled"
              name="setting-nip85-enabled"
              type="checkbox"
              checked={settings.nip85Enabled}
              onChange={(e) => settings.setNip85Enabled(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          {settings.nip85Enabled && (
            <div className="p-3 rounded-xl bg-fw-surface-0 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setNip85RelayInput(NIP85_BRAINSTORM_RELAY)
                    setNip85Status({
                      ok: true,
                      text: `Filled Brainstorm relay (${NIP85_BRAINSTORM_RELAY}). Paste your provider pubkey or click Detect from kind:10040.`,
                    })
                  }}
                  className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-text cursor-pointer"
                >
                  Brainstorm Relay Preset
                </button>
                {pubkey && (
                  <button
                    type="button"
                    onClick={async () => {
                      setNip85Status({ ok: true, text: 'Checking relays for your kind:10040 provider list…' })
                      try {
                        const relays = [...new Set([...userReadRelays, 'wss://relay.firewisp.de', 'wss://relay.damus.io', 'wss://relay.primal.net'])]
                        const evs = await nostrPool.queryFast(
                          relays,
                          [{ kinds: [KIND_NIP85_PROVIDER_LIST], authors: [pubkey], limit: 2 }],
                          { maxWaitMs: 4000 },
                        )
                        const latest = [...evs].sort((a, b) => b.created_at - a.created_at)[0]
                        const parsed = latest ? parseNip85ProviderListEvent(latest) : null
                        if (!parsed) {
                          setNip85Status({
                            ok: false,
                            text: 'No kind:10040 NIP-85 provider list found on your relays.',
                          })
                          return
                        }
                        setNip85ProviderInput(parsed.providerPubkey)
                        setNip85RelayInput(parsed.relayUrl)
                        settings.setNip85ProviderPubkey(parsed.providerPubkey)
                        settings.setNip85RelayUrl(parsed.relayUrl)
                        setNip85Status({
                          ok: true,
                          text: `Loaded NIP-85 provider from kind:10040 (${parsed.relayUrl}).`,
                        })
                      } catch {
                        setNip85Status({ ok: false, text: 'Failed to fetch kind:10040 provider list.' })
                      }
                    }}
                    className="px-2.5 py-1 bg-fw-primary/15 hover:bg-fw-primary/25 text-[11px] font-semibold text-fw-accent-text cursor-pointer"
                  >
                    Detect from kind:10040
                  </button>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-fw-muted">
                  Provider Pubkey (hex or npub1…)
                </label>
                <input
                  id="fw-setting-nip85-provider"
                  name="setting-nip85-provider"
                  type="text"
                  value={nip85ProviderInput}
                  onChange={(e) => setNip85ProviderInput(e.target.value)}
                  placeholder="npub1… or 64-char hex pubkey"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text font-mono text-[11px] focus:outline-none focus:border-fw-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] text-fw-muted">
                  Assertion Relay URL (wss://… or local ws://127.0.0.1:4869)
                </label>
                <input
                  id="fw-setting-nip85-relay"
                  name="setting-nip85-relay"
                  type="text"
                  value={nip85RelayInput}
                  onChange={(e) => setNip85RelayInput(e.target.value)}
                  placeholder="wss://nip85.example.com or ws://127.0.0.1:4869"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text font-mono text-[11px] focus:outline-none focus:border-fw-primary"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-[11px] text-fw-muted">
                  <span>Min Rank (1–100):</span>
                  <input
                    id="fw-setting-nip85-min-rank"
                    name="setting-nip85-min-rank"
                    type="number"
                    min={1}
                    max={100}
                    value={settings.nip85MinRank}
                    onChange={(e) => settings.setNip85MinRank(Number(e.target.value) || 20)}
                    className="w-16 px-2 py-1 rounded bg-fw-surface-1 border border-fw-outline-variant text-fw-text text-xs"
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
                  className="px-3 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-[11px] font-semibold cursor-pointer"
                >
                  Save NIP-85
                </button>
              </div>

              {nip85Status && (
                <p className={`text-[11px] ${nip85Status.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
                  {nip85Status.text}
                </p>
              )}

              <p className="text-[11px] text-fw-muted">
                Power-user tip: local mobile/desktop relays such as Citrine (<code className="text-fw-text-secondary">ws://127.0.0.1:4869</code>), Haven, or Nostr Vault can also be added directly under Nostr Relays below.
              </p>
            </div>
          )}
        </div>
      </SettingsSection>
              )}

      {/* Backup, Export & Relay Sync */}
      {showStudioSection('backup') && (
      <SettingsSection
        id="backup"
        title="Backup, Export (.jsonl) & Relay Sync"
        icon={Database}
        accent="safety"
        badge={
          <span className="text-[11px] text-fw-muted">
            {backupEvents.length > 0 ? `${backupEvents.length} cached` : '.jsonl & relay sync'}
          </span>
        }
        isOpen={isSectionOpen('backup')}
        onToggle={toggleSection}
      >
        <p className="text-xs text-fw-muted leading-relaxed">
          Your signed Nostr events (profile, follows, mute lists, Blossom servers, notes, and articles) can be exported as a standard portable <code className="text-fw-text-secondary">.jsonl</code> archive, synced in one click to a personal or local relay (Citrine, Haven, Nostr Vault), or restored after an accidental overwrite.
        </p>

        {!pubkey ? (
          <div className="p-3 rounded-xl bg-fw-surface-0 flex items-center justify-between gap-3 text-xs">
            <span className="text-fw-muted">Sign in with your Nostr account to back up or restore your events.</span>
            <button
              type="button"
              onClick={openAuthModal}
              className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary font-semibold shrink-0 cursor-pointer"
            >
              Sign in
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Export section */}
            <div className="p-3 rounded-xl bg-fw-surface-0 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-fw-text">1. Portable File Archive</div>
                  <div className="text-[11px] text-fw-muted">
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
                  className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
                  className="px-3 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 text-fw-text-secondary inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-fw-sky-blue" />
                  Download Media URLs (.txt)
                </button>
              </div>
            </div>

            {/* 1-Click Relay Sync */}
            <div className="p-3 rounded-xl bg-fw-surface-0 space-y-2.5">
              <div>
                <div className="text-xs font-semibold text-fw-text">2. Relay Sync (Local or Personal Relay)</div>
                <div className="text-[11px] text-fw-muted">
                  Mirror your signed history to Citrine (<code className="text-fw-text-secondary">ws://127.0.0.1:4869</code>), Haven, Nostr Vault, or your configured write relays.
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  value={backupSyncTarget}
                  onChange={(e) => setBackupSyncTarget(e.target.value)}
                  disabled={backupBusy !== null}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text text-xs focus:outline-none focus:border-fw-primary"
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
                  className="px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 text-fw-text text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                >
                  {backupBusy === 'sync' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-sky-blue" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-fw-sky-blue" />
                  )}
                  Sync My History → Relay
                </button>
              </div>

              {backupSyncTarget === '__custom__' && (
                <input
                  id="fw-setting-backup-custom-relay"
                  name="setting-backup-custom-relay"
                  type="text"
                  value={backupCustomRelay}
                  onChange={(e) => setBackupCustomRelay(e.target.value)}
                  placeholder="wss://my-relay.example or ws://127.0.0.1:4869"
                  disabled={backupBusy !== null}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text font-mono text-xs focus:outline-none focus:border-fw-primary"
                />
              )}
            </div>

            {/* Personal Archival Relay (used by Search -> Archival) */}
            <div className="p-3 rounded-xl bg-fw-surface-0 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-fw-text">Personal Archival Relay</div>
                  <div className="text-[11px] text-fw-muted">
                    Dedicated personal/home archival relay (e.g. Citrine, Haven, or Umbrel) shown separately under{' '}
                    <span className="text-fw-text-secondary">Search → Archival</span>.
                  </div>
                </div>
                {settings.archivalRelay ? (
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 font-mono text-[10px] text-fw-success-text">
                    {settings.archivalRelay}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded bg-fw-surface-2 text-[10px] text-fw-muted">
                    None entered
                  </span>
                )}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="fw-setting-archival-relay"
                  name="setting-archival-relay"
                  type="text"
                  value={archivalRelayInput}
                  onChange={(e) => {
                    setArchivalRelayInput(e.target.value)
                    setArchivalRelayMsg(null)
                  }}
                  placeholder="wss://archive.yourdomain.com or ws://127.0.0.1:4869"
                  aria-label="Personal archival relay URL"
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text font-mono text-xs focus:outline-none focus:border-fw-primary"
                />
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = archivalRelayInput.trim()
                      if (!trimmed) {
                        settings.setArchivalRelay('')
                        setArchivalRelayMsg({ ok: true, text: 'Personal archival relay cleared.' })
                        return
                      }
                      const ok = settings.setArchivalRelay(trimmed)
                      if (!ok) {
                        setArchivalRelayMsg({
                          ok: false,
                          text: 'Invalid relay URL. Use wss://… or local ws://127.0.0.1:…',
                        })
                        return
                      }
                      setArchivalRelayMsg({ ok: true, text: 'Personal archival relay saved.' })
                    }}
                    className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
                  >
                    Save
                  </button>
                  {settings.archivalRelay && (
                    <button
                      type="button"
                      onClick={() => {
                        settings.setArchivalRelay('')
                        setArchivalRelayInput('')
                        setArchivalRelayMsg({ ok: true, text: 'Personal archival relay cleared.' })
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary text-xs cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              {archivalRelayMsg && (
                <p className={`text-[11px] ${archivalRelayMsg.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
                  {archivalRelayMsg.text}
                </p>
              )}
            </div>

            {/* Import & Replaceable List Recovery */}
            <div className="p-3 rounded-xl bg-fw-surface-0 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-fw-text">3. Restore & Import (.jsonl)</div>
                  <div className="text-[11px] text-fw-muted">
                    Verifies every cryptographic signature before offering archive rebroadcast or list recovery.
                  </div>
                </div>

                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={() => backupFileInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 text-fw-text-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-fw-success-text" />
                  Load Backup (.jsonl)
                </button>
                <input
                  ref={backupFileInputRef}
                  id="fw-setting-backup-import-file"
                  name="setting-backup-import-file"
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
                <div className="p-2.5 rounded-lg bg-fw-surface-1 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-fw-text-secondary">
                    <span className="inline-flex items-center gap-1 text-fw-success-text font-medium">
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
                      className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-50 text-fw-text text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {backupBusy === 'import-sync' ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Send className="w-3 h-3 text-fw-sky-blue" />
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
                        className="px-2.5 py-1.5 rounded-lg bg-fw-primary-container hover:bg-fw-primary/25 disabled:opacity-50 text-fw-accent-text text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
                        className="px-2.5 py-1.5 rounded-lg bg-fw-primary-container hover:bg-fw-primary/25 disabled:opacity-50 text-fw-accent-text text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
              <div className="p-2.5 rounded-lg bg-fw-surface-1 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-fw-text-secondary min-w-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text shrink-0" />
                  <span className="truncate">{backupProgress.message ?? 'Working…'}</span>
                </div>
                {(backupBusy === 'scan' || backupBusy === 'sync' || backupBusy === 'import-sync') && (
                  <button
                    type="button"
                    onClick={() => backupAbortRef.current?.abort()}
                    className="px-2 py-1 rounded bg-fw-surface-3 hover:bg-fw-surface-3 text-fw-text-secondary text-[11px] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Cancel
                  </button>
                )}
              </div>
            )}

            {backupStatus && (
              <p className={`text-xs ${backupStatus.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
                {backupStatus.text}
              </p>
            )}
          </div>
        )}
      </SettingsSection>
      )}

      {/* Muted Words, Hashtags & Users */}
      {showStudioSection('mutes') && (
      <SettingsSection
        id="mutes"
        title="Muted Words, Hashtags & Users"
        icon={VolumeX}
        accent="safety"
        badge={
          <span className="text-[11px] text-fw-muted">
            {totalMutedAll > 0
              ? `${totalMutedWords} words · ${totalMutedTags} tags · ${totalMutedUsers} users`
              : 'None'}
          </span>
        }
        isOpen={isSectionOpen('mutes')}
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
                  className="px-2.5 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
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
                className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text flex items-center gap-1.5 cursor-pointer"
              >
                {muteListSyncStatus === 'syncing' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />
                ) : (
                  <RotateCcw className="w-3 h-3 text-fw-accent-text" />
                )}
                {muteListSyncStatus === 'syncing' ? 'Syncing…' : 'Sync Nostr Mute List'}
              </button>
            </div>
          </div>
        )}
        <p className="text-[11px] text-fw-muted">
          {signer?.canSign
            ? 'Global Nostr sync enabled (NIP-51 kind 10000): blocking users, hashtags, and words/domains automatically encrypts (NIP-44) and syncs across your Nostr clients while preserving all existing entries.'
            : 'Sign in with a signing key to sync blocks, muted hashtags, and muted words globally via encrypted Nostr kind 10000.'}
        </p>
        {muteListSyncStatus === 'locked' && muteListHasRemoteEncrypted && (
          <p className="text-xs text-fw-warning-text bg-amber-500/10 rounded-xl px-3 py-2">
            Your Nostr account has an encrypted private mute list (kind 10000) that hasn&apos;t been decrypted yet. Click <strong>Sync Nostr Mute List</strong> and approve decryption in your signer so new blocks merge safely without overwriting it.
          </p>
        )}
        {muteSyncMsg && <p className="text-xs text-fw-accent-text">{muteSyncMsg}</p>}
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
            id="fw-setting-mute-hashtag"
            name="setting-mute-hashtag"
            type="text"
            value={newMuteTag}
            onChange={(e) => setNewMuteTag(e.target.value)}
            placeholder="Mute #hashtag…"
            className="flex-1 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs focus:outline-none focus:border-fw-primary"
          />
          <button
            type="submit"
            disabled={muteListPublishing}
            className="px-3.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-xs font-semibold cursor-pointer"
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
              id="fw-setting-mute-word"
              name="setting-mute-word"
              type="text"
              value={newMuteWord}
              onChange={(e) => setNewMuteWord(e.target.value)}
              placeholder="Mute word or domain… (e.g. spamdomain)"
              className="flex-1 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs focus:outline-none focus:border-fw-primary"
            />
            <button
              type="submit"
              disabled={muteListPublishing || newMuteWord.trim().length < 2}
              className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold cursor-pointer"
            >
              Mute word
            </button>
          </form>
          <p className="text-[11px] text-fw-muted">
            Hides matching posts, replies, quotes &amp; live chat across all relays (case-insensitive).
          </p>
        </div>
        {settings.mutedHashtags.length > 0 && (
          <div className="rounded-xl bg-fw-surface-1 overflow-hidden">
            <button
              type="button"
              onClick={() => setMutedTagsOpen((o) => !o)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-fw-text-secondary hover:bg-fw-surface-2/60 cursor-pointer"
            >
              <span>Muted hashtags — Local &amp; Public ({settings.mutedHashtags.length})</span>
              <ChevronDown
                className={`w-4 h-4 text-fw-muted transition-transform ${mutedTagsOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {mutedTagsOpen && (
              <div className="px-3 pb-3 pt-1 flex flex-wrap gap-1.5 border-t border-fw-outline-variant max-h-48 overflow-y-auto">
                {settings.mutedHashtags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => void unmuteHashtagGlobal(tag)}
                    className="px-2.5 py-1 rounded-[2px] border border-fw-outline-variant bg-fw-surface-2 text-xs text-fw-text-secondary cursor-pointer"
                  >
                    #{tag} ×
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {settings.mutedPubkeys.length > 0 && (
          <div className="rounded-xl bg-fw-surface-1 overflow-hidden">
            <button
              type="button"
              onClick={() => setMutedUsersOpen((o) => !o)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-fw-text-secondary hover:bg-fw-surface-2/60 cursor-pointer"
            >
              <span>Blocked / Muted users — Local &amp; Public ({settings.mutedPubkeys.length})</span>
              <ChevronDown
                className={`w-4 h-4 text-fw-muted transition-transform ${mutedUsersOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {mutedUsersOpen && (
              <div className="divide-y divide-fw-outline-variant border-t border-fw-outline-variant max-h-64 overflow-y-auto">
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
                        {label && <div className="text-fw-text font-medium truncate">{label}</div>}
                        <div className="font-mono text-[11px] text-fw-muted truncate">
                          {npub.slice(0, 26)}…
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void unblockPubkey(pk, label)}
                        className="text-fw-error-text hover:text-fw-error-text hover:underline shrink-0 cursor-pointer"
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
          <div className="rounded-xl bg-fw-surface-1 overflow-hidden">
            <button
              type="button"
              onClick={() => setPrivateMutedUsersOpen((o) => !o)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-xs font-medium text-fw-text-secondary hover:bg-fw-surface-2/60 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
                Encrypted Private Mutes — Nostr kind-10000 ({totalPrivateMutesCount})
              </span>
              <ChevronDown
                className={`w-4 h-4 text-fw-muted transition-transform ${privateMutedUsersOpen ? 'rotate-180' : ''}`}
              />
            </button>
            {privateMutedUsersOpen && (
              <div className="divide-y divide-fw-outline-variant border-t border-fw-outline-variant max-h-72 overflow-y-auto">
                <div className="px-3 py-1.5 text-[11px] text-fw-muted bg-fw-surface-0">
                  Encrypted with NIP-44 on Nostr (kind 10000) · Decrypted in RAM only (never saved to localStorage). Unblocking syncs across all clients.
                </div>
                {settings.privateMutedHashtags.length > 0 && (
                  <div className="px-3 py-2 space-y-1.5">
                    <div className="text-[11px] text-fw-muted font-medium">
                      Private muted hashtags ({settings.privateMutedHashtags.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {settings.privateMutedHashtags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => void unmuteHashtagGlobal(tag)}
                          className="px-2 py-0.5 rounded-[2px] border border-fw-outline-variant bg-fw-surface-2 text-[11px] text-fw-text-secondary cursor-pointer"
                        >
                          #{tag} ×
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {settings.privateMutedWords.length > 0 && (
                  <div className="px-3 py-2 space-y-1.5">
                    <div className="text-[11px] text-fw-muted font-medium">
                      Private muted words ({settings.privateMutedWords.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {settings.privateMutedWords.map((word) => (
                        <button
                          key={word}
                          type="button"
                          onClick={() => void unmuteWordGlobal(word)}
                          className="px-2 py-0.5 rounded-[2px] border border-fw-outline-variant bg-fw-surface-2 text-[11px] text-fw-text-secondary cursor-pointer"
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
                        {label && <div className="text-fw-text font-medium truncate">{label}</div>}
                        <div className="font-mono text-[11px] text-fw-muted truncate">
                          {npub.slice(0, 26)}…
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void unblockPubkey(pk, label)}
                        className="text-fw-error-text hover:text-fw-error-text hover:underline shrink-0 cursor-pointer"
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
          <div className="rounded-xl bg-fw-surface-1 p-3 space-y-2">
            <div className="text-xs font-medium text-fw-text-secondary">
              Muted words ({settings.mutedWords.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {settings.mutedWords.map((word) => (
                <button
                  key={word}
                  type="button"
                  onClick={() => void unmuteWordGlobal(word)}
                  className="px-2.5 py-1 rounded-[2px] border border-fw-outline-variant bg-fw-surface-2 text-xs text-fw-text-secondary cursor-pointer"
                >
                  {word} ×
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="rounded-xl bg-fw-surface-1 p-3 space-y-2.5 text-xs">
          <div>
            <div className="font-medium text-fw-text">Subscribed Hidden Words Lists</div>
            <p className="text-fw-muted mt-0.5">
              Subscribe to shared Nostr mute lists (<code>naddr1…</code> or{' '}
              <code>kind:pubkey:dTag</code>) to filter unwanted words and domains live.
            </p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={wordListInput}
              onChange={(e) => {
                setWordListInput(e.target.value)
                setWordListStatus(null)
              }}
              placeholder="naddr1… or 30001:<pubkey>:<d>"
              className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-fw-surface-0 text-xs font-mono focus:outline-none focus:border-fw-primary"
            />
            <button
              type="button"
              disabled={!wordListInput.trim() || wordListBusy}
              onClick={async () => {
                const parsedRef = parseHiddenWordsListRef(wordListInput)
                if (!parsedRef) {
                  setWordListStatus({
                    ok: false,
                    text: 'Enter a valid naddr1… or kind:pubkey:dTag list reference',
                  })
                  return
                }
                setWordListBusy(true)
                setWordListStatus(null)
                try {
                  const list = await fetchHiddenWordsList(parsedRef, getBackupSourceRelays())
                  if (!list) {
                    setWordListStatus({
                      ok: false,
                      text: 'List event not found on your configured relays',
                    })
                    return
                  }
                  settings.upsertSubscribedWordList(list)
                  setWordListInput('')
                  setWordListStatus({
                    ok: true,
                    text: `Subscribed to "${list.title}" (${list.words.length} entries)`,
                  })
                } catch (err) {
                  setWordListStatus({
                    ok: false,
                    text: err instanceof Error ? err.message : 'Failed to fetch list',
                  })
                } finally {
                  setWordListBusy(false)
                }
              }}
              className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              {wordListBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Subscribe
            </button>
          </div>
          {wordListStatus && (
            <p className={wordListStatus.ok ? 'text-fw-success-text' : 'text-fw-error-text'}>
              {wordListStatus.text}
            </p>
          )}
          {settings.subscribedWordLists.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {settings.subscribedWordLists.map((sub) => (
                <div
                  key={sub.coordinate}
                  className="px-2.5 py-2 rounded-lg bg-fw-surface-0 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-fw-text truncate">{sub.title}</div>
                    <div className="text-[11px] text-fw-muted">
                      {sub.words.length} {sub.words.length === 1 ? 'entry' : 'entries'} ·{' '}
                      {formatRelativeTime(sub.updatedAt)} ago
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={wordListBusy}
                      onClick={async () => {
                        const parsedRef = parseHiddenWordsListRef(sub.coordinate)
                        if (!parsedRef) return
                        setWordListBusy(true)
                        try {
                          const refreshed = await fetchHiddenWordsList(
                            parsedRef,
                            getBackupSourceRelays(),
                          )
                          if (refreshed) {
                            settings.upsertSubscribedWordList(refreshed)
                            setWordListStatus({
                              ok: true,
                              text: `Refreshed "${refreshed.title}" (${refreshed.words.length} entries)`,
                            })
                          }
                        } finally {
                          setWordListBusy(false)
                        }
                      }}
                      title="Refresh list from relays"
                      className="p-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => settings.removeSubscribedWordList(sub.coordinate)}
                      title="Unsubscribe"
                      className="p-1.5 rounded-lg bg-fw-surface-2 hover:bg-red-500/20 text-fw-error-text cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </SettingsSection>
      )}

      {showStudioSection('privacy') && (
      <SettingsSection
        id="privacy"
        title="Privacy & Key Backup"
        icon={Shield}
        accent="safety"
        badge={
          <span className="text-[11px] text-fw-muted">
            Spam filter {settings.spamFilterEnabled ? 'on' : 'off'}
          </span>
        }
        isOpen={isSectionOpen('privacy')}
        onToggle={toggleSection}
      >

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Anti-spam filter in Explore</div>
            <div className="text-fw-muted">
              Filters bot floods, invisible-char spam, hashtag/mention stuffing, and scam links.
            </div>
          </div>
          <input
            id="fw-setting-spam-filter"
            name="setting-spam-filter"
            type="checkbox"
            checked={settings.spamFilterEnabled}
            onChange={(e) => settings.setSpamFilterEnabled(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <div className="text-xs p-3 rounded-xl bg-fw-surface-1 space-y-2">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <div className="font-medium text-fw-text">Hide reply bots</div>
              <div className="text-fw-muted">
                Hides replies from unfollowed accounts arriving within {settings.replyBotMaxSeconds}s of
                the parent note. Follows, your own replies, and DMs are never hidden.
              </div>
            </div>
            <input
              id="fw-setting-reply-bot-filter"
              name="setting-reply-bot-filter"
              type="checkbox"
              checked={settings.replyBotFilterEnabled}
              onChange={(e) => settings.setReplyBotFilterEnabled(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>
          {settings.replyBotFilterEnabled && (
            <div className="flex items-center justify-between gap-3 pt-1 border-t border-fw-outline-variant">
              <span className="text-[11px] text-fw-muted">Reply delay threshold (0–60s)</span>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={MAX_REPLY_BOT_SECONDS}
                  value={settings.replyBotMaxSeconds}
                  onChange={(e) => settings.setReplyBotMaxSeconds(Number(e.target.value))}
                  className="accent-fw-primary w-28"
                />
                <span className="font-mono text-[11px] text-fw-text w-8 text-right tabular-nums">
                  {settings.replyBotMaxSeconds}s
                </span>
              </div>
            </div>
          )}
        </div>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Hide stray replies in Explore</div>
            <div className="text-fw-muted">
              Show top-level notes in Explore instead of out-of-context reply spam.
            </div>
          </div>
          <input
            id="fw-setting-hide-explore-replies"
            name="setting-hide-explore-replies"
            type="checkbox"
            checked={settings.hideRepliesInExplore}
            onChange={(e) => settings.setHideRepliesInExplore(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Strict PoW-only Explore (12+ bits)</div>
            <div className="text-fw-muted">
              Only show notes in Explore with verified NIP-13 Proof-of-Work (zero bot spam).
            </div>
          </div>
          <input
            id="fw-setting-require-pow-explore"
            name="setting-require-pow-explore"
            type="checkbox"
            checked={settings.requirePowInExplore}
            onChange={(e) => settings.setRequirePowInExplore(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Include Fire Wisp client tag on posts</div>
            <div className="text-fw-muted">
              Turn OFF to omit the NIP-89 client tag from your published notes.
            </div>
          </div>
          <input
            id="fw-setting-client-tag"
            name="setting-client-tag"
            type="checkbox"
            checked={settings.clientTagEnabled}
            onChange={(e) => settings.setClientTagEnabled(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">
              Stamp Bitcoin block height on posts, replies &amp; reactions
            </div>
            <div className="text-fw-muted">
              Adds a standard NIP-01 blockheight tag from /api/block-height so Fire Wisp displays the Bitcoin block beside the timestamp.
            </div>
          </div>
          <input
            id="fw-setting-blockheight-tag"
            name="setting-blockheight-tag"
            type="checkbox"
            checked={settings.blockHeightTagEnabled}
            onChange={(e) => settings.setBlockHeightTagEnabled(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Auto-load external media in DMs</div>
            <div className="text-fw-muted">
              OFF by default to protect your IP address — encrypted DM images and videos require a click to reveal.
            </div>
          </div>
          <input
            id="fw-setting-dm-autoload-media"
            name="setting-dm-autoload-media"
            type="checkbox"
            checked={settings.dmAutoLoadMedia}
            onChange={(e) => settings.setDmAutoLoadMedia(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Public NIP-50 search relays</div>
            <div className="text-fw-muted">
              OFF by default so search queries stay on your configured relays unless you opt in to public NIP-50 indexers (search.nos.today, antiprimal.net).
            </div>
          </div>
          <input
            id="fw-setting-public-nip50-search"
            name="setting-public-nip50-search"
            type="checkbox"
            checked={settings.allowPublicNip50Search}
            onChange={(e) => settings.setAllowPublicNip50Search(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        <label className="flex items-center justify-between text-xs p-3 rounded-xl bg-fw-surface-1 cursor-pointer">
          <div>
            <div className="font-medium text-fw-text">Auto-verify NIP-05 identities</div>
            <div className="text-fw-muted">
              OFF by default so background .well-known/nostr.json checks do not leak profile views to third-party domains — click any handle to verify on demand.
            </div>
          </div>
          <input
            id="fw-setting-auto-verify-nip05"
            name="setting-auto-verify-nip05"
            type="checkbox"
            checked={settings.autoVerifyNip05}
            onChange={(e) => settings.setAutoVerifyNip05(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>

        {signer?.exportSecretKey && (
          <div className="p-3.5 rounded-xl bg-fw-surface-1 space-y-2.5">
            <div className="text-xs font-semibold">Export NIP-49 Encrypted Key (ncryptsec1)</div>
            {activeAccountHasVault && (
              <input
                id="fw-setting-export-current-vault-pass"
                name="setting-export-current-vault-pass"
                type="password"
                value={currentVaultPass}
                onChange={(e) => setCurrentVaultPass(e.target.value)}
                autoComplete="current-password"
                spellCheck={false}
                placeholder="Current browser vault passphrase (required to authorize)"
                className="w-full px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs"
              />
            )}
            <div className="flex gap-2">
              <input
                id="fw-setting-export-ncryptsec-pass"
                name="setting-export-ncryptsec-pass"
                type="password"
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="New export passphrase (min 8 chars)"
                className="flex-1 px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs"
              />
              <button
                disabled={exportBusy || (activeAccountHasVault && !currentVaultPass)}
                onClick={async () => {
                  if (
                    !activeAccountHasVault &&
                    typeof window !== 'undefined' &&
                    !window.confirm(
                      'This local session has no saved vault. Exporting creates a portable encrypted copy of your active key. Continue?',
                    )
                  ) {
                    return
                  }
                  setExportErr(null)
                  setExportBusy(true)
                  try {
                    const nextExported = await exportNcryptsecAsync(
                      exportPass,
                      activeAccountHasVault ? currentVaultPass : undefined,
                    )
                    setExported(nextExported)
                    setExportPass('')
                    setCurrentVaultPass('')
                    if (exportClearTimerRef.current) clearTimeout(exportClearTimerRef.current)
                    exportClearTimerRef.current = setTimeout(() => {
                      exportClearTimerRef.current = null
                      setExported(null)
                    }, 60_000)
                  } catch (e) {
                    setExportErr(e instanceof Error ? e.message : String(e))
                  } finally {
                    setExportBusy(false)
                  }
                }}
                className="px-3 py-2 rounded-lg bg-fw-primary disabled:opacity-50 text-fw-on-primary text-xs font-semibold cursor-pointer"
              >
                {exportBusy ? 'Encrypting…' : 'Encrypt'}
              </button>
            </div>
            {exportErr && <p className="text-xs text-fw-error-text">{exportErr}</p>}
            {exported && (
              <div className="flex items-center gap-2">
                <code className="flex-1 text-[11px] text-fw-success-text truncate bg-fw-surface-0 px-2 py-1 rounded">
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
                  className="px-2.5 py-1 rounded bg-fw-surface-2 text-xs flex items-center gap-1 cursor-pointer"
                >
                  {copied ? <Check className="w-3 h-3 text-fw-success-text" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (exportClearTimerRef.current) {
                      clearTimeout(exportClearTimerRef.current)
                      exportClearTimerRef.current = null
                    }
                    setExported(null)
                  }}
                  className="px-2 py-1 rounded bg-fw-surface-2 hover:bg-fw-surface-3 text-xs text-fw-muted hover:text-fw-text cursor-pointer"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        )}

        {hasVault && (
          <button
            type="button"
            onClick={() => {
              if (
                typeof window !== 'undefined' &&
                !window.confirm(
                  'Remove the saved encrypted browser vault? Without an offline backup (ncryptsec or recovery phrase), losing this session will permanently lock you out of your key. Continue?',
                )
              ) {
                return
              }
              clearEncryptedVault()
              useNostrStore.getState().setToast('Saved encrypted browser vault removed')
            }}
            className="text-xs text-fw-error-text hover:underline cursor-pointer"
          >
            Remove saved encrypted browser vault
          </button>
        )}

        {(pubkey || savedAccountsCount > 0 || hasVault) && (
          <div className="p-3.5 rounded-xl bg-red-500/5 space-y-2">
            <div className="text-xs font-semibold text-fw-error-text">
              Hard Logout (Wipe Local Session &amp; Data)
            </div>
            <p className="text-[11px] text-fw-muted leading-relaxed">
              The sidebar sign-out button soft-locks your session like a browser refresh so saved
              accounts and caches stay ready. Hard Logout wipes in-memory keys, saved accounts,
              encrypted browser vaults, Bunker sessions, NWC wallet links, and cached profiles/notes
              from this browser.
            </p>
            <button
              type="button"
              onClick={() => {
                if (
                  typeof window !== 'undefined' &&
                  !window.confirm(
                    'Hard Logout will wipe all saved accounts, encrypted vaults, Bunker sessions, NWC links, and local caches from this browser. Continue?',
                  )
                ) {
                  return
                }
                hardLogout()
                useNostrStore.getState().setToast('Hard logout complete — local data wiped')
              }}
              className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 text-xs font-semibold text-white cursor-pointer transition"
            >
              Hard Logout &amp; Wipe Local Data
            </button>
          </div>
        )}
      </SettingsSection>
      )}
            </>
          )}
        </>
      )}

      {/* Group 4: Apps & Info */}
      {showGroup('apps') && (
        <>
          {!isDesktopLg && (
            <SettingsGroupBanner
              group="apps"
              isOpen={openGroups.apps}
              onToggle={toggleGroup}
            />
          )}
          {(isDesktopLg || openGroups.apps) && (
            <>
              {/* Fire Wisp for Android */}
              {showStudioSection('android') && (
                <AndroidSection isOpen={isSectionOpen('android')} onToggle={toggleSection} />
              )}
              {showStudioSection('about') && (
                <AboutSection isOpen={isSectionOpen('about')} onToggle={toggleSection} />
              )}
            </>
          )}
        </>
      )}
      </div>
      </div>

      {/* Pane 4: Context-Aware Right Inspector (adapts to every section in 3-Column mode, hidden in 2-Column) */}
      {settings.themeLayoutMode !== 'single-column' && (
        <SettingsContextInspector
          activeSection={selectedRailSection}
          unhealthyRelayCount={unhealthyConfiguredRelays.length}
          unhealthyRelayNames={unhealthyConfiguredRelays.map((u) => u.replace(/^wss?:\/\//, ''))}
          connectedRelayCount={connectedRelayCount}
          totalRelayCount={totalRelayCount}
          dmRelayCount={userDmRelays.length}
          nip65SyncedCount={syncedNip65Relays.length}
          totalMutedUsers={totalMutedUsers}
          totalMutedTags={totalMutedTags}
          totalMutedWords={totalMutedWords}
        />
      )}
    </div>
  )
}
