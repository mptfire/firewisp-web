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

// Zero-disruption deploys: a tab left open past the 48h asset-prune window must
// reload cleanly once instead of crashing when a lazy chunk 404s after a deploy.
window.addEventListener('vite:preloadError', () => {
  const key = 'fw_chunk_reload'
  try {
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1')
      window.location.reload()
    }
  } catch {
    /* storage blocked — nothing else we can do */
  }
})
