import { Check, Monitor, Moon, Palette, RotateCcw, Sun } from 'lucide-react'
import { useT } from '../../lib/i18n'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import {
  ACCENT_DEFINITIONS,
  DEFAULT_THEME_PREF,
  getThemeDefinition,
  resolveEffectiveMode,
  THEME_DEFINITIONS,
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

/** Local-only 5-theme + Ember Light/System + OLED Pitch Black + Font Scale selector in Settings -> Appearance. */
export function AppearanceSection({ isOpen, onToggle }: AppearanceSectionProps) {
  const t = useT()
  const themeId = useSettingsStore((s) => s.themeId)
  const themeMode = useSettingsStore((s) => s.themeMode)
  const themeAccent = useSettingsStore((s) => s.themeAccent)
  const themeOledBlack = useSettingsStore((s) => s.themeOledBlack)
  const themeFontScale = useSettingsStore((s) => s.themeFontScale)
  const setThemeId = useSettingsStore((s) => s.setThemeId)
  const setThemeMode = useSettingsStore((s) => s.setThemeMode)
  const setThemeAccent = useSettingsStore((s) => s.setThemeAccent)
  const setThemeOledBlack = useSettingsStore((s) => s.setThemeOledBlack)
  const setThemeFontScale = useSettingsStore((s) => s.setThemeFontScale)
  const resetAppearance = useSettingsStore((s) => s.resetAppearance)

  const activeTheme = getThemeDefinition(themeId)
  const effectiveMode = resolveEffectiveMode({ theme: themeId, mode: themeMode })
  const supportsOled = effectiveMode === 'dark'
  const isDefault =
    themeId === DEFAULT_THEME_PREF.theme &&
    themeMode === DEFAULT_THEME_PREF.mode &&
    themeAccent === DEFAULT_THEME_PREF.accent &&
    !themeOledBlack &&
    themeFontScale === 'default'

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
      <div className="space-y-4">
        {/* Theme palette selector (5 themes) */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fw-text">{t('settings.theme_palette')}</span>
            {!isDefault && (
              <button
                type="button"
                onClick={resetAppearance}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-[11px] text-fw-text-secondary cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
                {t('settings.reset_appearance')}
              </button>
            )}
          </div>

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
                  className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col gap-2 ${
                    selected
                      ? 'bg-fw-primary-container border-fw-primary ring-1 ring-fw-primary/50'
                      : 'bg-fw-surface-2 border-fw-outline-variant hover:bg-fw-surface-3'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-fw-text flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{themeDef.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-fw-surface-3 text-fw-muted shrink-0">
                      {modeTag}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {previewSwatches.map((hex, i) => (
                      <span
                        key={`${themeDef.id}-swatch-${i}`}
                        className="w-3.5 h-3.5 rounded-full border border-fw-outline-variant"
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

        {/* Ember Dark / Light / System mode toggle */}
        <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-fw-text">{t('settings.color_mode')}</div>
            <div className="text-[11px] text-fw-muted">
              {activeTheme.id === 'ember'
                ? t('settings.color_mode_ember_desc')
                : t('settings.color_mode_fixed_desc', [
                    activeTheme.label,
                    activeTheme.defaultMode === 'light'
                      ? t('settings.mode_light')
                      : t('settings.mode_dark'),
                  ])}
            </div>
          </div>

          {activeTheme.id === 'ember' ? (
            <div className="inline-flex rounded-lg bg-fw-surface-3 p-0.5 border border-fw-outline-variant">
              <button
                type="button"
                aria-pressed={themeMode === 'dark'}
                onClick={() => setThemeMode('dark')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                  themeMode === 'dark'
                    ? 'bg-fw-primary text-fw-on-primary shadow-sm'
                    : 'text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                <Moon className="w-3.5 h-3.5" />
                {t('settings.mode_dark')}
              </button>
              <button
                type="button"
                aria-pressed={themeMode === 'light'}
                onClick={() => setThemeMode('light')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                  themeMode === 'light'
                    ? 'bg-fw-primary text-fw-on-primary shadow-sm'
                    : 'text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                <Sun className="w-3.5 h-3.5" />
                {t('settings.mode_light')}
              </button>
              <button
                type="button"
                aria-pressed={themeMode === 'system'}
                onClick={() => setThemeMode('system')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                  themeMode === 'system'
                    ? 'bg-fw-primary text-fw-on-primary shadow-sm'
                    : 'text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                {t('settings.mode_system')}
              </button>
            </div>
          ) : (
            <span className="px-2.5 py-1 rounded-lg bg-fw-surface-3 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary inline-flex items-center gap-1.5">
              {activeTheme.defaultMode === 'light' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-fw-accent-text" />
                  {t('settings.mode_light')}
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-fw-accent-text" />
                  {t('settings.mode_dark')}
                </>
              )}
            </span>
          )}
        </div>

        {/* True OLED Pitch-Black */}
        <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant flex items-center justify-between gap-2">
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
            className={`px-2.5 py-1 rounded-lg border text-xs font-semibold shrink-0 transition ${
              !supportsOled
                ? 'bg-fw-surface-3 border-fw-outline-variant text-fw-muted opacity-50 cursor-not-allowed'
                : themeOledBlack
                  ? 'bg-fw-primary border-fw-primary text-fw-on-primary cursor-pointer'
                  : 'bg-fw-surface-3 border-fw-outline-variant text-fw-text-secondary hover:text-fw-text cursor-pointer'
            }`}
          >
            {supportsOled && themeOledBlack ? t('settings.on') : t('settings.off')}
          </button>
        </div>

        {/* Note & Article Text Size */}
        <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-xs font-semibold text-fw-text">{t('settings.text_size')}</div>
              <div className="text-[11px] text-fw-muted leading-snug">
                Applies to notes and articles. Navigation and buttons stay the same size, so the layout does not shift around; use your browser zoom if you want everything larger.
              </div>
            </div>
            <div className="inline-flex rounded-lg bg-fw-surface-3 p-0.5 border border-fw-outline-variant shrink-0">
              {FONT_SCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={themeFontScale === opt.id}
                  onClick={() => setThemeFontScale(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                    themeFontScale === opt.id
                      ? 'bg-fw-primary text-fw-on-primary shadow-sm'
                      : 'text-fw-text-secondary hover:text-fw-text'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="rounded-lg bg-fw-surface-1 border border-fw-outline-variant px-3.5 py-2.5">
            <p className="fw-note-body text-fw-text">
              The quick brown fox jumps over the lazy dog. This is how a note will look at the size you picked.
            </p>
          </div>
        </div>

        {/* Paired Accent selector (6 accents) */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-fw-text">{t('settings.accent_color')}</div>
          <div className="flex flex-wrap gap-1.5">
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
                  className={`px-2.5 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-2 transition cursor-pointer ${
                    selected
                      ? 'bg-fw-primary-container border-fw-primary text-fw-text'
                      : 'bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary hover:bg-fw-surface-3 hover:text-fw-text'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className="w-3 h-3 rounded-full border border-fw-outline-variant shrink-0"
                    style={{ backgroundColor: dotHex }}
                  />
                  <span>{acc.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Live token preview strip */}
        <div className="p-3 rounded-xl bg-fw-surface border border-fw-outline-variant flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="text-xs font-semibold text-fw-text">{t('settings.preview_surface')}</div>
            <div className="text-[11px] text-fw-muted">
              {t('settings.preview_contrast')} ·{' '}
              <span className="text-fw-accent-text underline">{t('settings.preview_link')}</span>
            </div>
          </div>
          <span
            data-fw-primary-preview=""
            className="px-3 py-1 rounded-lg bg-fw-primary text-fw-on-primary text-xs font-semibold shrink-0"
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
