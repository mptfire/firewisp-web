import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  displayLanguageName,
  translatableSourceLanguages,
} from '../../lib/translate/manifest';
import { useTranslationStore } from '../../lib/store/useTranslationStore';
import { useT } from '../../lib/i18n';

interface SourceLanguagePickerProps {
  open: boolean;
  targetCode: string;
  onSelect: (sourceCode: string) => void;
  onCancel: () => void;
}

export const SourceLanguagePicker: React.FC<SourceLanguagePickerProps> = ({
  open,
  targetCode,
  onSelect,
  onCancel,
}) => {
  const t = useT();
  const manifest = useTranslationStore((s) => s.manifest);
  const ensureManifest = useTranslationStore((s) => s.ensureManifest);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  // Load the catalog so target-only languages (az/bs/sr) can be filtered out.
  // Failure is non-fatal: we fall back to the static list minus the target.
  useEffect(() => {
    if (!open || manifest) return;
    void ensureManifest().catch(() => {});
  }, [open, manifest, ensureManifest]);

  if (!open) return null;

  const options = translatableSourceLanguages(manifest, targetCode);

  const modal = (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fw-translate-src-title"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-sm rounded-xl border border-fw-outline-variant bg-fw-surface-1 p-5 text-fw-text shadow-2xl">
        <h3 id="fw-translate-src-title" className="text-base font-semibold">
          {t('translate.picker_title')}
        </h3>
        <p className="mt-1 text-xs text-fw-muted">
          {t('translate.picker_subtitle', [displayLanguageName(targetCode)])}
        </p>

        <div className="mt-3 grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto pr-1">
          {options.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => onSelect(code)}
              className="rounded-lg border border-fw-outline-variant bg-fw-surface-0 px-2.5 py-1.5 text-left text-xs text-fw-text hover:border-fw-primary hover:bg-fw-surface-2 cursor-pointer"
            >
              <span>{displayLanguageName(code)}</span>
              <span className="ml-1 font-mono text-[10px] text-fw-muted">{code}</span>
            </button>
          ))}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-fw-outline-variant bg-fw-surface-2 px-3 py-1.5 text-xs text-fw-text-secondary hover:bg-fw-surface-3 hover:text-fw-text cursor-pointer"
          >
            {t('btn.cancel')}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null;
};
