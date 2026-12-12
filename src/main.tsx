import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { initI18n } from './lib/i18n'
import {
  applyThemeToDocument,
  readStoredThemePreference,
  subscribeThemeStorageSync,
} from './lib/theme'
import { useSettingsStore } from './lib/store/useSettingsStore'

initI18n()
applyThemeToDocument(readStoredThemePreference())
subscribeThemeStorageSync((pref) => {
  useSettingsStore.getState().syncAppearanceFromStorage(pref)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Service worker registration is best-effort (used for Android WebAPK Share Target)
    })
  })
}
