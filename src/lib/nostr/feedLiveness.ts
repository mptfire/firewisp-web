export const WAKE_RESYNC_HIDDEN_MS = 45_000
export const FOREGROUND_HEALTH_CHECK_MS = 60_000
export const DROP_DEBOUNCE_MS = 2_500
export const MIN_RESYNC_INTERVAL_MS = 10_000
export const MIN_DOMAIN_RESYNC_INTERVAL_MS = 10_000

export type ResyncReason = 'visibility' | 'online' | 'relay-drop' | 'idle-audit'

export interface LivenessDomain {
  id: string
  getRelays: () => string[]
  onResync: (reason: ResyncReason, deadRelays: string[]) => void
  /** Minimum fraction of this domain's relays that must be dead to trigger idle/drop resync */
  deadRatioThreshold?: number
}

export interface MultiDomainLivenessController {
  registerDomain: (domain: LivenessDomain) => () => void
  notifyRelayDrop: (domainId: string, relayUrl: string) => void
  dispose: () => void
}

export function createMultiDomainLivenessWatcher(params: {
  isRelayOpen: (relayUrl: string) => boolean
  now?: () => number
}): MultiDomainLivenessController {
  const { isRelayOpen, now = () => Date.now() } = params

  let disposed = false
  let hiddenAt: number | null =
    typeof document !== 'undefined' && document.visibilityState === 'hidden' ? now() : null

  const domains = new Map<string, LivenessDomain>()
  const lastResyncByDomain = new Map<string, number>()
  const pendingDropsByDomain = new Map<string, Set<string>>()
  const dropTimersByDomain = new Map<string, ReturnType<typeof setTimeout>>()

  const getDeadRelays = (domain: LivenessDomain): string[] =>
    domain.getRelays().filter((u) => !isRelayOpen(u))

  const triggerDomainResync = (
    domain: LivenessDomain,
    reason: ResyncReason,
    explicitDead: string[] = [],
  ) => {
    if (disposed) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return

    const t = now()
    const lastAt = lastResyncByDomain.get(domain.id) ?? 0
    if (reason !== 'online' && t - lastAt < MIN_DOMAIN_RESYNC_INTERVAL_MS) return

    const dead = Array.from(new Set([...explicitDead, ...getDeadRelays(domain)]))
    if (reason === 'idle-audit' && dead.length === 0) return

    lastResyncByDomain.set(domain.id, t)
    pendingDropsByDomain.delete(domain.id)
    domain.onResync(reason, dead)
  }

  const handleVisibilityChange = () => {
    if (disposed || typeof document === 'undefined') return
    if (document.visibilityState === 'hidden') {
      hiddenAt = now()
      return
    }

    const sleptMs = hiddenAt !== null ? now() - hiddenAt : 0
    hiddenAt = null

    for (const domain of domains.values()) {
      const relays = domain.getRelays()
      if (relays.length === 0) continue
      const dead = getDeadRelays(domain)
      if (sleptMs >= WAKE_RESYNC_HIDDEN_MS || dead.length > 0) {
        triggerDomainResync(domain, 'visibility', dead)
      }
    }
  }

  const handleOnline = () => {
    if (disposed) return
    for (const domain of domains.values()) {
      if (domain.getRelays().length === 0) continue
      triggerDomainResync(domain, 'online', getDeadRelays(domain))
    }
  }

  const auditTimer = setInterval(() => {
    if (disposed) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return

    for (const domain of domains.values()) {
      const active = domain.getRelays()
      if (active.length === 0) continue
      const dead = getDeadRelays(domain)
      const threshold = domain.deadRatioThreshold ?? 0.5
      if (dead.length > 0 && dead.length >= Math.max(1, Math.ceil(active.length * threshold))) {
        triggerDomainResync(domain, 'idle-audit', dead)
      }
    }
  }, FOREGROUND_HEALTH_CHECK_MS)

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline)
  }

  return {
    registerDomain(domain: LivenessDomain) {
      domains.set(domain.id, domain)
      return () => {
        if (domains.get(domain.id) === domain) {
          domains.delete(domain.id)
        }
        const timer = dropTimersByDomain.get(domain.id)
        if (timer) {
          clearTimeout(timer)
          dropTimersByDomain.delete(domain.id)
        }
        pendingDropsByDomain.delete(domain.id)
      }
    },
    notifyRelayDrop(domainId: string, relayUrl: string) {
      if (disposed) return
      const domain = domains.get(domainId)
      if (!domain) return

      let set = pendingDropsByDomain.get(domainId)
      if (!set) {
        set = new Set()
        pendingDropsByDomain.set(domainId, set)
      }
      set.add(relayUrl)

      if (dropTimersByDomain.has(domainId)) return
      const timer = setTimeout(() => {
        dropTimersByDomain.delete(domainId)
        if (disposed) return
        const currentDomain = domains.get(domainId)
        if (!currentDomain) return

        const dropped = pendingDropsByDomain.get(domainId)
        pendingDropsByDomain.delete(domainId)
        if (!dropped) return

        // Only escalate if enableReconnect did NOT restore the socket within 2.5s
        const stillDead = Array.from(dropped).filter((u) => !isRelayOpen(u))
        const active = currentDomain.getRelays()
        const threshold = currentDomain.deadRatioThreshold ?? 0.4
        if (
          stillDead.length > 0 &&
          active.length > 0 &&
          stillDead.length >= Math.max(1, Math.ceil(active.length * threshold))
        ) {
          triggerDomainResync(currentDomain, 'relay-drop', stillDead)
        }
      }, DROP_DEBOUNCE_MS)
      dropTimersByDomain.set(domainId, timer)
    },
    dispose() {
      if (disposed) return
      disposed = true
      clearInterval(auditTimer)
      for (const timer of dropTimersByDomain.values()) clearTimeout(timer)
      dropTimersByDomain.clear()
      pendingDropsByDomain.clear()
      domains.clear()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline)
      }
    },
  }
}

export interface FeedLivenessConfig {
  getActiveRelays: () => string[]
  isRelayOpen: (relayUrl: string) => boolean
  onResyncRequired: (reason: ResyncReason, deadRelays: string[]) => void
  now?: () => number
}

export interface FeedLivenessController {
  notifyRelayDrop: (relayUrl: string) => void
  dispose: () => void
}

export function createFeedLivenessWatcher(config: FeedLivenessConfig): FeedLivenessController {
  const watcher = createMultiDomainLivenessWatcher({
    isRelayOpen: config.isRelayOpen,
    now: config.now,
  })
  const unregister = watcher.registerDomain({
    id: 'feed',
    getRelays: config.getActiveRelays,
    deadRatioThreshold: 0.4,
    onResync: config.onResyncRequired,
  })
  return {
    notifyRelayDrop(relayUrl: string) {
      watcher.notifyRelayDrop('feed', relayUrl)
    },
    dispose() {
      unregister()
      watcher.dispose()
    },
  }
}
