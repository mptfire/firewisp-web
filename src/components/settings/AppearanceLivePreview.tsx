import { Check, Heart, MessageCircle, Repeat2, Zap } from 'lucide-react'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { ACCENT_DEFINITIONS, resolveEffectiveMode } from '../../lib/theme'
import { Avatar } from '../Avatar'

export function AppearanceLivePreview() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const profile = useNostrStore((s) => (pubkey ? s.profiles[pubkey.toLowerCase()] : undefined))
  const themeId = useSettingsStore((s) => s.themeId)
  const themeMode = useSettingsStore((s) => s.themeMode)
  const themeAccent = useSettingsStore((s) => s.themeAccent)
  const themeOledBlack = useSettingsStore((s) => s.themeOledBlack)
  const themeLightSurface = useSettingsStore((s) => s.themeLightSurface)
  const notificationsExpanded = useSettingsStore((s) => s.notificationsExpanded)
  const setThemeMode = useSettingsStore((s) => s.setThemeMode)

  const effectiveMode = resolveEffectiveMode({ theme: themeId, mode: themeMode })
  const accentLabel = ACCENT_DEFINITIONS.find((a) => a.id === themeAccent)?.label ?? 'Ember'
  const surfaceLabel =
    effectiveMode === 'dark'
      ? themeOledBlack
        ? 'OLED Black'
        : 'Deep Obsidian'
      : themeLightSurface === 'warm'
        ? 'Warm Paper'
        : 'Crisp White'

  const displayName = profile?.display_name || profile?.name || 'Fire Wisp User'
  const handle = profile?.nip05?.replace(/^_@/, '') || 'you@firewisp.de'
  const previewPk = pubkey || '0'.repeat(64)

  return (
    <aside
      data-testid="settings-live-preview"
      className="hidden xl:flex flex-col w-[360px] shrink-0 border-l border-fw-outline-variant bg-fw-surface-1/40 p-5 gap-4 sticky top-0 h-dvh overflow-y-auto fw-no-scrollbar"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
          Live Preview
        </span>
        <span className="text-[11px] font-bold text-fw-accent-text truncate">
          {surfaceLabel} · {accentLabel}
        </span>
      </div>

      {/* Live Sample Note Card */}
      <div className="bg-fw-surface-0 border border-fw-outline-variant rounded-[10px] overflow-hidden">
        <div className="px-4 py-[var(--fw-note-py,0.875rem)] space-y-2.5">
          <div className="flex items-center gap-2.5">
            <Avatar
              src={profile?.picture}
              pubkey={previewPk}
              name={displayName}
              size="sm"
              disableHoverPreview
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-xs font-bold text-fw-text truncate">
                <span className="truncate">{displayName}</span>
                <Check className="w-3 h-3 text-fw-success-text shrink-0" />
              </div>
              <div className="text-[10px] text-fw-muted truncate">{handle} · 2m</div>
            </div>
          </div>
          <p className="fw-note-body text-fw-text">
            Clean surfaces with crisp borders make{' '}
            <span className="text-fw-accent-text font-semibold">#firewisp</span> and custom accent
            colors pop cleanly.
          </p>
          <div className="pt-2 border-t border-fw-outline-variant/60 flex items-center justify-between text-[11px] text-fw-muted">
            <span className="inline-flex items-center gap-1">
              <MessageCircle className="w-3.5 h-3.5" /> 12
            </span>
            <span className="inline-flex items-center gap-1">
              <Repeat2 className="w-3.5 h-3.5" /> 8
            </span>
            <span className="inline-flex items-center gap-1">
              <Heart className="w-3.5 h-3.5" /> 41
            </span>
            <span className="inline-flex items-center gap-1 text-fw-accent-text font-bold">
              <Zap className="w-3.5 h-3.5" /> 420
            </span>
          </div>
        </div>
      </div>

      {/* Live Notification Density Preview */}
      <div className="bg-fw-surface-1 border border-fw-outline-variant rounded-[10px] p-3.5 space-y-2">
        <div className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
          Notification · {notificationsExpanded ? 'Detailed' : 'Compact'}
        </div>
        <div className="flex items-start gap-2.5 text-xs">
          <Zap className="w-3.5 h-3.5 text-fw-accent-text mt-0.5 shrink-0" />
          <Avatar pubkey={'a'.repeat(64)} name="TG" size="xs" disableHoverPreview />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-fw-text truncate">Builder</span>
              <span className="text-[10px] text-fw-muted shrink-0">3m</span>
            </div>
            <p className="text-[11px] text-fw-muted truncate">zapped 210 sats to your note</p>
            {notificationsExpanded && (
              <p className="mt-1.5 text-[11px] text-fw-text-secondary bg-fw-surface-0 border border-fw-outline-variant/60 px-2.5 py-1.5 rounded-md line-clamp-2">
                &ldquo;Loving the clean surface contrast and instant theme preview!&rdquo;
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Buttons & Active Contrast Preview */}
      <div className="bg-fw-surface-1 border border-fw-outline-variant rounded-[10px] p-3.5 space-y-2.5">
        <div className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
          Controls &amp; Contrast
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            data-fw-primary-preview=""
            className="px-3.5 py-1.5 rounded-md bg-fw-primary text-fw-on-primary text-xs font-bold"
          >
            New Post
          </span>
          <span className="px-3.5 py-1.5 rounded-md bg-fw-surface-0 border border-fw-primary text-fw-accent-text text-xs font-bold">
            Following
          </span>
        </div>
        <p className="text-[11px] text-fw-muted leading-relaxed">
          All 18 primary accents are WCAG 2.1 AA contrast-verified across Dark and Light surfaces.
        </p>
      </div>

      {/* Quick Opposite Polarity Peek */}
      {effectiveMode === 'dark' ? (
        <button
          type="button"
          onClick={() => setThemeMode('light')}
          className="text-left rounded-[10px] p-3.5 border border-[#d9e0e6] bg-[#ffffff] text-[#0f1419] hover:border-[#e65100] transition cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider">
            <span className="text-[#4b5563]">Crisp White Light Peek</span>
            <span className="text-[#e65100]">Try Light →</span>
          </div>
          <p className="text-xs text-[#334155] leading-snug">
            Clean #FFFFFF reading canvas with subtle #F5F7F9 surfaces and optional Warm Paper mode.
          </p>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setThemeMode('dark')}
          className="text-left rounded-[10px] p-3.5 border border-[#2d303d] bg-[#0d0e12] text-[#f3f4f6] hover:border-[#e8590c] transition cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider">
            <span className="text-[#b0b6c2]">Deep Obsidian Dark Peek</span>
            <span className="text-[#ffb16d]">Try Dark →</span>
          </div>
          <p className="text-xs text-[#d1d5db] leading-snug">
            Crisp #0D0E12 near-black dark mode with optional true #000000 OLED Black toggle.
          </p>
        </button>
      )}
    </aside>
  )
}
