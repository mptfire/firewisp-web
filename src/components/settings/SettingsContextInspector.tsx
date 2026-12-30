import {
  Check,
  Image as ImageIcon,
  Lock,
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
  const pubkey = useAuthStore((s) => s.pubkey)
  const eventsCount = useNostrStore((s) => Object.keys(s.events).length)
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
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
            <div data-testid="preview-language" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-fw-muted">
                <span>Sample Note Preview</span>
                <span className="text-fw-accent-text uppercase">{translationTarget}</span>
              </div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/70 p-2.5 text-xs text-fw-text">
                “Coffee first, then code — what a morning!”
              </div>
              {translationEnabled && browserSupport.supported ? (
                <div className="rounded-lg border border-fw-primary/30 bg-fw-primary/[0.05] p-2.5 space-y-1">
                  <div className="flex items-center justify-between text-[10px] text-fw-accent-text font-semibold">
                    <span>Translated ({translationTarget.toUpperCase()})</span>
                    <span className="text-fw-muted font-normal">{translationAuto ? 'Auto' : 'Manual tap'}</span>
                  </div>
                  <p className="text-xs text-fw-text leading-snug">
                    {({
                      en: '“Coffee first, then code — what a morning!”',
                      de: '„Erst Kaffee, dann Code — was für ein Morgen!“',
                      es: '«Primero café, luego código: ¡qué mañana!»',
                      fr: '« D’abord le café, puis le code — quelle matinée ! »',
                      pt: '“Primeiro café, depois código — que manhã!”',
                      it: '«Prima il caffè, poi il codice: che mattina!»',
                      nl: '“Eerst koffie, dan code — wat een ochtend!”',
                      ja: '「まずコーヒー、それからコード。最高の朝だ！」',
                    } as Record<string, string>)[translationTarget] || '“Sample on-device translation preview”'}
                  </p>
                </div>
              ) : (
                <div className="rounded-lg bg-fw-surface-2/60 p-2 text-[11px] text-fw-muted">
                  Translation off — original text shown
                </div>
              )}
            </div>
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
            <div data-testid="preview-feed-layout" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-fw-muted">
                <span>Live Home Wireframe</span>
                <span className="text-fw-accent-text">{settings.pane3Widgets.length} widgets</span>
              </div>
              <div className="rounded-lg border border-fw-outline-variant bg-fw-surface-0 p-1.5 flex gap-1.5 h-36">
                {/* Mini left rail */}
                <div className="w-9 rounded bg-fw-surface-1 border border-fw-outline-variant/70 p-1 flex flex-col gap-1 shrink-0">
                  <div className="h-1.5 w-5 rounded-sm bg-fw-primary" />
                  <div className="h-1 w-full bg-fw-primary/30" />
                  <div className="h-1 w-3/4 bg-fw-surface-2" />
                  <div className="h-1 w-full bg-fw-surface-2" />
                  {settings.showBookmarksNav && <div className="h-1 w-4/5 bg-fw-primary/40" />}
                  {settings.showBlockClock && <div className="mt-auto h-2 w-full rounded-sm bg-fw-text/20" />}
                </div>
                {/* Mini center feed */}
                <div className="flex-1 rounded bg-fw-surface-1 border border-fw-outline-variant/70 p-1.5 flex flex-col gap-1.5 min-w-0">
                  {settings.showLiveNowBar && settings.liveBarPlacement === 'feed' && (
                    <div className="h-4 rounded bg-fw-primary/20 text-[8px] font-bold text-fw-accent-text flex items-center px-1">LIVE</div>
                  )}
                  <div className="flex items-center gap-0.5 h-1.5">
                    {forYouSources.map((src) => (
                      <span key={src} className="h-full flex-1 rounded-sm bg-fw-primary/50" title={src} />
                    ))}
                  </div>
                  <div className="space-y-1 mt-1">
                    <div className="h-2 w-3/4 bg-fw-surface-2 rounded-sm" />
                    <div className="h-6 w-full bg-fw-surface-2/70 rounded-sm" />
                    <div className="h-2 w-full bg-fw-surface-2 rounded-sm" />
                    <div className="h-2 w-2/3 bg-fw-surface-2 rounded-sm" />
                  </div>
                </div>
                {/* Mini Pane 3 — live ordered widget blocks */}
                <div className="w-[74px] rounded bg-fw-surface-1 border border-fw-outline-variant/70 p-1 flex flex-col gap-1 overflow-hidden shrink-0">
                  {settings.showLiveNowBar && settings.liveBarPlacement === 'sidebar' && (
                    <div className="h-4 rounded border border-fw-primary/30 bg-fw-primary/10 text-[8px] text-fw-accent-text flex items-center justify-center">Live Bar</div>
                  )}
                  {settings.pane3Widgets.map((wid) => (
                    <div key={wid} className="rounded border border-fw-outline-variant/80 bg-fw-surface-0 px-1 py-1 text-[9px] font-semibold text-fw-text truncate">
                      {{ 'hot-posts': 'Hot Posts', 'trending-tags': 'Tags', 'live-zaps': 'Zaps', 'live-now': 'Live', spaces: 'Spaces', listening: 'Listening' }[wid]}
                    </div>
                  ))}
                  {settings.pane3Widgets.length === 0 && <span className="text-[9px] text-fw-muted">No widgets</span>}
                </div>
              </div>
              <p className="text-[10px] text-fw-muted">Toggles widgets &amp; bars above update this map live.</p>
            </div>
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
                Left Feeds Menu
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
                  <span>Live Zaps widget</span>
                  <strong className="text-fw-text">{settings.showLiveZaps ? 'Shown' : 'Hidden'}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Global Audio &amp; EQ</span>
                  <strong className="text-fw-text">{settings.showGlobalAudio ? 'Shown' : 'Hidden'}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Media previews</span>
                  <strong className={settings.inlineMediaPlayback ? 'text-fw-text' : 'text-fw-accent-text'}>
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
            <div data-testid="preview-relays" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted pb-0.5">Live Relay Connections</div>
              {settings.relays.slice(0, 7).map((r) => {
                const st = relayStatuses[r.url] || 'disconnected'
                const dot =
                  st === 'connected'
                    ? 'bg-emerald-400'
                    : st === 'connecting'
                      ? 'bg-amber-400'
                      : 'bg-red-400'
                return (
                  <div key={r.url} className="flex items-center gap-2 text-[11px]">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
                    <span className="font-mono text-fw-text truncate">{r.url.replace(/^wss?:\/\//, '')}</span>
                  </div>
                )
              })}
            </div>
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
            <div data-testid="preview-blossom" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">Live Upload Target Preview</div>
              <div className="flex items-center gap-2 text-xs">
                <div className="w-9 h-9 rounded-lg bg-fw-primary/12 text-fw-accent-text flex items-center justify-center shrink-0">
                  <ImageIcon className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-fw-text">preview-photo.png</div>
                  <div className="text-[10px] text-fw-muted">SHA-256 content addressed</div>
                </div>
              </div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-primary/25 px-2 py-1.5 text-[10px] font-mono text-fw-accent-text break-all">
                {(settings.blossomServers[0] || 'https://').replace(/\/$/, '')}/9f2c81a4b6d0e3f5…c1a9.png
              </div>
              <div className="space-y-1 pt-1 border-t border-fw-outline-variant/60">
                {settings.blossomServers.slice(0, 4).map((u, idx) => (
                  <div key={u} className="flex items-center justify-between text-[10px]">
                    <span className="font-mono text-fw-text truncate max-w-[150px]">{u.replace(/^https?:\/\//, '')}</span>
                    <span className={idx === 0 ? 'text-fw-accent-text font-bold' : 'text-fw-muted'}>
                      {idx === 0 ? 'Primary' : `Fallback ${idx}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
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
            <div data-testid="preview-wallet" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-fw-muted">
                <span>Zap Action Preview</span>
                <span className="text-fw-zap-text">⚡ 21 sats</span>
              </div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/70 p-2.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-fw-text">Tap ⚡ on any note</span>
                <span className="px-2.5 py-1 rounded-md bg-fw-zap/20 text-fw-zap-text text-xs font-bold">Zap</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { key: 'nwc', label: 'Lightning NWC', on: nwcConnected },
                  { key: 'swc', label: 'Scruple SWC', on: swcConnected },
                ].map((rail) => {
                  const active = settings.preferredZapMethod === rail.key
                  return (
                    <div
                      key={rail.key}
                      className={`rounded-lg border p-2 text-center text-[11px] font-bold ${
                        active ? 'border-fw-primary/50 bg-fw-primary/[0.07] text-fw-accent-text' : 'border-fw-outline-variant text-fw-muted'
                      }`}
                    >
                      {rail.label}
                      <span className="block text-[10px] font-normal text-fw-muted mt-0.5">
                        {rail.on ? 'Connected' : 'Not linked'}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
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
            <div data-testid="preview-pow" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">Stamped Note Preview</div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/70 p-2.5 space-y-2">
                <p className="text-xs text-fw-text">Example note signed with NIP-13 proof…</p>
                {settings.notePowEnabled ? (
                  <span className="inline-block px-1.5 py-0.5 rounded bg-fw-surface-2 font-mono text-[10px] text-fw-accent-text">
                    nonce: 83920174, {activeNotePowBits}
                  </span>
                ) : (
                  <span className="text-[10px] text-fw-muted">PoW disabled — no nonce tag</span>
                )}
                <div className="space-y-1">
                  <div className="h-1.5 w-full rounded-full bg-fw-surface-2 overflow-hidden">
                    <div className="h-full bg-fw-primary transition-all" style={{ width: `${Math.min(100, activeNotePowBits / 28 * 100)}%` }} />
                  </div>
                  <div className="text-[10px] text-fw-muted">{estimatePowLabel(activeNotePowBits)}</div>
                </div>
              </div>
            </div>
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
            <div data-testid="preview-wot" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">Live Filter Simulation</div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/60 p-2 flex items-center justify-between text-xs">
                <span className="text-fw-text">Followed author</span>
                <span className="text-[10px] font-semibold text-fw-accent-text">Shown</span>
              </div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/60 p-2 flex items-center justify-between text-xs">
                <span className="text-fw-text">2-hop · {settings.wotMinVouches} vouches</span>
                <span className="text-[10px] font-semibold text-fw-accent-text">Trusted</span>
              </div>
              <div className={`rounded-lg border p-2 flex items-center justify-between text-xs ${settings.spamFilterEnabled ? 'border-fw-outline-variant/40 opacity-60 bg-fw-surface-2/40' : 'border-fw-outline-variant/60 bg-fw-surface-1'}`}>
                <span className="text-fw-text">Unvouched stranger</span>
                <span className="text-[10px] font-semibold text-fw-muted">
                  {settings.spamFilterEnabled ? 'Filtered' : 'Visible'}
                </span>
              </div>
            </div>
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
            <div data-testid="preview-backup" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">Export Payload Preview (JSONL)</div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/70 p-2 font-mono text-[10px] text-fw-text space-y-1 overflow-x-auto">
                <div>{`{"kind":0,"pubkey":"${(pubkey || 'anon…').slice(0, 10)}…"}`}</div>
                <div>{`{"kind":3,"tags":"×${followsCount} p-tags"}`}</div>
                <div>{`{"kind":10002,"tags":"×${settings.relays.length} r-tags"}`}</div>
                <div>{`{"kind":10000,"muted":"×${totalMutedUsers + totalMutedTags} entries"}`}</div>
                <div className="text-fw-muted">{`/* + ${eventsCount.toLocaleString()} cached notes */`}</div>
              </div>
            </div>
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
            <div data-testid="preview-mutes" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-1.5">
              <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">Live Mute Preview</div>
              <div className="rounded-lg bg-fw-surface-2/40 border border-fw-outline-variant/40 p-2 opacity-60 flex items-center justify-between text-xs">
                <span className="text-fw-text truncate">
                  Sample post with {settings.mutedHashtags[0] ? `#${settings.mutedHashtags[0]}` : settings.mutedWords[0] || '#noisytopic'}
                </span>
                <span className="text-[10px] font-semibold text-fw-muted shrink-0 ml-2">Hidden</span>
              </div>
              <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant/60 p-2 flex items-center justify-between text-xs">
                <span className="text-fw-text">Unmuted follow post</span>
                <span className="text-[10px] font-semibold text-fw-accent-text">Shown</span>
              </div>
            </div>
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
            <div data-testid="preview-privacy" className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-fw-muted">
                <span>Media Privacy Preview</span>
                <span className={settings.inlineMediaPlayback ? 'text-fw-text' : 'text-fw-accent-text'}>
                  {settings.inlineMediaPlayback ? 'Inline' : 'Links only'}
                </span>
              </div>
              {settings.inlineMediaPlayback ? (
                <div className="rounded-lg border border-fw-primary/25 bg-fw-primary/[0.08] h-20 flex flex-col items-center justify-center gap-1">
                  <ImageIcon className="w-5 h-5 text-fw-accent-text" />
                  <span className="text-[10px] font-semibold text-fw-text">External image loads inline</span>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-fw-outline bg-fw-surface-1 h-20 flex flex-col items-center justify-center gap-1">
                  <Lock className="w-4 h-4 text-fw-accent-text" />
                  <span className="text-[10px] font-semibold text-fw-text">Blocked until you tap</span>
                </div>
              )}
            </div>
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
                <Smartphone className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>Android App Preview</span>
              </span>
              <span className="text-[11px] font-bold text-fw-accent-text">Live theme</span>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 flex justify-center">
              <div className="w-40 rounded-[22px] border-2 border-fw-outline bg-fw-surface-0 overflow-hidden shadow-sm">
                <div className="h-3 bg-fw-surface-1 flex items-center justify-center">
                  <span className="w-8 h-1 rounded-full bg-fw-surface-3" />
                </div>
                <div className="px-2 py-1.5 border-b border-fw-outline-variant flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-sm bg-fw-primary" />
                  <span className="text-[10px] font-bold text-fw-text">Fire Wisp</span>
                </div>
                <div className="p-2 space-y-1.5">
                  <div className="h-3 rounded bg-fw-primary/15 border border-fw-primary/30" />
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="rounded border border-fw-outline-variant/70 p-1.5 space-y-1">
                      <div className="flex items-center gap-1">
                        <span className="w-3 h-3 rounded-full bg-fw-surface-3" />
                        <span className="h-1.5 w-12 rounded bg-fw-surface-2" />
                      </div>
                      <div className="h-1 w-full bg-fw-surface-2 rounded-sm" />
                      <div className="h-1 w-4/5 bg-fw-surface-2 rounded-sm" />
                    </div>
                  ))}
                </div>
                <div className="h-6 border-t border-fw-outline-variant bg-fw-surface-1 flex items-center justify-around px-2">
                  <span className="w-2.5 h-2.5 rounded-sm bg-fw-primary" />
                  <span className="w-2.5 h-2.5 rounded-sm bg-fw-surface-3" />
                  <span className="w-2.5 h-2.5 rounded-sm bg-fw-surface-3" />
                  <span className="w-2.5 h-2.5 rounded-sm bg-fw-surface-3" />
                </div>
              </div>
            </div>

            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-3 text-xs text-fw-text-secondary leading-relaxed">
              Native Kotlin client mirroring your accent &amp; theme — local 2-hop WoT, Tor routing, NIP-55 signer, NIP-5D Arcade, signed Zapstore APKs.
            </div>
          </div>
        )

      case 'about':
        return (
          <div data-testid="preview-about" className="flex flex-col gap-4">
            <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-xl p-4 space-y-3">
              <div className="flex items-center gap-3">
                <img src="/firewisp-logo.png" alt="Fire Wisp" className="w-10 h-10 rounded-xl shrink-0" />
                <div>
                  <div className="text-sm font-bold text-fw-text">Fire Wisp</div>
                  <div className="text-[11px] text-fw-muted">Privacy-focused Nostr web client</div>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5 text-center text-[10px] font-semibold text-fw-accent-text">
                {['NIP-17 DM', 'NIP-44', 'NIP-51', 'NIP-53', 'NIP-57', 'NIP-5D'].map((nip) => (
                  <span key={nip} className="rounded-md bg-fw-primary/[0.07] border border-fw-primary/20 py-1">{nip}</span>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs pt-2 border-t border-fw-outline-variant/60">
                <span className="text-fw-muted">Connected relays</span>
                <strong className="text-fw-text tabular-nums">{connectedRelayCount}/{totalRelayCount}</strong>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-fw-muted">Cached events</span>
                <strong className="text-fw-text tabular-nums">{eventsCount.toLocaleString()}</strong>
              </div>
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
      className="hidden lg:flex flex-col w-[240px] xl:w-[340px] shrink-0 border-l border-fw-outline-variant bg-fw-surface-1/40 p-4 xl:p-5 gap-4 sticky top-0 h-dvh overflow-y-auto fw-no-scrollbar"
    >
      {renderSectionPanel()}
    </aside>
  )
}
