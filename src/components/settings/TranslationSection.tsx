import React, { useEffect, useMemo, useState } from 'react'
import { Globe } from 'lucide-react'
import {
  SUPPORTED_UI_LANGUAGES,
  useLocaleStore,
  useT,
  type LanguagePreference,
} from '../../lib/i18n'
import { useTranslationSettingsStore } from '../../lib/store/useTranslationSettingsStore'
import { useTranslationStore } from '../../lib/store/useTranslationStore'
import {
  SUPPORTED_TRANSLATION_LANGS,
  displayLanguageName,
  formatBytes,
} from '../../lib/translate/manifest'
import { SettingsSection } from './SettingsSection'

function formatPairLabel(pairId: string): string {
  if (pairId.length === 4) {
    return `${displayLanguageName(pairId.slice(0, 2))} → ${displayLanguageName(pairId.slice(2, 4))}`
  }
  return pairId
}

export interface TranslationSectionProps {
  isOpen?: boolean
  onToggle?: (id: string) => void
}

export const TranslationSection: React.FC<TranslationSectionProps> = ({
  isOpen = true,
  onToggle = () => {},
}) => {
  const t = useT()
  const language = useLocaleStore((s) => s.language)
  const setLanguage = useLocaleStore((s) => s.setLanguage)

  const enabled = useTranslationSettingsStore((s) => s.enabled)
  const autoTranslate = useTranslationSettingsStore((s) => s.autoTranslate)
  const targetLanguage = useTranslationSettingsStore((s) => s.targetLanguage)
  const setEnabled = useTranslationSettingsStore((s) => s.setEnabled)
  const setAutoTranslate = useTranslationSettingsStore((s) => s.setAutoTranslate)
  const setTargetLanguage = useTranslationSettingsStore((s) => s.setTargetLanguage)

  const installedModels = useTranslationStore((s) => s.installedModels)
  const activeDownloads = useTranslationStore((s) => s.activeDownloads)
  const storageSummary = useTranslationStore((s) => s.storageSummary)
  const browserSupport = useTranslationStore((s) => s.browserSupport)
  const manifest = useTranslationStore((s) => s.manifest)
  const refreshInstalledModels = useTranslationStore((s) => s.refreshInstalledModels)
  const ensureManifest = useTranslationStore((s) => s.ensureManifest)
  const downloadModel = useTranslationStore((s) => s.downloadModel)
  const cancelModelDownload = useTranslationStore((s) => s.cancelModelDownload)
  const deleteModel = useTranslationStore((s) => s.deleteModel)
  const clearAllEventStates = useTranslationStore((s) => s.clearAllEventStates)

  const [deletingPair, setDeletingPair] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Model manager state
  const [showAvailable, setShowAvailable] = useState(false)
  const [filterLang, setFilterLang] = useState('all')
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [loadingManifest, setLoadingManifest] = useState(false)

  useEffect(() => {
    void refreshInstalledModels().catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to load installed models')
    })
  }, [refreshInstalledModels])

  const handleTargetChange = (code: string) => {
    setTargetLanguage(code)
    clearAllEventStates()
  }

  const handleDelete = async (pairId: string) => {
    setDeletingPair(pairId)
    setError(null)
    try {
      await deleteModel(pairId)
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to delete ${pairId}`)
    } finally {
      setDeletingPair(null)
    }
  }

  const loadManifest = async () => {
    setLoadingManifest(true)
    setManifestError(null)
    try {
      await ensureManifest()
    } catch {
      setManifestError(t('settings.translation_manifest_failed'))
    } finally {
      setLoadingManifest(false)
    }
  }

  const handleToggleAvailable = () => {
    if (showAvailable) {
      setShowAvailable(false)
      return
    }
    setShowAvailable(true)
    if (!manifest) void loadManifest()
  }

  const handleDownload = (pairId: string) => {
    setError(null)
    void downloadModel(pairId).catch((err) => {
      setError(err instanceof Error ? err.message : `Failed to download ${pairId}`)
    })
  }

  const installedPairs = useMemo(
    () => new Set(installedModels.map((m) => m.pair)),
    [installedModels],
  )

  const availablePairs = useMemo(() => {
    const pairs = manifest?.pairs ?? []
    const filtered =
      filterLang === 'all'
        ? pairs
        : pairs.filter((p) => p.source === filterLang || p.target === filterLang)
    return [...filtered].sort((a, b) => {
      // Installed first, then alphabetical by the human-readable pair label.
      const ai = installedPairs.has(a.pair) ? 0 : 1
      const bi = installedPairs.has(b.pair) ? 0 : 1
      if (ai !== bi) return ai - bi
      return formatPairLabel(a.pair).localeCompare(formatPairLabel(b.pair))
    })
  }, [manifest, filterLang, installedPairs])

  const activeDownloadEntries = Object.entries(activeDownloads)

  const currentLangOption = SUPPORTED_UI_LANGUAGES.find((opt) => opt.code === language)
  const langLabel =
    language === 'system' || !currentLangOption
      ? t('settings.mode_system')
      : currentLangOption.nativeName
  const summaryBadge = `${langLabel} · ${
    enabled ? t('settings.translation_on') : t('settings.translation_off')
  }${installedModels.length > 0 ? ` (${installedModels.length})` : ''}`

  return (
    <SettingsSection
      id="language-translation"
      title={t('settings.language_and_translation')}
      icon={Globe}
      accent="interface"
      badge={<span className="text-[11px] text-fw-accent-text font-medium">{summaryBadge}</span>}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="space-y-3">
        {/* Card 1: App Language */}
        <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <label
              htmlFor="fw-ui-language-select"
              className="text-xs font-semibold text-fw-text inline-flex items-center gap-1.5"
            >
              <Globe className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
              <span>{t('settings.language')}</span>
            </label>
            <div className="text-[11px] text-fw-muted">{t('settings.language_description')}</div>
          </div>
          <select
            id="fw-ui-language-select"
            value={language}
            onChange={(e) => void setLanguage(e.target.value as LanguagePreference)}
            className="min-w-[148px] px-2.5 py-1.5 rounded-lg bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-text cursor-pointer focus:outline-none focus:ring-1 focus:ring-fw-primary"
          >
            {SUPPORTED_UI_LANGUAGES.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.code === 'system' ? t('settings.language_system') : opt.nativeName}
              </option>
            ))}
          </select>
        </div>

        {/* Card 2: Note Translation (On-Device WASM) */}
        <div
          className="space-y-4 rounded-xl border border-fw-outline-variant bg-fw-surface-2 p-3.5"
          aria-labelledby="settings-translation-heading"
        >
          <div>
            <h3 id="settings-translation-heading" className="text-xs font-semibold text-fw-text">
              {t('settings.translation')}
            </h3>
            <p className="mt-0.5 text-[11px] text-fw-muted">
              {t('settings.translation_subtitle')}
            </p>
          </div>

          {!browserSupport.supported && (
            <div
              role="alert"
              className="rounded-lg border border-fw-warning-border bg-fw-warning-container p-3 text-xs text-fw-warning-text"
            >
              {t('settings.translation_unavailable', [browserSupport.reason ?? ''])}
            </div>
          )}

          {/* Mode: On / Off (on-device WASM when On) */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-medium text-fw-text">
                {t('settings.translation_note_label')}
              </div>
              <div className="text-[11px] text-fw-muted">
                {enabled ? t('settings.translation_offline_wasm') : t('settings.translation_disabled')}
              </div>
            </div>
            <div className="inline-flex rounded-lg border border-fw-outline-variant bg-fw-surface-3 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setEnabled(true)}
                aria-pressed={enabled}
                className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
                  enabled
                    ? 'bg-fw-primary text-fw-on-primary shadow-sm'
                    : 'text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                {t('settings.translation_on')}
              </button>
              <button
                type="button"
                onClick={() => setEnabled(false)}
                aria-pressed={!enabled}
                className={`rounded-md px-3 py-1 font-medium transition cursor-pointer ${
                  !enabled
                    ? 'bg-fw-surface-1 text-fw-text border border-fw-outline-variant'
                    : 'text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                {t('settings.translation_off')}
              </button>
            </div>
          </div>

          {/* Target language */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <label
                htmlFor="fw-translation-target-lang"
                className="block text-xs font-medium text-fw-text"
              >
                {t('settings.translation_target')}
              </label>
              <div className="text-[11px] text-fw-muted">
                {t('settings.translation_target_desc')}
              </div>
            </div>
            <select
              id="fw-translation-target-lang"
              disabled={!enabled}
              value={targetLanguage}
              onChange={(e) => handleTargetChange(e.target.value)}
              className="rounded-lg border border-fw-outline-variant bg-fw-surface-3 px-2.5 py-1.5 text-xs font-medium text-fw-text disabled:opacity-50 focus:outline-none focus:ring-1 focus:ring-fw-primary cursor-pointer"
            >
              <option value="system">{t('settings.language_system')}</option>
              {SUPPORTED_TRANSLATION_LANGS.map((code) => (
                <option key={code} value={code}>
                  {displayLanguageName(code)} ({code})
                </option>
              ))}
            </select>
          </div>

          {/* Auto-translate (installed models only) */}
          <div className="flex items-center justify-between gap-4">
            <div>
              <label
                htmlFor="fw-translation-auto-toggle"
                className="block text-xs font-medium text-fw-text"
              >
                {t('settings.auto_translate')}
              </label>
              <div className="text-[11px] text-fw-muted">
                {t('settings.translation_auto_desc')}
              </div>
            </div>
            <input
              id="fw-translation-auto-toggle"
              type="checkbox"
              disabled={!enabled || !browserSupport.supported}
              checked={enabled && autoTranslate}
              onChange={(e) => setAutoTranslate(e.target.checked)}
              className="h-4 w-4 accent-fw-primary disabled:opacity-50 cursor-pointer"
            />
          </div>

          {/* Active downloads */}
          {activeDownloadEntries.length > 0 && (
            <div className="border-t border-fw-outline-variant pt-3">
              <h4 className="text-xs font-medium text-fw-text">
                {t('settings.translation_active_downloads')}
              </h4>
              <ul className="mt-2 space-y-2">
                {activeDownloadEntries.map(([pairId, progress]) => {
                  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100)
                  return (
                    <li
                      key={pairId}
                      className="rounded-lg border border-fw-outline-variant bg-fw-surface-1 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-fw-text">
                          {formatPairLabel(pairId)} ({pct}%)
                        </span>
                        <button
                          type="button"
                          onClick={() => cancelModelDownload(pairId)}
                          className="rounded border border-fw-outline-variant bg-fw-surface-2 px-2 py-0.5 text-fw-text-secondary hover:bg-fw-surface-3 hover:text-fw-text cursor-pointer"
                        >
                          {t('btn.cancel')}
                        </button>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-fw-surface-3">
                        <div
                          className="h-full bg-fw-primary transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* Installed models & storage accounting */}
          <div className="border-t border-fw-outline-variant pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-xs font-medium text-fw-text">
                {t('settings.translation_installed_models', [installedModels.length])}
              </h4>
              <span className="font-mono text-[11px] text-fw-muted">
                {storageSummary.quotaBytes
                  ? t('settings.translation_storage_quota', [
                      formatBytes(storageSummary.installedBytes),
                      formatBytes(storageSummary.quotaBytes),
                    ])
                  : t('settings.translation_storage_used', [
                      formatBytes(storageSummary.installedBytes),
                    ])}
              </span>
            </div>

            {error && <p className="mt-2 text-xs text-fw-error-text">{error}</p>}

            {installedModels.length === 0 ? (
              <p className="mt-2 text-[11px] text-fw-muted">
                {t('settings.translation_no_models')}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-fw-outline-variant rounded-lg border border-fw-outline-variant bg-fw-surface-1">
                {installedModels.map((model) => (
                  <li
                    key={model.pair}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-medium text-fw-text">
                        {displayLanguageName(model.source)} → {displayLanguageName(model.target)}
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-fw-muted">
                        {model.pair} · {model.tier} · {formatBytes(model.totalCompressedBytes)}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={deletingPair === model.pair}
                      onClick={() => void handleDelete(model.pair)}
                      className="rounded border border-fw-error-border bg-fw-error-container/40 px-2 py-1 text-fw-error-text hover:bg-fw-error-container disabled:opacity-50 cursor-pointer"
                    >
                      {deletingPair === model.pair
                        ? t('settings.translation_deleting')
                        : t('btn.delete')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Model manager: proactively download any available pair */}
          <div className="border-t border-fw-outline-variant pt-3">
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-xs font-medium text-fw-text">
                {t('settings.offline_models')}
              </h4>
              <button
                type="button"
                onClick={handleToggleAvailable}
                aria-expanded={showAvailable}
                className="rounded border border-fw-outline-variant bg-fw-surface-3 px-2.5 py-1 text-xs text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-1 cursor-pointer"
              >
                {showAvailable
                  ? t('settings.translation_hide_available')
                  : t('settings.translation_show_available')}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-fw-muted">
              {t('settings.translation_available_desc')}
            </p>

            {showAvailable && (
              <div className="mt-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-fw-text-secondary">
                    {t('settings.translation_available_models', [availablePairs.length])}
                  </span>
                  <select
                    aria-label={t('settings.translation_target')}
                    value={filterLang}
                    onChange={(e) => setFilterLang(e.target.value)}
                    className="rounded-lg border border-fw-outline-variant bg-fw-surface-3 px-2 py-1 text-xs text-fw-text cursor-pointer"
                  >
                    <option value="all">{t('settings.translation_filter_all')}</option>
                    {SUPPORTED_TRANSLATION_LANGS.map((code) => (
                      <option key={code} value={code}>
                        {displayLanguageName(code)} ({code})
                      </option>
                    ))}
                  </select>
                </div>

                {loadingManifest && (
                  <p className="mt-2 text-xs text-fw-muted">
                    {t('settings.translation_loading_manifest')}
                  </p>
                )}

                {manifestError && (
                  <div className="mt-2 flex items-center justify-between gap-3 rounded-lg border border-fw-warning-border bg-fw-warning-container p-2 text-xs text-fw-warning-text">
                    <span>{manifestError}</span>
                    <button
                      type="button"
                      onClick={() => void loadManifest()}
                      className="rounded border border-fw-warning-border px-2 py-0.5 hover:opacity-80 cursor-pointer"
                    >
                      {t('btn.retry')}
                    </button>
                  </div>
                )}

                {!loadingManifest && !manifestError && availablePairs.length > 0 && (
                  <ul className="mt-2 max-h-80 divide-y divide-fw-outline-variant overflow-y-auto rounded-lg border border-fw-outline-variant bg-fw-surface-1">
                    {availablePairs.map((pair) => {
                      const installed = installedPairs.has(pair.pair)
                      const progress = activeDownloads[pair.pair]
                      const downloading = progress !== undefined
                      const pct = downloading
                        ? Math.round(Math.min(1, Math.max(0, progress)) * 100)
                        : 0
                      return (
                        <li
                          key={pair.pair}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-fw-text">
                              {formatPairLabel(pair.pair)}
                            </span>
                            <span className="ml-2 font-mono text-[11px] text-fw-muted">
                              {pair.pair} · {pair.tier} · {formatBytes(pair.totalCompressedBytes)}
                            </span>
                          </div>
                          {installed ? (
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] text-fw-success-text">
                                {t('settings.translation_installed_badge')}
                              </span>
                              <button
                                type="button"
                                disabled={deletingPair === pair.pair}
                                onClick={() => void handleDelete(pair.pair)}
                                className="rounded border border-fw-error-border bg-fw-error-container/40 px-2 py-1 text-fw-error-text hover:bg-fw-error-container disabled:opacity-50 cursor-pointer"
                              >
                                {deletingPair === pair.pair
                                  ? t('settings.translation_deleting')
                                  : t('btn.delete')}
                              </button>
                            </div>
                          ) : downloading ? (
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono text-[11px] text-fw-muted">{pct}%</span>
                              <button
                                type="button"
                                onClick={() => cancelModelDownload(pair.pair)}
                                className="rounded border border-fw-outline-variant bg-fw-surface-2 px-2 py-0.5 text-fw-text-secondary hover:bg-fw-surface-3 cursor-pointer"
                              >
                                {t('btn.cancel')}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleDownload(pair.pair)}
                              aria-label={t('settings.translation_download_model')}
                              className="shrink-0 rounded border border-fw-primary/50 bg-fw-primary-container px-2 py-1 text-fw-accent-text hover:bg-fw-primary hover:text-fw-on-primary transition cursor-pointer"
                            >
                              {t('btn.download')}
                            </button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </SettingsSection>
  )
}
