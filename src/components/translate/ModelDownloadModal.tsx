import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { formatBytes } from '../../lib/translate/manifest';
import { useT } from '../../lib/i18n';

interface ModelDownloadModalProps {
  open: boolean;
  sourceLanguage: string;
  targetLanguage: string;
  requiredPairs: string[];
  downloadSizeBytes: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ModelDownloadModal: React.FC<ModelDownloadModalProps> = ({
  open,
  sourceLanguage,
  targetLanguage,
  requiredPairs,
  downloadSizeBytes,
  onConfirm,
  onCancel,
}) => {
  const t = useT();
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const modal = (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fw-translate-dl-title"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-fw-outline-variant bg-fw-surface-1 p-5 text-fw-text shadow-2xl">
        <h3 id="fw-translate-dl-title" className="text-base font-semibold">
          {t('translate.modal_title')}
        </h3>
        <p className="mt-2 text-sm text-fw-text-secondary">
          {t('translate.modal_body', [sourceLanguage, targetLanguage])}
        </p>

        <div className="mt-3 rounded-lg border border-fw-outline-variant bg-fw-surface-0 p-3 text-xs text-fw-text-secondary">
          <div className="flex justify-between">
            <span>{t('translate.modal_download_size')}</span>
            <span className="font-mono font-semibold text-fw-text">
              {formatBytes(downloadSizeBytes)}
            </span>
          </div>
          <div className="mt-1 flex justify-between">
            <span>
              {requiredPairs.length > 1
                ? t('translate.modal_model_pivot')
                : t('translate.modal_model_single')}
            </span>
            <span className="font-mono text-fw-text">{requiredPairs.join(' + ')}</span>
          </div>
          <p className="mt-2 text-[11px] text-fw-muted">
            {t('translate.modal_privacy_note')}
          </p>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-fw-outline-variant bg-fw-surface-2 px-3 py-1.5 text-sm text-fw-text-secondary hover:bg-fw-surface-3 hover:text-fw-text cursor-pointer"
          >
            {t('btn.cancel')}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-fw-primary px-3 py-1.5 text-sm font-medium text-fw-on-primary hover:bg-fw-primary-hover cursor-pointer"
          >
            {t('translate.modal_confirm_size', [formatBytes(downloadSizeBytes)])}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null;
};
