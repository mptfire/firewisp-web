import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Download,
  Loader2,
  LogIn,
  RotateCcw,
  Settings,
  ShieldCheck,
  Upload,
} from 'lucide-react'
import { WotSocialGraphPanel } from '../components/settings/WotSocialGraphPanel'
import { WotStatsCard } from '../components/settings/WotStatsCard'
import { formatRelativeTime } from '../lib/format'
import { countWotAuthorsForThreshold, getWotAuthorsForThreshold } from '../lib/nostr/wot'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'

export function WotPage() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const follows = useNostrStore((s) => s.follows)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)

  const settings = useSettingsStore()
  const wotEntries = useWotStore((s) => s.entries)
  const wotHop3Entries = useWotStore((s) => s.hop3Entries)
  const wotMuteCounts = useWotStore((s) => s.muteCounts)
  const wotCrawlMethod = useWotStore((s) => s.crawlMethod)
  const wotUpdatedAt = useWotStore((s) => s.updatedAt)
  const wotFollowsCrawled = useWotStore((s) => s.followsCrawled)
  const wotCrawling = useWotStore((s) => s.crawling)
  const wotCrawlProgress = useWotStore((s) => s.crawlProgress)
  const wotHistory = useWotStore((s) => s.history)
  const wotRefresh = useWotStore((s) => s.refreshWotGraph)
  const wotClearHistory = useWotStore((s) => s.clearHistory)
  const wotExportJson = useWotStore((s) => s.exportSnapshotJson)
  const wotImportJson = useWotStore((s) => s.importSnapshotJson)

  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const wotCachedCount = Object.keys(wotEntries).length
  const wotTrustedCount = countWotAuthorsForThreshold(wotEntries, settings.wotMinVouches)

  return (
    <div>
      <header className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 px-4 py-3 bg-fw-surface-0/90 backdrop-blur-md border-b border-fw-outline-variant flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Link
            to="/"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition"
            aria-label="Back to Feed"
            title="Back to Feed"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <ShieldCheck className="w-5 h-5 text-fw-success-text shrink-0" />
          <h1 className="font-bold text-base sm:text-lg truncate">Web of Trust</h1>
          <span className="px-2 py-0.5 rounded-full bg-fw-surface-1 border border-fw-outline-variant text-[10px] font-semibold text-fw-text-secondary">
            {wotCrawlMethod === 'negentropy' ? 'Negentropy' : 'REQ'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {pubkey && (
            <button
              type="button"
              disabled={wotCrawling || follows.length === 0}
              onClick={async () => {
                setStatusMsg(null)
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
                setStatusMsg({
                  ok: true,
                  text: `Refreshed WoT (${list.length} top 2-hop accounts ready).`,
                })
              }}
              className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-xs font-semibold text-fw-on-primary inline-flex items-center gap-1.5 cursor-pointer"
            >
              {wotCrawling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              Refresh WoT now
            </button>
          )}
          <Link
            to="/settings"
            className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition"
            title="Open full Settings"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Settings</span>
          </Link>
        </div>
      </header>

      <div className="p-4 space-y-4">
        {!pubkey ? (
          <div className="p-8 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant text-center space-y-3">
            <ShieldCheck className="w-8 h-8 mx-auto text-fw-success-text" />
            <h2 className="text-base font-bold">Personal Web of Trust</h2>
            <p className="text-xs text-fw-muted max-w-sm mx-auto">
              Sign in to build, explore, and filter Nostr with your local 2-hop and 3-hop Web of Trust graph.
            </p>
            <button
              type="button"
              onClick={openAuthModal}
              className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              Sign In
            </button>
          </div>
        ) : (
          <>
            <div className="p-3 rounded-xl bg-fw-surface-1 border border-fw-outline-variant space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-fw-text">
                    {wotTrustedCount.toLocaleString()} trusted 2-hop accounts{' '}
                    <span className="text-fw-muted font-normal">
                      ({wotCachedCount.toLocaleString()} cached ·{' '}
                      {wotFollowsCrawled || follows.length} follows sampled)
                    </span>
                  </div>
                  <div className="text-[11px] text-fw-muted">
                    {wotCrawling
                      ? `Crawling Web of Trust… ${wotCrawlProgress}%`
                      : wotUpdatedAt > 0
                        ? `Last updated ${formatRelativeTime(wotUpdatedAt)} ago`
                        : 'Graph not cached locally yet'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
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
                      setStatusMsg({ ok: true, text: 'Exported WoT snapshot JSON.' })
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-fw-accent-text" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-fw-success-text" />
                    Import JSON
                  </button>
                  <input
                    ref={fileInputRef}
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
                          setStatusMsg({ ok: false, text: res.error || 'Import failed.' })
                        } else {
                          setStatusMsg({
                            ok: true,
                            text: `Imported ${res.count.toLocaleString()} WoT entries into IndexedDB.`,
                          })
                        }
                      } catch {
                        setStatusMsg({ ok: false, text: 'Failed to read WoT JSON file.' })
                      }
                    }}
                  />
                </div>
              </div>
              {wotCrawling && (
                <div className="w-full h-1.5 rounded-full bg-fw-surface-2 overflow-hidden">
                  <div
                    className="h-full bg-fw-primary transition-all duration-200"
                    style={{ width: `${wotCrawlProgress}%` }}
                  />
                </div>
              )}
              {statusMsg && (
                <p className={`text-[11px] ${statusMsg.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
                  {statusMsg.text}
                </p>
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
                setStatusMsg({ ok: true, text: 'Cleared local WoT stats history.' })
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

            <div className="p-3 rounded-xl bg-fw-surface-1 border border-fw-outline-variant space-y-2.5 text-xs">
              <div className="font-semibold text-[11px] uppercase tracking-wider text-fw-muted">
                Quick WoT Controls
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-fw-text">Min follow vouches</div>
                    <div className="text-[11px] text-fw-muted">Threshold for 2-hop trust</div>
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
                    className="px-2 py-1 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text text-xs cursor-pointer"
                  >
                    <option value={1}>1+ follow</option>
                    <option value={2}>2+ follows</option>
                    <option value={3}>3+ follows</option>
                    <option value={5}>5+ follows</option>
                  </select>
                </div>

                <label className="p-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center justify-between gap-2 cursor-pointer">
                  <div>
                    <div className="font-medium text-fw-text">NIP-77 Negentropy sync</div>
                    <div className="text-[11px] text-fw-muted">Delta crawl via relay.firewisp.de</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.wotUseNegentropy}
                    onChange={(e) => settings.setWotUseNegentropy(e.target.checked)}
                    className="accent-fw-primary"
                  />
                </label>

                <label className="p-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center justify-between gap-2 cursor-pointer">
                  <div>
                    <div className="font-medium text-fw-text">Opt-in 3rd-hop crawl</div>
                    <div className="text-[11px] text-fw-muted">Runs off-thread in a Web Worker</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.wotEnable3rdHop}
                    onChange={(e) => settings.setWotEnable3rdHop(e.target.checked)}
                    className="accent-fw-primary"
                  />
                </label>

                <div className="p-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.wotCollectiveMuteDownrank}
                      onChange={(e) => settings.setWotCollectiveMuteDownrank(e.target.checked)}
                      className="accent-fw-primary"
                    />
                    <div>
                      <div className="font-medium text-fw-text">Collective mute down-rank</div>
                      <div className="text-[11px] text-fw-muted">Flag accounts muted by follows</div>
                    </div>
                  </label>
                  <select
                    aria-label="Collective follow mute threshold"
                    disabled={!settings.wotCollectiveMuteDownrank}
                    value={settings.wotCollectiveMuteThreshold}
                    onChange={(e) => settings.setWotCollectiveMuteThreshold(Number(e.target.value))}
                    className="px-2 py-1 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text text-xs cursor-pointer disabled:opacity-50"
                  >
                    <option value={2}>2+ mutes</option>
                    <option value={3}>3+ mutes</option>
                    <option value={5}>5+ mutes</option>
                  </select>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
