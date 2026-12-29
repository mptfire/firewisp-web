import {
  AlignJustify,
  Columns2,
  Columns3,
  LayoutList,
  Monitor,
  Moon,
  Palette,
  RotateCcw,
  Rows3,
  Sun,
} from 'lucide-react'
import { useT } from '../../lib/i18n'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import {
  ACCENT_DEFINITIONS,
  DEFAULT_THEME_PREF,
  resolveEffectiveMode,
  type FeedDensity,
  type FontScale,
} from '../../lib/theme'
import { SettingsSection } from './SettingsSection'

interface AppearanceSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
  embedded?: boolean
}

const FONT_SCALE_OPTIONS: ReadonlyArray<{ id: FontScale; label: string }> = [
  { id: 'compact', label: 'Small' },
  { id: 'default', label: 'Default' },
  { id: 'large', label: 'Large' },
  { id: 'largest', label: 'Largest' },
]

const FEED_DENSITY_OPTIONS: ReadonlyArray<{ id: FeedDensity; label: string }> = [
  { id: 'full', label: 'Full' },
  { id: 'detailed', label: 'Detailed' },
  { id: 'compact', label: 'Compact' },
]

/** Local-only Appearance & Surface customizer in Settings -> Appearance. */
export function AppearanceSection({ isOpen, onToggle, embedded = false }: AppearanceSectionProps) {
  const t = useT()
  const themeId = useSettingsStore((s) => s.themeId)
  const themeMode = useSettingsStore((s) => s.themeMode)
  const themeAccent = useSettingsStore((s) => s.themeAccent)
  const themeOledBlack = useSettingsStore((s) => s.themeOledBlack)
  const themeLightSurface = useSettingsStore((s) => s.themeLightSurface)
  const themeFontScale = useSettingsStore((s) => s.themeFontScale)
  const themeAvatarStyle = useSettingsStore((s) => s.themeAvatarStyle)
  const themeLayoutMode = useSettingsStore((s) => s.themeLayoutMode)
  const themeFeedDensity = useSettingsStore((s) => s.themeFeedDensity)
  const notificationsExpanded = useSettingsStore((s) => s.notificationsExpanded)

  const setThemeId = useSettingsStore((s) => s.setThemeId)
  const setThemeMode = useSettingsStore((s) => s.setThemeMode)
  const setThemeAccent = useSettingsStore((s) => s.setThemeAccent)
  const setThemeOledBlack = useSettingsStore((s) => s.setThemeOledBlack)
  const setThemeLightSurface = useSettingsStore((s) => s.setThemeLightSurface)
  const setThemeFontScale = useSettingsStore((s) => s.setThemeFontScale)
  const setThemeAvatarStyle = useSettingsStore((s) => s.setThemeAvatarStyle)
  const setThemeLayoutMode = useSettingsStore((s) => s.setThemeLayoutMode)
  const setThemeFeedDensity = useSettingsStore((s) => s.setThemeFeedDensity)
  const setNotificationsExpanded = useSettingsStore((s) => s.setNotificationsExpanded)
  const resetAppearance = useSettingsStore((s) => s.resetAppearance)

  const effectiveMode = resolveEffectiveMode({ theme: themeId, mode: themeMode })
  const isDefault =
    themeId === DEFAULT_THEME_PREF.theme &&
    themeMode === DEFAULT_THEME_PREF.mode &&
    themeAccent === DEFAULT_THEME_PREF.accent &&
    !themeOledBlack &&
    themeLightSurface === 'white' &&
    themeFontScale === 'default' &&
    themeAvatarStyle === 'circle' &&
    themeLayoutMode === 'two-column' &&
    themeFeedDensity === 'full'

  const surfaceBadge =
    effectiveMode === 'dark'
      ? themeOledBlack
        ? 'OLED Black'
        : 'Deep Obsidian'
      : themeLightSurface === 'warm'
        ? 'Reading Paper'
        : themeLightSurface === 'crisp'
          ? 'Crisp White'
          : 'Warm Stone'
  const accentLabel = ACCENT_DEFINITIONS.find((a) => a.id === themeAccent)?.label ?? 'Ember'
  const badgeText = `${surfaceBadge} · ${accentLabel}`

  // Crisp pure surface + sharp 2px accent border on selected cards (zero muddy tinted fills)
  const cardClass = (selected: boolean) =>
    `rounded-[10px] p-3 text-center transition cursor-pointer flex flex-col items-center justify-center gap-1.5 ${
      selected
        ? 'border-2 border-fw-primary bg-fw-surface-1 text-fw-text shadow-xs'
        : 'border border-fw-outline-variant bg-fw-surface-1/70 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
    }`

  const handleModeSelect = (nextMode: 'system' | 'light' | 'dark') => {
    if (themeId !== 'ember') setThemeId('ember')
    setThemeMode(nextMode)
  }

  const body = (
    <div className="space-y-5">
      {/* Theme Mode (System | Light | Dark) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-fw-text">{t('settings.color_mode')}</span>
          {!isDefault && (
            <button
              type="button"
              onClick={resetAppearance}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary hover:text-fw-text cursor-pointer transition"
            >
              <RotateCcw className="w-3 h-3" />
              {t('settings.reset_appearance')}
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            aria-pressed={themeMode === 'system'}
            onClick={() => handleModeSelect('system')}
            className={cardClass(themeMode === 'system')}
          >
            <Monitor className="w-4 h-4 text-fw-accent-text" />
            <span className="text-xs font-semibold">{t('settings.mode_system')}</span>
          </button>
          <button
            type="button"
            aria-pressed={themeMode === 'light'}
            onClick={() => handleModeSelect('light')}
            className={cardClass(themeMode === 'light')}
          >
            <Sun className="w-4 h-4 text-fw-accent-text" />
            <span className="text-xs font-semibold">{t('settings.mode_light')}</span>
          </button>
          <button
            type="button"
            aria-pressed={themeMode === 'dark'}
            onClick={() => handleModeSelect('dark')}
            className={cardClass(themeMode === 'dark')}
          >
            <Moon className="w-4 h-4 text-fw-accent-text" />
            <span className="text-xs font-semibold">{t('settings.mode_dark')}</span>
          </button>
        </div>
      </div>

      {/* Surface Variant (Dark: Deep Obsidian vs OLED Black · Light: Crisp White vs Warm Paper) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-fw-text">
            {effectiveMode === 'dark' ? 'Dark surface' : 'Light surface'}
          </span>
          <span className="text-[11px] text-fw-muted">
            {effectiveMode === 'dark'
              ? 'Deep Obsidian or true pitch-black OLED'
              : 'Warm Stone, Reading Paper, or Crisp White'}
          </span>
        </div>

        {effectiveMode === 'dark' ? (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              aria-pressed={!themeOledBlack}
              onClick={() => setThemeOledBlack(false)}
              className={cardClass(!themeOledBlack)}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-md bg-[#0d0e12] border border-[#2d303d]"
              />
              <span className="text-xs font-semibold">Deep Obsidian</span>
              <span className="text-[10px] text-fw-muted">Balanced near-black · #0D0E12</span>
            </button>
            <button
              type="button"
              aria-pressed={themeOledBlack}
              onClick={() => setThemeOledBlack(true)}
              className={cardClass(themeOledBlack)}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-md bg-[#000000] border border-[#3f3f4a]"
              />
              <span className="text-xs font-semibold">{t('settings.oled_black')}</span>
              <span className="text-[10px] text-fw-muted">True pitch black · #000000</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            <button
              type="button"
              aria-pressed={themeLightSurface === 'white'}
              onClick={() => setThemeLightSurface('white')}
              className={cardClass(themeLightSurface === 'white')}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-md bg-[#edebe6] border border-[#d4cfc4]"
              />
              <span className="text-xs font-semibold">Warm Stone</span>
              <span className="text-[10px] text-fw-muted">Calm daylight · #EDEBE6</span>
            </button>
            <button
              type="button"
              aria-pressed={themeLightSurface === 'warm'}
              onClick={() => setThemeLightSurface('warm')}
              className={cardClass(themeLightSurface === 'warm')}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-md bg-[#e5dfd2] border border-[#c7bfb0]"
              />
              <span className="text-xs font-semibold">Reading Paper</span>
              <span className="text-[10px] text-fw-muted">Low-glare paper · #E5DFD2</span>
            </button>
            <button
              type="button"
              aria-pressed={themeLightSurface === 'crisp'}
              onClick={() => setThemeLightSurface('crisp')}
              className={cardClass(themeLightSurface === 'crisp')}
            >
              <span
                aria-hidden="true"
                className="w-5 h-5 rounded-md bg-[#ffffff] border border-[#d4d4d8]"
              />
              <span className="text-xs font-semibold">Crisp White</span>
              <span className="text-[10px] text-fw-muted">Clean white cards · #FFFFFF</span>
            </button>
          </div>
        )}
      </div>

      {/* App Columns (honest 3-Column vs 2-Column) + Avatar Style */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">App columns</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={themeLayoutMode === 'two-column'}
              onClick={() => setThemeLayoutMode('two-column')}
              className={cardClass(themeLayoutMode === 'two-column')}
            >
              <Columns3 className="w-4 h-4 text-fw-accent-text" />
              <span className="text-xs font-semibold">3-Column</span>
              <span className="text-[10px] text-fw-muted">With right panel</span>
            </button>
            <button
              type="button"
              aria-pressed={themeLayoutMode === 'single-column'}
              onClick={() => setThemeLayoutMode('single-column')}
              className={cardClass(themeLayoutMode === 'single-column')}
            >
              <Columns2 className="w-4 h-4 text-fw-accent-text" />
              <span className="text-xs font-semibold">2-Column</span>
              <span className="text-[10px] text-fw-muted">Focused wide</span>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Avatar style</span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={themeAvatarStyle === 'circle'}
              onClick={() => setThemeAvatarStyle('circle')}
              className={cardClass(themeAvatarStyle === 'circle')}
            >
              <span aria-hidden="true" className="w-5 h-5 rounded-full bg-fw-primary" />
              <span className="text-xs font-semibold">Circle</span>
            </button>
            <button
              type="button"
              aria-pressed={themeAvatarStyle === 'square'}
              onClick={() => setThemeAvatarStyle('square')}
              className={cardClass(themeAvatarStyle === 'square')}
            >
              <span aria-hidden="true" className="w-5 h-5 rounded bg-fw-primary" />
              <span className="text-xs font-semibold">Square</span>
            </button>
          </div>
        </div>
      </div>

      {/* Notification List Style + Feed Density */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Notification list</span>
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

        <div className="space-y-2">
          <span className="text-xs font-bold text-fw-text block">Feed density</span>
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
      </div>

      {/* Primary Accent Color (18-color grid — Ember default + 17 hues, zero muddy fill) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-fw-text">{t('settings.accent_color')}</span>
          <span className="text-[11px] text-fw-muted">Ember default + 17 high-contrast accents</span>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
          {ACCENT_DEFINITIONS.map((acc) => {
            const selected = themeAccent === acc.id
            const dotHex = effectiveMode === 'light' ? acc.swatchLight : acc.swatchDark
            return (
              <button
                key={acc.id}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  if (themeId !== 'ember') setThemeId('ember')
                  setThemeAccent(acc.id)
                }}
                className={cardClass(selected)}
              >
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full shrink-0 ring-1 ring-black/15"
                  style={{ backgroundColor: dotHex }}
                />
                <span className="text-[11px] font-semibold truncate max-w-full">{acc.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Note & Article Text Size */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-bold text-fw-text">{t('settings.text_size')}</span>
          <span className="text-[11px] text-fw-muted">Notes &amp; articles only</span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {FONT_SCALE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={themeFontScale === opt.id}
              onClick={() => setThemeFontScale(opt.id)}
              className={cardClass(themeFontScale === opt.id)}
            >
              <span className="text-xs font-semibold">{opt.label}</span>
            </button>
          ))}
        </div>
      </div>

      <p className="text-[11px] text-fw-muted leading-relaxed">
        {t('settings.appearance_local_note')}
      </p>
    </div>
  )

  if (embedded) {
    return <div className="p-6 max-w-4xl">{body}</div>
  }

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
      {body}
    </SettingsSection>
  )
}
