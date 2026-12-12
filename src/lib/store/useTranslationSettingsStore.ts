import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { normalizeLanguageCode } from '../translate/manifest';

export interface TranslationSettingsStore {
  enabled: boolean;
  autoTranslate: boolean;
  targetLanguage: string; // 'system' | ISO 639-1 code (e.g. 'en', 'de')
  setEnabled: (enabled: boolean) => void;
  setAutoTranslate: (autoTranslate: boolean) => void;
  setTargetLanguage: (code: string) => void;
  reset: () => void;
}

export const TRANSLATION_SETTINGS_STORAGE_KEY = 'firewisp.web.translation.v1';

export const useTranslationSettingsStore = create<TranslationSettingsStore>()(
  persist(
    (set) => ({
      enabled: true,
      autoTranslate: false,
      targetLanguage: 'system',
      setEnabled: (enabled) =>
        set((state) => ({
          enabled,
          autoTranslate: enabled ? state.autoTranslate : false,
        })),
      setAutoTranslate: (autoTranslate) => set({ autoTranslate }),
      setTargetLanguage: (code) =>
        set({ targetLanguage: normalizeLanguageCode(code) || 'system' }),
      reset: () => set({ enabled: true, autoTranslate: false, targetLanguage: 'system' }),
    }),
    {
      name: TRANSLATION_SETTINGS_STORAGE_KEY,
    }
  )
);
