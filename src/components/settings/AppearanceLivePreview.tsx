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
        ? 'Reading Paper'
        : themeLightSurface === 'crisp'
          ? 'Crisp White'
          : 'Warm Stone'

  const displayName = profile?.display_name || profile?.name || 'Fire Wisp User'
  const handle = profile?.nip05?.replace(/^_@/, '') || 'you@firewisp.de'
  const previewPk = pubkey || '0'.repeat(64)

  return (
    <div data-testid="settings-live-preview" className="flex flex-col gap-4">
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
          className="text-left rounded-[10px] p-3.5 border border-[#d4cfc4] bg-[#edebe6] text-[#22201d] hover:border-[#c84b0f] transition cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider">
            <span className="text-[#4d473e]">Warm Stone Light Peek</span>
            <span className="text-[#842b06]">Try Light →</span>
          </div>
          <p className="text-xs text-[#3f3b34] leading-snug">
            Calm #EDEBE6 stone canvas with #FAF9F6 cards and optional low-glare Reading Paper mode.
          </p>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setThemeMode('dark')}
          className="text-left rounded-[10px] p-3.5 border border-[#24221e] bg-[#141311] text-[#f4f2ed] hover:border-[#e8590c] transition cursor-pointer space-y-1"
        >
          <div className="flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider">
            <span className="text-[#b0b6c2]">Deep Obsidian Dark Peek</span>
            <span className="text-[#ffb16d]">Try Dark →</span>
          </div>
          <p className="text-xs text-[#d1d5db] leading-snug">
            Warm-neutral #141311 charcoal dark mode with optional true #000000 OLED Black toggle.
          </p>
        </button>
      )}
    </div>
  )
}
