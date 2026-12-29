import {
  Check,
  Cloud,
  Cpu,
  Database,
  Globe,
  Info,
  LayoutGrid,
  Radio,
  Shield,
  ShieldCheck,
  Smartphone,
  VolumeX,
  Wallet,
  Zap,
} from 'lucide-react'
import { formatRelativeTime } from '../../lib/format'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { useTranslationSettingsStore } from '../../lib/store/useTranslationSettingsStore'
import { useTranslationStore } from '../../lib/store/useTranslationStore'
import { useWotStore } from '../../lib/store/useWotStore'
import { formatBytes } from '../../lib/translate/manifest'
import { AppearanceLivePreview } from './AppearanceLivePreview'

export interface SettingsContextInspectorProps {
  activeSection: string
  unhealthyRelayCount: number
  unhealthyRelayNames: readonly string[]
  connectedRelayCount: number
  totalRelayCount: number
  dmRelayCount: number
  nip65SyncedCount: number
  totalMutedUsers: number
  totalMutedTags: number
  totalMutedWords: number
}

function estimatePowLabel(bits: number): string {
  if (bits <= 0) return 'Instant (0 bits)'
  if (bits <= 12) return '< 0.2s in browser'
  if (bits <= 16) return '~0.3–1.2s in browser'
  if (bits <= 20) return '~2–8s in browser'
  return '10s+ high difficulty'
}

export function SettingsContextInspector({
  activeSection,
  unhealthyRelayCount,
  unhealthyRelayNames,
  connectedRelayCount,
  totalRelayCount,
  dmRelayCount,
  nip65SyncedCount,
  totalMutedUsers,
  totalMutedTags,
  totalMutedWords,
}: SettingsContextInspectorProps) {
  const settings = useSettingsStore()
  const authMethod = useAuthStore((s) => s.method)
  const hasVault = useAuthStore((s) => s.hasEncryptedVault)
  const followsCount = useNostrStore((s) => s.follows.length)
  const wotEntries = useWotStore((s) => s.entries)
  const wotUpdatedAt = useWotStore((s) => s.updatedAt)
  const translationEnabled = useTranslationSettingsStore((s) => s.enabled)
  const translationAuto = useTranslationSettingsStore((s) => s.autoTranslate)
  const translationTarget = useTranslationSettingsStore((s) => s.targetLanguage)
  const installedModels = useTranslationStore((s) => s.installedModels)
  const storageSummary = useTranslationStore((s) => s.storageSummary)
  const browserSupport = useTranslationStore((s) => s.browserSupport)

  const wot2HopCount = Object.values(wotEntries).filter(
    (e) => e.vouches >= Math.max(1, settings.wotMinVouches),
  ).length

  const pinnedTabs = [
    'For You',
    'Follows',
    ...(settings.showFireWispTab ? ['Fire Wisp'] : []),
    ...(settings.showExtendedTab ? ['Extended'] : []),
    ...(settings.showExploreTab ? ['Explore'] : []),
    ...(settings.showZappedTab ? ['Zapped'] : []),
  ]

  const forYouSources = [
    ...(settings.forYouIncludeFollows ? ['Follows'] : []),
    ...(settings.forYouIncludeExtended ? ['2-Hop WoT'] : []),
    ...(settings.forYouIncludeWotZapped ? ['WoT Zapped'] : []),
    ...(settings.forYouIncludeTrending ? ['Trending'] : []),
    ...(settings.forYouIncludeTopics ? ['#Topics'] : []),
  ]

  const nwcConnected = Boolean(settings.nwcUri?.trim())
  const swcConnected = Boolean(settings.swcUri?.trim())
  const activeNotePowBits = settings.notePowEnabled ? settings.notePowBits : 0
  const activeReactionPowBits = settings.reactionPowEnabled ? settings.reactionPowBits : 0

  const renderSectionPanel = () => {
    switch (activeSection) {
      case 'appearance':
        return <AppearanceLivePreview />

      case 'language-translation':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>Translation Engine</span>
              </span>
              <span
                className={`text-[11px] font-bold ${
                  translationEnabled && browserSupport.supported
                    ? 'text-fw-success-text'
                    : 'text-fw-muted'
                }`}
              >
                {!browserSupport.supported
                  ? 'Unsupported'
                  : translationEnabled
                    ? 'On-Device Ready'
                    : 'Disabled'}
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Offline Cache (OPFS)
              </div>
              <div className="text-xl font-extrabold text-fw-text tabular-nums">
                {formatBytes(storageSummary?.installedBytes ?? 0)}{' '}
                <span className="text-xs font-semibold text-fw-muted">
                  / {installedModels.length}{' '}
                  {installedModels.length === 1 ? 'pair' : 'pairs'} installed
                </span>
              </div>
              <div className="text-[11px] text-fw-muted leading-relaxed">
                Target: <strong className="text-fw-text uppercase">{translationTarget}</strong> ·{' '}
                Auto-translate: <strong className="text-fw-text">{translationAuto ? 'On' : 'Manual'}</strong>
              </div>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Live Privacy Guarantee
              </div>
              <p className="text-xs text-fw-text-secondary leading-relaxed">
                All translation runs inside a local WebAssembly worker. Zero note text, pubkeys, or
                language hints are ever sent to third-party translation APIs.
              </p>
            </div>
          </div>
        )

      case 'feed-tabs':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <LayoutGrid className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>Home Layout Map</span>
              </span>
              <span className="text-[11px] font-bold text-fw-accent-text">
                {pinnedTabs.length} tabs pinned
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-3">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Active Feed Tab Bar
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1.5 border-b border-fw-outline-variant pb-2 text-xs">
                {pinnedTabs.map((tab, i) => (
                  <span
                    key={tab}
                    className={
                      i === 0
                        ? 'font-bold text-fw-accent-text border-b-2 border-fw-primary pb-1 -mb-[9px]'
                        : 'text-fw-text-secondary font-medium'
                    }
                  >
                    {tab}
                  </span>
                ))}
              </div>
              <div className="space-y-1.5 text-xs text-fw-muted pt-1">
                <div className="flex justify-between">
                  <span>Live Now bar</span>
                  <strong className="text-fw-text">
                    {settings.showLiveNowBar
                      ? settings.liveBarPlacement === 'sidebar'
                        ? 'Right Sidebar'
                        : 'Top of Feed'
                      : 'Hidden'}
                  </strong>
                </div>
                <div className="flex justify-between">
                  <span>Live Zaps ticker</span>
                  <strong className="text-fw-text">{settings.showLiveZaps ? 'Shown' : 'Hidden'}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Global Audio &amp; EQ</span>
                  <strong className="text-fw-text">{settings.showGlobalAudio ? 'Shown' : 'Hidden'}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Media previews</span>
                  <strong className={settings.inlineMediaPlayback ? 'text-fw-text' : 'text-fw-success-text'}>
                    {settings.inlineMediaPlayback ? 'Inline' : 'Links only (Privacy)'}
                  </strong>
                </div>
              </div>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                For You Composition ({forYouSources.length}/5)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {forYouSources.length > 0 ? (
                  forYouSources.map((src) => (
                    <span
                      key={src}
                      className="px-2 py-1 rounded-md bg-fw-surface-1 border border-fw-outline-variant text-[11px] font-semibold text-fw-text"
                    >
                      {src}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-fw-warning-text">No sources selected</span>
                )}
              </div>
            </div>
          </div>
        )

      case 'relays':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
                <span>Relay Telemetry</span>
              </span>
              <span className="text-[11px] font-bold text-fw-success-text tabular-nums">
                {connectedRelayCount}/{totalRelayCount} live
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                  NIP-65 Relays
                </div>
                <div className="text-xl font-extrabold text-fw-text tabular-nums mt-0.5">
                  {nip65SyncedCount}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                  DM Inbox (10050)
                </div>
                <div className="text-xl font-extrabold text-sky-800 dark:text-sky-400 tabular-nums mt-0.5">
                  {dmRelayCount}
                </div>
              </div>
              <div className="col-span-2 pt-2 border-t border-fw-outline-variant/60 flex items-center justify-between text-xs">
                <span className="text-fw-muted">Outbox Routing</span>
                <strong className="text-fw-text">
                  {settings.outboxRoutingEnabled ? 'Enabled (NIP-65)' : 'Strict Read Only'}
                </strong>
              </div>
            </div>

            {unhealthyRelayCount > 0 ? (
              <div className="bg-fw-surface-0 border border-amber-500/40 rounded-[10px] p-4 space-y-1.5">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-warning-text">
                  {unhealthyRelayCount} Unhealthy {unhealthyRelayCount === 1 ? 'Relay' : 'Relays'}
                </div>
                <p className="text-xs text-fw-text-secondary leading-relaxed">
                  {unhealthyRelayNames.slice(0, 3).join(', ')} failed local WebSocket / EOSE checks.
                  Remove dead relays and publish NIP-65 so peers stop routing to them.
                </p>
              </div>
            ) : (
              <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-1.5">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-success-text inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5" />
                  <span>All Relays Healthy</span>
                </div>
                <p className="text-xs text-fw-muted leading-relaxed">
                  Direct browser-to-relay connections active with zero third-party proxy APIs.
                </p>
              </div>
            )}
          </div>
        )

      case 'blossom':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Cloud className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
                <span>Media Upload Stack</span>
              </span>
              <span className="text-[11px] font-bold text-fw-accent-text tabular-nums">
                {settings.blossomServers.length} servers
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Primary Upload Target
              </div>
              <div className="text-xs font-mono text-fw-text break-all">
                {settings.blossomServers[0] || 'None configured'}
              </div>
              <p className="text-xs text-fw-muted leading-relaxed">
                Content-addressed SHA-256 uploads authenticated with signed kind:24242 Blossom auth
                events. Encrypted DM &amp; Firemail attachments use client-side AES-GCM before
                upload.
              </p>
            </div>
          </div>
        )

      case 'wallet':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5 text-fw-zap-text" />
                <span>Payment Rails</span>
              </span>
              <span className="text-[11px] font-bold text-fw-success-text">
                {(nwcConnected ? 1 : 0) + (swcConnected ? 1 : 0)} / 2 connected
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Active Wallet Connections
              </div>
              <div className="flex items-center justify-between text-xs py-1">
                <span className="inline-flex items-center gap-1.5 font-semibold text-fw-text">
                  <Zap className="w-3.5 h-3.5 text-fw-zap-text" /> Lightning (NWC)
                </span>
                <span className={nwcConnected ? 'text-fw-success-text font-bold' : 'text-fw-muted'}>
                  {nwcConnected ? 'Connected' : 'Not linked'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs py-1 border-t border-fw-outline-variant/60">
                <span className="font-semibold text-fw-text">℈ Scruple (SWC)</span>
                <span className={swcConnected ? 'text-fw-success-text font-bold' : 'text-fw-muted'}>
                  {swcConnected ? 'Connected' : 'Not linked'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs py-1 border-t border-fw-outline-variant/60">
                <span className="text-fw-muted">Preferred Zap Rail</span>
                <strong className="text-fw-zap-text uppercase">{settings.preferredZapMethod}</strong>
              </div>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-1.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Non-Custodial Security
              </div>
              <p className="text-xs text-fw-muted leading-relaxed">
                Fire Wisp never holds funds or wallet secrets on any server. NWC/SWC connection URIs
                remain strictly in local browser storage.
              </p>
            </div>
          </div>
        )

      case 'pow':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>NIP-13 PoW Estimator</span>
              </span>
              <span className="text-[11px] font-bold text-fw-accent-text tabular-nums">
                {activeNotePowBits}b / {activeReactionPowBits}b
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-fw-muted">Notes ({activeNotePowBits} bits)</span>
                <strong className="text-fw-text">{estimatePowLabel(activeNotePowBits)}</strong>
              </div>
              <div className="flex justify-between border-t border-fw-outline-variant/60 pt-2">
                <span className="text-fw-muted">Reactions ({activeReactionPowBits} bits)</span>
                <strong className="text-fw-text">
                  {estimatePowLabel(activeReactionPowBits)}
                </strong>
              </div>
              <p className="text-[11px] text-fw-muted pt-2 border-t border-fw-outline-variant/60 leading-relaxed">
                Proof-of-Work stamps are mined in a background Web Worker so scrolling stays smooth
                while spam-protected relays accept your notes.
              </p>
            </div>
          </div>
        )

      case 'wot':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-fw-success-text" />
                <span>Trust Shield Status</span>
              </span>
              <span className="text-[11px] font-bold text-fw-success-text">Sovereign 2-Hop</span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                    1-Hop Follows
                  </div>
                  <div className="text-xl font-extrabold text-fw-text tabular-nums mt-0.5">
                    {followsCount.toLocaleString()}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                    2-Hop Vouched
                  </div>
                  <div className="text-xl font-extrabold text-fw-success-text tabular-nums mt-0.5">
                    {wot2HopCount.toLocaleString()}
                  </div>
                </div>
              </div>
              <div className="text-[11px] text-fw-muted border-t border-fw-outline-variant/60 pt-2">
                {wotUpdatedAt > 0
                  ? `Updated ${formatRelativeTime(Math.floor(wotUpdatedAt / 1000), { underMinuteLabel: 'just now' })} · Min ${settings.wotMinVouches} vouches`
                  : 'Refresh to crawl local 2-hop graph'}
              </div>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-1.5 text-xs text-fw-text-secondary">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted mb-1">
                Active Protections
              </div>
              <div>{settings.spamFilterEnabled ? '✓' : '○'} Structural anti-spam filtering</div>
              <div>{settings.wotFilterNotifications ? '✓' : '○'} WoT filter on Notifications</div>
              <div>
                {settings.replyBotFilterEnabled ? '✓' : '○'} Fast reply-bot filter ({settings.replyBotMaxSeconds}s)
              </div>
              <div>
                {settings.nip85Enabled ? '✓' : '○'} Opt-in NIP-85 provider assertions
              </div>
            </div>
          </div>
        )

      case 'backup':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-fw-success-text" />
                <span>Sovereign Archive</span>
              </span>
              <span className="text-[11px] font-bold text-fw-accent-text">JSONL Standard</span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2 text-xs text-fw-text-secondary leading-relaxed">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-fw-muted">
                Portable Recovery
              </div>
              <p>
                Exports include signed Nostr events (profile, follows, relay lists, notes, bookmarks,
                and lists) in standard newline-delimited JSON so you can re-broadcast to any relay
                at any time.
              </p>
            </div>
          </div>
        )

      case 'mutes':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <VolumeX className="w-3.5 h-3.5 text-fw-success-text" />
                <span>Mute Summary</span>
              </span>
              <span className="text-[11px] font-bold text-fw-text tabular-nums">
                {totalMutedUsers + totalMutedTags + totalMutedWords} total
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 grid grid-cols-3 gap-2 text-center">
              <div>
                <div className="text-lg font-extrabold text-fw-text tabular-nums">{totalMutedUsers}</div>
                <div className="text-[10px] text-fw-muted uppercase font-bold">Users</div>
              </div>
              <div>
                <div className="text-lg font-extrabold text-fw-text tabular-nums">{totalMutedTags}</div>
                <div className="text-[10px] text-fw-muted uppercase font-bold">#Tags</div>
              </div>
              <div>
                <div className="text-lg font-extrabold text-fw-text tabular-nums">{totalMutedWords}</div>
                <div className="text-[10px] text-fw-muted uppercase font-bold">Words</div>
              </div>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 text-xs text-fw-muted leading-relaxed">
              Synced with NIP-51 <span className="font-mono text-fw-text">kind:10000</span>. Private
              encrypted mute entries stay NIP-44 encrypted inside your event content.
            </div>
          </div>
        )

      case 'privacy':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-fw-success-text" />
                <span>Opsec Posture</span>
              </span>
              <span className="text-[11px] font-bold text-fw-success-text uppercase">
                {authMethod || 'Read-Only'}
              </span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-fw-muted">Active Signer</span>
                <strong className="text-fw-text uppercase">{authMethod || 'None'}</strong>
              </div>
              <div className="flex justify-between border-t border-fw-outline-variant/60 pt-2">
                <span className="text-fw-muted">Browser Vault</span>
                <strong className="text-fw-text">{hasVault ? 'Encrypted' : 'Not stored'}</strong>
              </div>
              <div className="flex justify-between border-t border-fw-outline-variant/60 pt-2">
                <span className="text-fw-muted">Strict Relay-Only</span>
                <strong className={settings.strictRelayOnly ? 'text-fw-success-text' : 'text-fw-text'}>
                  {settings.strictRelayOnly ? 'Enabled' : 'Standard'}
                </strong>
              </div>
              <div className="flex justify-between border-t border-fw-outline-variant/60 pt-2">
                <span className="text-fw-muted">Telemetry &amp; Trackers</span>
                <strong className="text-fw-success-text">Zero</strong>
              </div>
            </div>
          </div>
        )

      case 'android':
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
                <span>Mobile Companion</span>
              </span>
              <span className="text-[11px] font-bold text-violet-800 dark:text-violet-400">Android</span>
            </div>
            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2 text-xs text-fw-text-secondary leading-relaxed">
              <p>
                Native Kotlin client with local SQLite 2-hop Web of Trust, Tor / Orbot routing,
                NIP-55 external signer support, NIP-5D Arcade, and signed APK / Zapstore releases.
              </p>
            </div>
          </div>
        )

      default:
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
                <span>Sovereign Architecture</span>
              </span>
            </div>
            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] p-4 space-y-2 text-xs text-fw-text-secondary leading-relaxed">
              <p>
                Static client built strictly on open Nostr NIPs. Zero analytics, zero ad trackers,
                zero custody of your keys or funds.
              </p>
            </div>
          </div>
        )
    }
  }

  return (
    <aside
      data-testid="settings-context-inspector"
      className="hidden xl:flex flex-col w-[390px] shrink-0 border-l border-fw-outline-variant bg-fw-surface-1/40 p-5 gap-4 sticky top-0 h-dvh overflow-y-auto fw-no-scrollbar"
    >
      {renderSectionPanel()}
    </aside>
  )
}
