import { Check, Monitor, Moon, Palette, RotateCcw, Sun } from 'lucide-react'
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
  { id: 'compact', label: 'Compact' },
  { id: 'default', label: 'Default' },
  { id: 'large', label: 'Large' },
]

/** Local-only 5-theme + Ember Light/System + OLED Pitch Black + Font Scale selector in Settings -> Appearance. */
export function AppearanceSection({ isOpen, onToggle }: AppearanceSectionProps) {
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
    themeMode === 'system' ? 'System' : themeMode === 'light' ? 'Light' : 'Dark'
  const badgeText =
    activeTheme.modes.length > 1
      ? `${activeTheme.label} · ${modeBadgeLabel}`
      : activeTheme.label

  return (
    <SettingsSection
      id="appearance"
      title="Appearance"
      icon={Palette}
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
            <span className="text-xs font-semibold text-fw-text">Theme Palette</span>
            {!isDefault && (
              <button
                type="button"
                onClick={resetAppearance}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-[11px] text-fw-text-secondary cursor-pointer transition"
              >
                <RotateCcw className="w-3 h-3" />
                Reset to Ember Dark
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {THEME_DEFINITIONS.map((t) => {
              const selected = themeId === t.id
              const previewSwatches =
                t.id === 'ember'
                  ? effectiveMode === 'light'
                    ? t.swatches.light!
                    : t.swatches.dark!
                  : t.swatches[t.defaultMode === 'light' ? 'light' : 'dark']!
              const modeTag =
                t.modes.length > 1
                  ? 'Dark / Light / Auto'
                  : t.defaultMode === 'light'
                    ? 'Light'
                    : 'Dark'

              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setThemeId(t.id)}
                  className={`p-3 rounded-xl border text-left transition cursor-pointer flex flex-col gap-2 ${
                    selected
                      ? 'bg-fw-primary-container border-fw-primary ring-1 ring-fw-primary/50'
                      : 'bg-fw-surface-2 border-fw-outline-variant hover:bg-fw-surface-3'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-fw-text flex items-center gap-1.5 min-w-0">
                      <span className="truncate">{t.label}</span>
                      {selected && <Check className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-fw-surface-3 text-fw-muted shrink-0">
                      {modeTag}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5" aria-hidden="true">
                    {previewSwatches.map((hex, i) => (
                      <span
                        key={`${t.id}-swatch-${i}`}
                        className="w-3.5 h-3.5 rounded-full border border-fw-outline-variant"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>

                  <p className="text-[11px] text-fw-muted leading-snug">{t.description}</p>
                </button>
              )
            })}
          </div>
        </div>

        {/* Ember Dark / Light / System mode toggle */}
        <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-fw-text">Color Mode</div>
            <div className="text-[11px] text-fw-muted">
              {activeTheme.id === 'ember'
                ? 'Choose Ember Dark, Ember Light, or follow your OS System polarity.'
                : `${activeTheme.label} uses a fixed ${
                    activeTheme.defaultMode === 'light' ? 'Light' : 'Dark'
                  } polarity.`}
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
                Dark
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
                Light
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
                System
              </button>
            </div>
          ) : (
            <span className="px-2.5 py-1 rounded-lg bg-fw-surface-3 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary inline-flex items-center gap-1.5">
              {activeTheme.defaultMode === 'light' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-fw-accent-text" />
                  Light
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-fw-accent-text" />
                  Dark
                </>
              )}
            </span>
          )}
        </div>

        {/* True OLED Pitch-Black & Reader Font Scale */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-fw-text">OLED Pitch Black</div>
              <div className="text-[11px] text-fw-muted">
                {supportsOled
                  ? 'True #000000 canvas for dark OLED screens.'
                  : 'Available in Dark modes only.'}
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
              {supportsOled && themeOledBlack ? 'On' : 'Off'}
            </button>
          </div>

          <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-fw-text">Text Size</div>
              <div className="text-[11px] text-fw-muted">Adjust reading density across feeds &amp; threads.</div>
            </div>
            <div className="inline-flex rounded-lg bg-fw-surface-3 p-0.5 border border-fw-outline-variant">
              {FONT_SCALE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={themeFontScale === opt.id}
                  onClick={() => setThemeFontScale(opt.id)}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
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
        </div>

        {/* Paired Accent selector (6 accents) */}
        <div className="space-y-2">
          <div className="text-xs font-semibold text-fw-text">Accent Color</div>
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
            <div className="text-xs font-semibold text-fw-text">Preview Surface</div>
            <div className="text-[11px] text-fw-muted">
              Secondary text contrast check ·{' '}
              <span className="text-fw-accent-text underline">Sample link</span>
            </div>
          </div>
          <span
            data-fw-primary-preview=""
            className="px-3 py-1 rounded-lg bg-fw-primary text-fw-on-primary text-xs font-semibold shrink-0"
          >
            Primary Action
          </span>
        </div>

        <p className="text-[11px] text-fw-muted leading-relaxed">
          Saved locally in this browser only — never published to relays. Switching preserves active
          streams, audio, drafts, and scroll position.
        </p>
      </div>
    </SettingsSection>
  )
}
