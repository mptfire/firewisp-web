import React, { useEffect, useState } from 'react';
import { useTranslationSettingsStore } from '../../lib/store/useTranslationSettingsStore';
import { useTranslationStore } from '../../lib/store/useTranslationStore';
import {
  SUPPORTED_TRANSLATION_LANGS,
  displayLanguageName,
  formatBytes,
} from '../../lib/translate/manifest';
import { useT } from '../../lib/i18n';

function formatPairLabel(pairId: string): string {
  if (pairId.length === 4) {
    return `${displayLanguageName(pairId.slice(0, 2))} → ${displayLanguageName(pairId.slice(2, 4))}`;
  }
  return pairId;
}

export const TranslationSection: React.FC = () => {
  const t = useT();
  const enabled = useTranslationSettingsStore((s) => s.enabled);
  const autoTranslate = useTranslationSettingsStore((s) => s.autoTranslate);
  const targetLanguage = useTranslationSettingsStore((s) => s.targetLanguage);
  const setEnabled = useTranslationSettingsStore((s) => s.setEnabled);
  const setAutoTranslate = useTranslationSettingsStore((s) => s.setAutoTranslate);
  const setTargetLanguage = useTranslationSettingsStore((s) => s.setTargetLanguage);

  const installedModels = useTranslationStore((s) => s.installedModels);
  const activeDownloads = useTranslationStore((s) => s.activeDownloads);
  const storageSummary = useTranslationStore((s) => s.storageSummary);
  const browserSupport = useTranslationStore((s) => s.browserSupport);
  const refreshInstalledModels = useTranslationStore((s) => s.refreshInstalledModels);
  const cancelModelDownload = useTranslationStore((s) => s.cancelModelDownload);
  const deleteModel = useTranslationStore((s) => s.deleteModel);
  const clearAllEventStates = useTranslationStore((s) => s.clearAllEventStates);

  const [deletingPair, setDeletingPair] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void refreshInstalledModels().catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to load installed models');
    });
  }, [refreshInstalledModels]);

  const handleTargetChange = (code: string) => {
    setTargetLanguage(code);
    clearAllEventStates();
  };

  const handleDelete = async (pairId: string) => {
    setDeletingPair(pairId);
    setError(null);
    try {
      await deleteModel(pairId);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to delete ${pairId}`);
    } finally {
      setDeletingPair(null);
    }
  };

  const activeDownloadEntries = Object.entries(activeDownloads);

  return (
    <section
      className="space-y-4 rounded-xl border border-neutral-800 bg-neutral-900/60 p-4"
      aria-labelledby="settings-translation-heading"
    >
      <div>
        <h2 id="settings-translation-heading" className="text-base font-semibold text-neutral-100">
          {t('settings.translation')}
        </h2>
        <p className="mt-0.5 text-xs text-neutral-400">
          {t('settings.translation_subtitle')}
        </p>
      </div>

      {!browserSupport.supported && (
        <div
          role="alert"
          className="rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-xs text-amber-200"
        >
          {t('settings.translation_unavailable', [browserSupport.reason ?? ''])}
        </div>
      )}

      {/* Mode: Offline / Disabled */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium text-neutral-100">{t('settings.translation_note_label')}</div>
          <div className="text-xs text-neutral-400">
            {enabled ? t('settings.translation_offline_wasm') : t('settings.translation_disabled')}
          </div>
        </div>
        <div className="inline-flex rounded-lg border border-neutral-700 bg-neutral-950 p-0.5 text-xs">
          <button
            type="button"
            onClick={() => setEnabled(true)}
            aria-pressed={enabled}
            className={`rounded-md px-3 py-1 font-medium transition ${
              enabled ? 'bg-orange-600 text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Offline
          </button>
          <button
            type="button"
            onClick={() => setEnabled(false)}
            aria-pressed={!enabled}
            className={`rounded-md px-3 py-1 font-medium transition ${
              !enabled ? 'bg-neutral-700 text-white' : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            Disabled
          </button>
        </div>
      </div>

      {/* Target language */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <label
            htmlFor="fw-translation-target-lang"
            className="block text-sm font-medium text-neutral-100"
          >
            Target language
          </label>
          <div className="text-xs text-neutral-400">
            Language to translate foreign-language notes into.
          </div>
        </div>
        <select
          id="fw-translation-target-lang"
          disabled={!enabled}
          value={targetLanguage}
          onChange={(e) => handleTargetChange(e.target.value)}
          className="rounded-lg border border-neutral-700 bg-neutral-950 px-3 py-1.5 text-sm text-neutral-100 disabled:opacity-50"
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
            className="block text-sm font-medium text-neutral-100"
          >
            {t('settings.auto_translate')}
          </label>
          <div className="text-xs text-neutral-400">
            {t('settings.translation_auto_desc')}
          </div>
        </div>
        <input
          id="fw-translation-auto-toggle"
          type="checkbox"
          disabled={!enabled || !browserSupport.supported}
          checked={enabled && autoTranslate}
          onChange={(e) => setAutoTranslate(e.target.checked)}
          className="h-4 w-4 accent-orange-600 disabled:opacity-50"
        />
      </div>

      {/* Active downloads */}
      {activeDownloadEntries.length > 0 && (
        <div className="border-t border-neutral-800 pt-3">
          <h3 className="text-sm font-medium text-neutral-200">{t('settings.translation_active_downloads')}</h3>
          <ul className="mt-2 space-y-2">
            {activeDownloadEntries.map(([pairId, progress]) => {
              const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100);
              return (
                <li
                  key={pairId}
                  className="rounded-lg border border-neutral-800 bg-neutral-950/60 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-neutral-100">
                      {formatPairLabel(pairId)} ({pct}%)
                    </span>
                    <button
                      type="button"
                      onClick={() => cancelModelDownload(pairId)}
                      className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300 hover:bg-neutral-800"
                    >
                      {t('btn.cancel')}
                    </button>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-neutral-800">
                    <div
                      className="h-full bg-orange-500 transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Installed models & storage accounting */}
      <div className="border-t border-neutral-800 pt-3">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-medium text-neutral-200">
            {t('settings.translation_installed_models', [installedModels.length])}
          </h3>
          <span className="font-mono text-xs text-neutral-400">
            {storageSummary.quotaBytes
              ? t('settings.translation_storage_quota', [
                  formatBytes(storageSummary.installedBytes),
                  formatBytes(storageSummary.quotaBytes),
                ])
              : t('settings.translation_storage_used', [formatBytes(storageSummary.installedBytes)])}
          </span>
        </div>

        {error && <p className="mt-2 text-xs text-red-400">{error}</p>}

        {installedModels.length === 0 ? (
          <p className="mt-2 text-xs text-neutral-500">{t('settings.translation_no_models')}</p>
        ) : (
          <ul className="mt-2 divide-y divide-neutral-800 rounded-lg border border-neutral-800 bg-neutral-950/40">
            {installedModels.map((model) => (
              <li
                key={model.pair}
                className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-medium text-neutral-100">
                    {displayLanguageName(model.source)} → {displayLanguageName(model.target)}
                  </span>
                  <span className="ml-2 font-mono text-[11px] text-neutral-500">
                    {model.pair} · {model.tier} · {formatBytes(model.totalCompressedBytes)}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={deletingPair === model.pair}
                  onClick={() => void handleDelete(model.pair)}
                  className="rounded border border-red-900/60 px-2 py-1 text-red-400 hover:bg-red-950/50 disabled:opacity-50"
                >
                  {deletingPair === model.pair ? t('settings.translation_deleting') : t('btn.delete')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
};
