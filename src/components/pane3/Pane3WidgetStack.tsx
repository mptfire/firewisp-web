import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, ChevronUp, Flame, Hash, Mic, Music, Radio, Settings2, Zap } from 'lucide-react'
import {
  PANE3_WIDGET_IDS,
  useSettingsStore,
  type Pane3WidgetId,
} from '../../lib/store/useSettingsStore'
import { LiveZapsCard } from '../LiveZapsCard'
import { HotPostsWidget } from './HotPostsWidget'
import { LiveNowWidget } from './LiveNowWidget'
import { SpacesWidget } from './SpacesWidget'
import { ListeningWidget } from './ListeningWidget'
import { Pane3WidgetShell } from './Pane3WidgetShell'
import { TrendingTagsWidget } from './TrendingTagsWidget'

const WIDGET_META: Record<Pane3WidgetId, { label: string; description: string }> = {
  'hot-posts': { label: 'Hot Posts', description: 'Compact text-first trending notes' },
  'trending-tags': { label: 'Trending Tags', description: 'Top hashtags from trending notes' },
  'live-zaps': { label: 'Live Zaps', description: 'Recent NIP-57 zaps (Friends or Global)' },
  'live-now': { label: 'Live Now', description: 'Active live streams right now' },
  spaces: { label: 'Spaces', description: 'Optional: live audio Spaces' },
  listening: { label: 'Listening', description: 'Optional: what follows are listening to' },
}

export function Pane3WidgetStack() {
  const widgets = useSettingsStore((s) => s.pane3Widgets)
  const togglePane3Widget = useSettingsStore((s) => s.togglePane3Widget)
  const movePane3Widget = useSettingsStore((s) => s.movePane3Widget)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!settingsOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSettingsOpen(false)
    }
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [settingsOpen])

  return (
    <div data-testid="pane3-widget-stack" className="space-y-3">
      <div ref={wrapRef} className="relative flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted">
          Widgets
        </span>
        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          aria-expanded={settingsOpen}
          aria-label="Customize right sidebar widgets"
          data-testid="pane3-widgets-settings-btn"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-fw-muted hover:text-fw-accent-text transition cursor-pointer"
        >
          <Settings2 className="w-3.5 h-3.5" />
          Customize
        </button>

        {settingsOpen && (
          <div
            role="menu"
            aria-label="Right sidebar widgets"
            className="absolute right-0 top-full mt-1.5 z-40 w-64 rounded-xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl p-2"
          >
            <div className="px-2 pt-1 pb-2 text-[11px] font-semibold text-fw-text">
              Show or reorder widgets
            </div>
            <div className="space-y-1">
              {PANE3_WIDGET_IDS.map((id) => {
                const enabled = widgets.includes(id)
                const orderIdx = widgets.indexOf(id)
                return (
                  <div
                    key={id}
                    className="flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-fw-surface-2/60"
                  >
                    <button
                      type="button"
                      aria-pressed={enabled}
                      onClick={() => togglePane3Widget(id)}
                      className="flex-1 flex items-center gap-2 min-w-0 text-left cursor-pointer"
                    >
                      <span
                        aria-hidden="true"
                        className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border transition ${
                          enabled
                            ? 'bg-fw-primary border-fw-primary text-fw-on-primary'
                            : 'border-fw-outline bg-fw-surface-0 text-transparent'
                        }`}
                      >
                        <Check className="w-3 h-3" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-fw-text">
                          {WIDGET_META[id].label}
                        </span>
                        <span className="block text-[10px] text-fw-muted truncate">
                          {WIDGET_META[id].description}
                        </span>
                      </span>
                    </button>
                    {enabled && (
                      <div className="flex items-center shrink-0">
                        <button
                          type="button"
                          disabled={orderIdx === 0}
                          onClick={() => movePane3Widget(id, -1)}
                          aria-label={`Move ${WIDGET_META[id].label} up`}
                          className="p-1 text-fw-muted hover:text-fw-text disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={orderIdx === widgets.length - 1}
                          onClick={() => movePane3Widget(id, 1)}
                          aria-label={`Move ${WIDGET_META[id].label} down`}
                          className="p-1 text-fw-muted hover:text-fw-text disabled:opacity-30 cursor-pointer disabled:cursor-default"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      {widgets.map((id) => {
        if (id === 'hot-posts') {
          return (
            <Pane3WidgetShell
              key={id}
              title="Hot Posts"
              testId="pane3-widget-hot-posts"
              icon={<Flame className="w-3.5 h-3.5 text-fw-accent-text" />}
              onHide={() => togglePane3Widget(id)}
            >
              <HotPostsWidget />
            </Pane3WidgetShell>
          )
        }
        if (id === 'trending-tags') {
          return (
            <Pane3WidgetShell
              key={id}
              title="Trending Tags"
              testId="pane3-widget-trending-tags"
              icon={<Hash className="w-3.5 h-3.5 text-fw-accent-text" />}
              onHide={() => togglePane3Widget(id)}
            >
              <TrendingTagsWidget />
            </Pane3WidgetShell>
          )
        }
        if (id === 'live-zaps') {
          return (
            <Pane3WidgetShell
              key={id}
              title="Live Zaps"
              testId="pane3-widget-live-zaps"
              icon={<Zap className="w-3.5 h-3.5 text-fw-zap-text fill-fw-zap/30" />}
              onHide={() => togglePane3Widget(id)}
            >
              <LiveZapsCard />
            </Pane3WidgetShell>
          )
        }
        if (id === 'live-now') {
          return (
            <Pane3WidgetShell
              key={id}
              title="Live Now"
              testId="pane3-widget-live-now"
              icon={<Radio className="w-3.5 h-3.5 text-fw-accent-text" />}
              onHide={() => togglePane3Widget(id)}
            >
              <LiveNowWidget />
            </Pane3WidgetShell>
          )
        }
        if (id === 'spaces') {
          return (
            <Pane3WidgetShell
              key={id}
              title="Spaces"
              testId="pane3-widget-spaces"
              icon={<Mic className="w-3.5 h-3.5 text-fw-accent-text" />}
              onHide={() => togglePane3Widget(id)}
            >
              <SpacesWidget />
            </Pane3WidgetShell>
          )
        }
        return (
          <Pane3WidgetShell
            key={id}
            title="Listening"
            testId="pane3-widget-listening"
            icon={<Music className="w-3.5 h-3.5 text-fw-accent-text" />}
            onHide={() => togglePane3Widget(id)}
          >
            <ListeningWidget />
          </Pane3WidgetShell>
        )
      })}

      {widgets.length === 0 && (
        <p className="text-xs text-fw-muted px-1 py-3">
          All widgets hidden. Use Customize above to add one back.
        </p>
      )}
    </div>
  )
}
