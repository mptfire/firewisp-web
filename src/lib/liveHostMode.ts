export const LIVE_SUBDOMAIN_HOST = 'live.firewisp.de'
export const MAIN_FIREWISP_ORIGIN = 'https://firewisp.de'

/**
 * Returns true when running on the dedicated watch-only `live.firewisp.de` host.
 * Allows serving a lightweight, zero-login Live Streams showcase directly from the
 * same firewisp-web bundle while keeping signed-in docked live streaming on firewisp.de.
 */
export function isLiveOnlyHost(hostname?: string): boolean {
  const host = (hostname ?? (typeof window !== 'undefined' ? window.location.hostname : ''))
    .trim()
    .toLowerCase()
  return host === LIVE_SUBDOMAIN_HOST
}

/** Builds the canonical full-app firewisp.de URL for the current live path. */
export function buildMainFirewispLiveUrl(pathname: string): string {
  const clean = pathname.startsWith('/live') ? pathname : '/live'
  return `${MAIN_FIREWISP_ORIGIN}${clean}`
}
