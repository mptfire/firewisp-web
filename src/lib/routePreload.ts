// Shared route chunk preloader so lazy workspace routes (Chat, Settings) are already
// resolved before navigation — avoids the first-click "Loading…" Suspense flash.

type MessagesModule = typeof import('../pages/MessagesPage')
type SettingsModule = typeof import('../pages/SettingsPage')

let messagesPagePromise: Promise<MessagesModule> | null = null
let settingsPagePromise: Promise<SettingsModule> | null = null

export function preloadMessagesPage(): Promise<MessagesModule> {
  if (!messagesPagePromise) {
    messagesPagePromise = import('../pages/MessagesPage')
    // Clear cache on chunk failure so a later click can retry instead of caching a rejection
    messagesPagePromise.catch(() => {
      messagesPagePromise = null
    })
  }
  return messagesPagePromise
}

export function loadMessagesPageComponent() {
  return preloadMessagesPage().then((m) => ({ default: m.MessagesPage }))
}

export function preloadSettingsPage(): Promise<SettingsModule> {
  if (!settingsPagePromise) {
    settingsPagePromise = import('../pages/SettingsPage')
    settingsPagePromise.catch(() => {
      settingsPagePromise = null
    })
  }
  return settingsPagePromise
}

export function loadSettingsPageComponent() {
  return preloadSettingsPage().then((m) => ({ default: m.SettingsPage }))
}

/** Fire-and-forget hover/focus/touch prefetch for workspace navigation links. */
export function prefetchWorkspaceRoute(to: string): void {
  if (
    to === '/chat' ||
    to.startsWith('/chat/') ||
    to === '/messages' ||
    to.startsWith('/messages/')
  ) {
    void preloadMessagesPage().catch(() => {})
  } else if (to === '/settings' || to.startsWith('/settings/')) {
    void preloadSettingsPage().catch(() => {})
  }
}
