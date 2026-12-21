export const PLAYBACK_SPEED_STEPS = [1, 1.25, 1.5, 2, 0.75] as const

/** Cycles to the next playback speed preset, wrapping back to 1x. */
export function getNextPlaybackSpeed(current: number): number {
  const idx = PLAYBACK_SPEED_STEPS.indexOf(current as (typeof PLAYBACK_SPEED_STEPS)[number])
  return PLAYBACK_SPEED_STEPS[(idx + 1) % PLAYBACK_SPEED_STEPS.length]
}

type WebkitFullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}

/** Returns the active fullscreen element across standard and WebKit/Safari browsers. */
export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null
  const doc = document as WebkitFullscreenDocument
  return document.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

/** Returns true when `el` is currently the document fullscreen element. */
export function isDocumentFullscreen(el: HTMLElement | null): boolean {
  return el !== null && getFullscreenElement() === el
}

/** Exits fullscreen cleanly across standard and WebKit/Safari browsers when active (optionally scoped to `el`). */
export function exitDocumentFullscreen(el?: HTMLElement | null): void {
  if (typeof document === 'undefined') return
  const current = getFullscreenElement()
  if (!current || (el && current !== el)) return
  const doc = document as WebkitFullscreenDocument
  if (typeof document.exitFullscreen === 'function' && document.fullscreenElement) {
    void document.exitFullscreen().catch(() => {})
  } else if (typeof doc.webkitExitFullscreen === 'function') {
    void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {})
  }
}

/** Subscribes to both standard and WebKit fullscreenchange events. */
export function addFullscreenChangeListener(listener: () => void): () => void {
  if (typeof document === 'undefined') return () => {}
  document.addEventListener('fullscreenchange', listener)
  document.addEventListener('webkitfullscreenchange', listener)
  return () => {
    document.removeEventListener('fullscreenchange', listener)
    document.removeEventListener('webkitfullscreenchange', listener)
  }
}

/** Toggles fullscreen for a player container, falling back to Safari iOS video fullscreen. */
export function toggleElementFullscreen(
  el: HTMLElement | null,
  video: HTMLVideoElement | null,
): void {
  if (!el || typeof document === 'undefined') return
  const doc = document as WebkitFullscreenDocument
  const fsEl = el as HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void }
  const safariVideo = video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
  if (getFullscreenElement() === el) {
    if (typeof document.exitFullscreen === 'function' && document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      void Promise.resolve(doc.webkitExitFullscreen()).catch(() => {})
    }
  } else if (typeof fsEl.requestFullscreen === 'function') {
    void fsEl.requestFullscreen().catch(() => {
      if (typeof fsEl.webkitRequestFullscreen === 'function') {
        void Promise.resolve(fsEl.webkitRequestFullscreen()).catch(() => {
          if (safariVideo && typeof safariVideo.webkitEnterFullscreen === 'function') {
            safariVideo.webkitEnterFullscreen()
          }
        })
      } else if (safariVideo && typeof safariVideo.webkitEnterFullscreen === 'function') {
        safariVideo.webkitEnterFullscreen()
      }
    })
  } else if (typeof fsEl.webkitRequestFullscreen === 'function') {
    void Promise.resolve(fsEl.webkitRequestFullscreen()).catch(() => {
      if (safariVideo && typeof safariVideo.webkitEnterFullscreen === 'function') {
        safariVideo.webkitEnterFullscreen()
      }
    })
  } else if (safariVideo && typeof safariVideo.webkitEnterFullscreen === 'function') {
    safariVideo.webkitEnterFullscreen()
  }
}

/** Exits native Picture-in-Picture if `video` (or any video when omitted) is currently active. */
export function exitVideoPiPIfActive(video?: HTMLVideoElement | null): void {
  if (typeof document === 'undefined' || !document.pictureInPictureElement) return
  if (video && document.pictureInPictureElement !== video) return
  void document.exitPictureInPicture().catch(() => {})
}

/** Toggles native browser Picture-in-Picture for a video element. */
export async function toggleVideoPiP(video: HTMLVideoElement | null): Promise<void> {
  if (!video || typeof document === 'undefined') return
  try {
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture()
    } else if (typeof video.requestPictureInPicture === 'function') {
      await video.requestPictureInPicture()
    }
  } catch {
    // Ignore browser PiP denials/errors
  }
}
