// Unified centered shell (Option 1): one shared max-w-[1560px] centered frame on all
// non-theater routes keeps the left rail AND <main> left edge at the exact same X on
// Feed, Chat, Settings, Notifications, Profile, etc., with rail flush against content.
// Theater live-stream widths stay on their existing per-size rules.

export interface ShellMaxWidthInput {
  isTheaterMode: boolean
  theaterShellMaxWidth: string
}

export function getShellMaxWidthClass(opts: ShellMaxWidthInput): string {
  return opts.isTheaterMode ? opts.theaterShellMaxWidth : 'max-w-[1560px]'
}

export function getWorkspaceFadeKey(routeGroup: 'chat' | 'arcade' | 'main'): string {
  return `${routeGroup}-workspace`
}

// Non-destructive Feed scroll memory: recorded via passive scroll listener while on
// Feed (so route-commit scroll clamping never clobbers it), read idempotently on return
// (safe under React StrictMode double-invocation).
let lastFeedScrollY = 0

export function recordFeedScrollPosition(y: number): void {
  lastFeedScrollY = Number.isFinite(y) && y > 0 ? Math.round(y) : 0
}

export function getSavedFeedScrollPosition(): number {
  return lastFeedScrollY
}
