import React, { useEffect } from 'react';
import { useTranslationSettingsStore } from '../../lib/store/useTranslationSettingsStore';
import { useTranslationStore } from '../../lib/store/useTranslationStore';
import { formatBytes } from '../../lib/translate/manifest';
import { INITIAL_TRANSLATION_STATE } from '../../lib/translate/types';
import { useT } from '../../lib/i18n';
import { ModelDownloadModal } from './ModelDownloadModal';
import { SourceLanguagePicker } from './SourceLanguagePicker';

export interface NoteTranslationRowProps {
  eventId: string;
  content: string;
}

/**
 * Returns translated text when DONE and not toggled back to original.
 * Preserves all :fw_*: and NIP-30 tokens for NoteCard's existing body renderer.
 */
export function useDisplayedNoteContent(eventId: string, originalContent: string): string {
  const state = useTranslationStore((s) => s.states[eventId]);
  if (state?.status === 'DONE' && !state.showingOriginal && state.translatedText) {
    return state.translatedText;
  }
  return originalContent;
}

export const NoteTranslationRow: React.FC<NoteTranslationRowProps> = ({ eventId, content }) => {
  const t = useT();
  const enabled = useTranslationSettingsStore((s) => s.enabled);
  const autoTranslate = useTranslationSettingsStore((s) => s.autoTranslate);

  const state = useTranslationStore((s) => s.states[eventId] ?? INITIAL_TRANSLATION_STATE);
  const translate = useTranslationStore((s) => s.translate);
  const translateWithSource = useTranslationStore((s) => s.translateWithSource);
  const requestSourceLanguageSelection = useTranslationStore(
    (s) => s.requestSourceLanguageSelection
  );
  const confirmDownloadAndTranslate = useTranslationStore((s) => s.confirmDownloadAndTranslate);
  const cancelDownloadPrompt = useTranslationStore((s) => s.cancelDownloadPrompt);
  const cancelTranslation = useTranslationStore((s) => s.cancelTranslation);
  const toggleShowOriginal = useTranslationStore((s) => s.toggleShowOriginal);

  // Opt-in auto-translate: strictly allowDownloadPrompt = false (installed models only)
  useEffect(() => {
    if (!enabled || !autoTranslate) return;
    if (!content.trim()) return;
    if (state.status !== 'IDLE') return;
    void translate(eventId, content, false);
  }, [enabled, autoTranslate, eventId, content, state.status, translate]);

  if (!enabled || !content.trim()) return null;

  return (
    <div
      className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fw-muted"
      data-testid={`note-translation-row-${eventId}`}
    >
      {state.status === 'IDLE' && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void translate(eventId, content, true);
          }}
          className="text-fw-muted underline-offset-2 hover:text-fw-accent-text hover:underline cursor-pointer"
        >
          {t('translate.translate')}
        </button>
      )}

      {state.status === 'IDENTIFYING_LANGUAGE' && <span>{t('translate.detecting_language')}</span>}

      {state.status === 'DOWNLOADING_MODEL' && (
        <span className="flex items-center gap-2">
          <span>
            {t('translate.downloading_with_size', [
              formatBytes(state.downloadSizeBytes),
              Math.round(state.downloadProgress * 100),
            ])}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              cancelDownloadPrompt(eventId);
            }}
            className="text-fw-text-secondary underline hover:text-fw-text cursor-pointer"
          >
            {t('btn.cancel')}
          </button>
        </span>
      )}

      {state.status === 'TRANSLATING' && (
        <span className="flex items-center gap-2">
          <span>{t('translate.translating')}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              cancelTranslation(eventId);
            }}
            className="text-fw-text-secondary underline hover:text-fw-text cursor-pointer"
          >
            {t('btn.cancel')}
          </button>
        </span>
      )}

      {state.status === 'DONE' && (
        <>
          <span>
            {state.showingOriginal
              ? t('translate.showing_original')
              : t('translate.translated_from', [state.sourceLanguage])}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleShowOriginal(eventId);
            }}
            className="text-fw-accent-text underline-offset-2 hover:underline cursor-pointer"
          >
            {state.showingOriginal ? t('translate.show_translation') : t('translate.show_original')}
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              requestSourceLanguageSelection(eventId);
            }}
            className="text-fw-muted hover:text-fw-text cursor-pointer"
          >
            {t('translate.wrong_language_short')}
          </button>
        </>
      )}

      {state.status === 'SAME_LANGUAGE' && (
        <>
          <span>{t('translate.same_language_with_name', [state.sourceLanguage])}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              requestSourceLanguageSelection(eventId);
            }}
            className="text-fw-muted hover:text-fw-text cursor-pointer"
          >
            {t('translate.choose_language')}
          </button>
        </>
      )}

      {state.status === 'ERROR' && (
        <>
          <span className="text-fw-error-text">{state.errorMessage || t('translate.failed')}</span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              cancelDownloadPrompt(eventId);
              void translate(eventId, content, true);
            }}
            className="text-fw-accent-text hover:underline cursor-pointer"
          >
            {t('btn.retry')}
          </button>
        </>
      )}

      <SourceLanguagePicker
        open={state.status === 'NEEDS_SOURCE_LANGUAGE'}
        targetCode={state.targetCode}
        onSelect={(srcCode) => void translateWithSource(eventId, content, srcCode, true)}
        onCancel={() => cancelDownloadPrompt(eventId)}
      />

      <ModelDownloadModal
        open={state.status === 'NEEDS_MODEL_DOWNLOAD'}
        sourceLanguage={state.sourceLanguage}
        targetLanguage={state.targetLanguage}
        requiredPairs={state.requiredPairs}
        downloadSizeBytes={state.downloadSizeBytes}
        onConfirm={() => void confirmDownloadAndTranslate(eventId, content)}
        onCancel={() => cancelDownloadPrompt(eventId)}
      />
    </div>
  );
};
