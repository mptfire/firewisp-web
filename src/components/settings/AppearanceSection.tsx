import {
  AlignJustify,
  Check,
  Columns2,
  LayoutList,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Rows3,
  Square,
  Sun,
} from 'lucide-react'
import { useT } from '../../lib/i18n'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import {
  ACCENT_DEFINITIONS,
  DEFAULT_THEME_PREF,
  getThemeDefinition,
  resolveEffectiveMode,
  THEME_DEFINITIONS,
  type FeedDensity,
  type FontScale,
} from '../../lib/theme'
import { SettingsSection } from './SettingsSection'

interface AppearanceSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

const FONT_SCALE_OPTIONS: ReadonlyArray<{ id: FontScale; label: string }> = [
  { id: 'compact', label: 'Small' },
  { id: 'default', label: 'Default' },
  { id: 'large', label: 'Large' },
  { id: 'largest', label: 'Largest' },
]

const FEED_DENSITY_OPTIONS: ReadonlyArray<{ id: FeedDensity; label: string; desc: string }> = [
  { id: 'full', label: 'Full', desc: 'Generous spacing & full media' },
  { id: 'detailed', label: 'Detailed', desc: 'Balanced density' },
  { id: 'compact', label: 'Compact', desc: 'Tighter rows & shorter previews' },
]

/** Local-only Appearance customizer in Settings -> Appearance. */
export function AppearanceSection({ isOpen, onToggle }: AppearanceSectionProps) {
  const t = useT()
  const themeId = useSettingsStore((s) => s.themeId)
  const themeMode = useSettingsStore((s) => s.themeMode)
  const themeAccent = useSettingsStore((s) => s.themeAccent)
  const themeOledBlack = useSettingsStore((s) => s.themeOledBlack)
  const themeFontScale = useSettingsStore((s) => s.themeFontScale)
  const themeAvatarStyle = useSettingsStore((s) => s.themeAvatarStyle)
  const themeLayoutMode = useSettingsStore((s) => s.themeLayoutMode)
  const themeFeedDensity = useSettingsStore((s) => s.themeFeedDensity)
  const notificationsExpanded = useSettingsStore((s) => s.notificationsExpanded)

  const setThemeId = useSettingsStore((s) => s.setThemeId)
  const setThemeMode = useSettingsStore((s) => s.setThemeMode)
  const setThemeAccent = useSettingsStore((s) => s.setThemeAccent)
  const setThemeOledBlack = useSettingsStore((s) => s.setThemeOledBlack)
  const setThemeFontScale = useSettingsStore((s) => s.setThemeFontScale)
  const setThemeAvatarStyle = useSettingsStore((s) => s.setThemeAvatarStyle)
  const setThemeLayoutMode = useSettingsStore((s) => s.setThemeLayoutMode)
  const setThemeFeedDensity = useSettingsStore((s) => s.setThemeFeedDensity)
  const setNotificationsExpanded = useSettingsStore((s) => s.setNotificationsExpanded)
  const resetAppearance = useSettingsStore((s) => s.resetAppearance)

  const activeTheme = getThemeDefinition(themeId)
  const effectiveMode = resolveEffectiveMode({ theme: themeId, mode: themeMode })
  const supportsOled = effectiveMode === 'dark'
  const isDefault =
    themeId === DEFAULT_THEME_PREF.theme &&
    themeMode === DEFAULT_THEME_PREF.mode &&
    themeAccent === DEFAULT_THEME_PREF.accent &&
    !themeOledBlack &&
    themeFontScale === 'default' &&
    themeAvatarStyle === 'circle' &&
    themeLayoutMode === 'two-column' &&
    themeFeedDensity === 'full'

  const modeBadgeLabel =
    themeMode === 'system'
      ? t('settings.mode_system')
      : themeMode === 'light'
        ? t('settings.mode_light')
        : t('settings.mode_dark')
  const badgeText =
    activeTheme.modes.length > 1
      ? `${activeTheme.label} · ${modeBadgeLabel}`
      : activeTheme.label

  const cardClass = (selected: boolean) =>
    `p-3 border text-center transition cursor-pointer flex flex-col items-center justify-center gap-1.5 ${
      selected
        ? 'border-fw-primary bg-fw-primary-container text-fw-text'
        : 'border-fw-outline-variant bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
    }`

  return (
    <SettingsSection
      id="appearance"
      title={t('settings.appearance')}
      icon={Palette}
      accent="interface"
      badge={
        <span className="text-[11px] text-fw-accent-text font-medium">{badgeText}</span>
      }
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="space-y-5">
        {/* Theme Mode (System | Light | Dark) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-fw-text">{t('settings.color_mode')}</span>
            {!isDefault && (
              <button
                type="button"
                onClick={resetAppearance}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-[11px] text-fw-text-secondary hover:text-fw-text cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
                {t('settings.reset_appearance')}
              </button>
            )}
          </div>

          {activeTheme.id === 'ember' ? (
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                aria-pressed={themeMode === 'system'}
                onClick={() => setThemeMode('system')}
                className={cardClass(themeMode === 'system')}
              >
                <Monitor className="w-4 h-4 text-fw-accent-text" />
                <span className="text-xs font-semibold">{t('settings.mode_system')}</span>
              </button>
              <button
                type="button"
                aria-pressed={themeMode === 'light'}
                onClick={() => setThemeMode('light')}
                className={cardClass(themeMode === 'light')}
              >
                <Sun className="w-4 h-4 text-fw-accent-text" />
                <span className="text-xs font-semibold">{t('settings.mode_light')}</span>
              </button>
              <button
                type="button"
                aria-pressed={themeMode === 'dark'}
                onClick={() => setThemeMode('dark')}
                className={cardClass(themeMode === 'dark')}
              >
                <Moon className="w-4 h-4 text-fw-accent-text" />
                <span className="text-xs font-semibold">{t('settings.mode_dark')}</span>
              </button>
            </div>
          ) : (
            <div className="px-3 py-2 bg-fw-surface-2 border border-fw-outline-variant flex items-center justify-between text-xs">
              <span className="text-fw-muted">
                {t('settings.color_mode_fixed_desc', [
                  activeTheme.label,
                  activeTheme.defaultMode === 'light'
                    ? t('settings.mode_light')
                    : t('settings.mode_dark'),
                ])}
              </span>
              <span className="font-semibold text-fw-accent-text shrink-0 ml-2">
                {activeTheme.defaultMode === 'light' ? t('settings.mode_light') : t('settings.mode_dark')}
              </span>
            </div>
          )}
        </div>

        {/* Layout (Two-column | Single-column) */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Layout</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={themeLayoutMode === 'two-column'}
              onClick={() => setThemeLayoutMode('two-column')}
              className={cardClass(themeLayoutMode === 'two-column')}
            >
              <Columns2 className="w-4 h-4 text-fw-accent-text" />
              <span className="text-xs font-semibold">Two-column</span>
              <span className="text-[10px] text-fw-muted">Feed + right discovery sidebar</span>
            </button>
            <button
              type="button"
              aria-pressed={themeLayoutMode === 'single-column'}
              onClick={() => setThemeLayoutMode('single-column')}
              className={cardClass(themeLayoutMode === 'single-column')}
            >
              <Square className="w-4 h-4 text-fw-accent-text" />
              <span className="text-xs font-semibold">Single-column</span>
              <span className="text-[10px] text-fw-muted">Focused wide reading view</span>
            </button>
          </div>
        </div>

        {/* Notification list style (Detailed | Compact) */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Notification list style</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={notificationsExpanded}
              onClick={() => setNotificationsExpanded(true)}
              className={cardClass(notificationsExpanded)}
            >
              <LayoutList className="w-4 h-4 text-fw-accent-text" />
              <span className="text-xs font-semibold">Detailed</span>
            </button>
            <button
              type="button"
              aria-pressed={!notificationsExpanded}
              onClick={() => setNotificationsExpanded(false)}
              className={cardClass(!notificationsExpanded)}
            >
              <AlignJustify className="w-4 h-4 text-fw-accent-text" />
              <span className="text-xs font-semibold">Compact</span>
            </button>
          </div>
        </div>

        {/* Normal feed style (Full | Detailed | Compact) */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Feed style</span>
          <div className="grid grid-cols-3 gap-2">
            {FEED_DENSITY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={themeFeedDensity === opt.id}
                onClick={() => setThemeFeedDensity(opt.id)}
                className={cardClass(themeFeedDensity === opt.id)}
              >
                <Rows3 className="w-4 h-4 text-fw-accent-text" />
                <span className="text-xs font-semibold">{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Primary color (18-color high-contrast square card grid) */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">{t('settings.accent_color')}</span>
          <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
            {ACCENT_DEFINITIONS.map((acc) => {
              const selected = themeAccent === acc.id
              const dotHex =
                acc.id === 'ember' && activeTheme.id !== 'ember'
                  ? (activeTheme.swatches[activeTheme.defaultMode === 'light' ? 'light' : 'dark']?.[2] ?? acc.swatchDark)
                  : effectiveMode === 'light'
                    ? acc.swatchLight
                    : acc.swatchDark
              return (
                <button
                  key={acc.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setThemeAccent(acc.id)}
                  className={cardClass(selected)}
                >
                  <span
                    aria-hidden="true"
                    className="w-5 h-5 rounded-full shrink-0 ring-1 ring-black/20"
                    style={{ backgroundColor: dotHex }}
                  />
                  <span className="text-[11px] font-semibold truncate max-w-full">{acc.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Avatar style (Circle | Square) */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Avatar style</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={themeAvatarStyle === 'circle'}
              onClick={() => setThemeAvatarStyle('circle')}
              className={cardClass(themeAvatarStyle === 'circle')}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-full bg-fw-primary"
              />
              <span className="text-xs font-semibold">Circle</span>
            </button>
            <button
              type="button"
              aria-pressed={themeAvatarStyle === 'square'}
              onClick={() => setThemeAvatarStyle('square')}
              className={cardClass(themeAvatarStyle === 'square')}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded bg-fw-primary"
              />
              <span className="text-xs font-semibold">Square</span>
            </button>
          </div>
        </div>

        {/* Theme palette selector (5 themes) */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">{t('settings.theme_palette')}</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {THEME_DEFINITIONS.map((themeDef) => {
              const selected = themeId === themeDef.id
              const previewSwatches =
                themeDef.id === 'ember'
                  ? effectiveMode === 'light'
                    ? themeDef.swatches.light!
                    : themeDef.swatches.dark!
                  : themeDef.swatches[themeDef.defaultMode === 'light' ? 'light' : 'dark']!
              const modeTag =
                themeDef.modes.length > 1
                  ? t('settings.mode_auto_tag')
                  : themeDef.defaultMode === 'light'
                    ? t('settings.mode_light')
                    : t('settings.mode_dark')

              return (
                <button
                  key={themeDef.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setThemeId(themeDef.id)}
                  className={`p-3 border text-left transition cursor-pointer flex flex-col gap-2 ${
                    selected
                      ? 'border-fw-primary bg-fw-primary-container'
                      : 'border-fw-outline-variant bg-fw-surface-1 hover:bg-fw-surface-2'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-fw-text flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{themeDef.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 bg-fw-surface-3 text-fw-muted shrink-0">
                      {modeTag}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {previewSwatches.map((hex, i) => (
                      <span
                        key={`${themeDef.id}-swatch-${i}`}
                        className="w-3.5 h-3.5"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>

                  <p className="text-[11px] text-fw-muted leading-snug">{themeDef.description}</p>
                </button>
              )
            })}
          </div>
        </div>

        {/* True OLED Pitch-Black */}
        <div className="p-3 border border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-fw-text">{t('settings.oled_black')}</div>
            <div className="text-[11px] text-fw-muted">
              {supportsOled
                ? t('settings.oled_black_desc')
                : t('settings.oled_black_dark_only')}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={supportsOled && themeOledBlack}
            disabled={!supportsOled}
            onClick={() => setThemeOledBlack(!themeOledBlack)}
            className={`px-3 py-1 text-xs font-bold shrink-0 transition ${
              !supportsOled
                ? 'bg-fw-surface-3 text-fw-muted opacity-50 cursor-not-allowed'
                : themeOledBlack
                  ? 'bg-fw-primary text-fw-on-primary cursor-pointer'
                  : 'bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text cursor-pointer'
            }`}
          >
            {supportsOled && themeOledBlack ? t('settings.on') : t('settings.off')}
          </button>
        </div>

        {/* Note & Article Text Size */}
        <div className="p-3 border border-fw-outline-variant bg-fw-surface-1 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-xs font-semibold text-fw-text">{t('settings.text_size')}</div>
              <div className="text-[11px] text-fw-muted leading-snug">
                Applies to notes and articles. Navigation and buttons stay the same size, so the layout does not shift around; use your browser zoom if you want everything larger.
              </div>
            </div>
            <div className="inline-flex border border-fw-outline-variant bg-fw-surface-0 shrink-0">
              {FONT_SCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={themeFontScale === opt.id}
                  onClick={() => setThemeFontScale(opt.id)}
                  className={`px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    themeFontScale === opt.id
                      ? 'bg-fw-primary text-fw-on-primary'
                      : 'text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="border border-fw-outline-variant/60 bg-fw-surface-0 px-3.5 py-2.5">
            <p className="fw-note-body text-fw-text">
              The quick brown fox jumps over the lazy dog. This is how a note will look at the size you picked.
            </p>
          </div>
        </div>

        {/* Live token preview strip */}
        <div className="p-3 border border-fw-outline-variant bg-fw-surface flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-fw-text">{t('settings.preview_surface')}</div>
            <div className="text-[11px] text-fw-muted">
              {t('settings.preview_contrast')} ·{' '}
              <span className="text-fw-accent-text underline">{t('settings.preview_link')}</span>
            </div>
          </div>
          <span
            data-fw-primary-preview=""
            className="px-3 py-1 bg-fw-primary text-fw-on-primary text-xs font-bold shrink-0"
          >
            {t('settings.preview_primary_action')}
          </span>
        </div>

        <p className="text-[11px] text-fw-muted leading-relaxed">
          {t('settings.appearance_local_note')}
        </p>
      </div>
    </SettingsSection>
  )
}
