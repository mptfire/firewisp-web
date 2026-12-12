import React, { useEffect } from 'react';
import { formatBytes } from '../../lib/translate/manifest';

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
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="fw-translate-dl-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-md rounded-xl border border-neutral-700 bg-neutral-900 p-5 text-neutral-100 shadow-2xl">
        <h3 id="fw-translate-dl-title" className="text-base font-semibold">
          Download offline translation model?
        </h3>
        <p className="mt-2 text-sm text-neutral-300">
          Translate from <span className="font-medium text-neutral-100">{sourceLanguage}</span> to{' '}
          <span className="font-medium text-neutral-100">{targetLanguage}</span> locally in your
          browser. No note text leaves your device.
        </p>

        <div className="mt-3 rounded-lg border border-neutral-800 bg-neutral-950/60 p-3 text-xs text-neutral-300">
          <div className="flex justify-between">
            <span>Download size</span>
            <span className="font-mono font-semibold text-neutral-100">
              {formatBytes(downloadSizeBytes)}
            </span>
          </div>
          <div className="mt-1 flex justify-between">
            <span>Model{requiredPairs.length > 1 ? 's (via English pivot)' : ''}</span>
            <span className="font-mono text-neutral-200">{requiredPairs.join(' + ')}</span>
          </div>
          <p className="mt-2 text-[11px] text-neutral-400">
            SHA-256 verified from firewisp.de/models. Cached locally and deletable anytime in
            Settings → Translation.
          </p>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-neutral-700 px-3 py-1.5 text-sm text-neutral-300 hover:bg-neutral-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-lg bg-orange-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-500"
          >
            Download ({formatBytes(downloadSizeBytes)})
          </button>
        </div>
      </div>
    </div>
  );
};
