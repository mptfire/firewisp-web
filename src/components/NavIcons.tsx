import { useId } from 'react'
import { useSettingsStore } from '../lib/store/useSettingsStore'

export interface NavIconProps {
  className?: string
  highlighted?: boolean
}

function normalizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '')
}

function PixelSvg({
  className = 'w-4 h-4',
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      shapeRendering="crispEdges"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

function InkSvg({
  className = 'w-4 h-4',
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

function CyberSvg({
  className = 'w-4 h-4',
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

function TelemetrySvg({
  className = 'w-4 h-4',
  children,
}: {
  className?: string
  children: React.ReactNode
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={className}
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function NavFeedIcon({ className = 'w-4 h-4', highlighted = false }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path
          d="M8 1h2v2h1v2h2v3h1v4h-1v2h-2v1H5v-1H3v-2H2V8h1V6h2v2h1V5h1V3h1V1Z"
          fill="currentColor"
        />
        <path d="M7 7h2v2h2v3h-1v2H6v-2H5V9h2V7Z" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <path
          d="M12.5 2.5c.6 2.8-.9 4.8-2.4 6.2-1.3-1-1.7-2.6-1.4-4C6.2 6.6 4.8 9.8 4.8 13a7.2 7.2 0 0 0 14.4 0c0-4.4-2.7-8.1-6.7-10.5Z"
          fill="var(--color-primary)"
          fillOpacity="0.22"
        />
        <circle cx="12" cy="14.5" r="2.2" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="13,2 17,8 19,12 19,17 15,21 9,21 5,17 5,11 9,7 9,4" />
        <polygon
          points="12,11 15,14 14,18 10,18 9,14"
          fill="var(--fw-cyber-cyan)"
          stroke="var(--fw-cyber-cyan)"
          strokeWidth="1"
        />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <polygon points="12,3 18,11 18,17 14,21 10,21 6,17 6,11" />
        <line x1="12" y1="9" x2="12" y2="17" stroke="var(--color-primary)" />
        <line x1="9" y1="14" x2="15" y2="14" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const outerId = `fw-nav-feed-outer-${uid}`
  const innerId = `fw-nav-feed-inner-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={outerId} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={highlighted ? '#ffd43b' : '#ff922b'} />
          <stop offset="55%" stopColor="#e8590c" />
          <stop offset="100%" stopColor="#b91c1c" />
        </linearGradient>
        <linearGradient id={innerId} x1="12" y1="9" x2="12" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff9db" />
          <stop offset="55%" stopColor="#ffd43b" />
          <stop offset="100%" stopColor="#f59f00" />
        </linearGradient>
      </defs>
      <path
        d="M12.6 2.3c.5 2.7-.8 4.8-2.3 6.3-1.4-1.1-1.9-2.7-1.6-4.2C6 6.4 4.5 9.8 4.5 13a7.5 7.5 0 0 0 15 0c0-4.6-2.9-8.3-6.9-10.7Z"
        fill={`url(#${outerId})`}
      />
      <path
        d="M12.2 10.6c.4 1.6-.4 2.8-1.4 3.7-.7-.6-1-1.4-.9-2.2-1.4 1.1-2.2 2.7-2.2 4.3a4.3 4.3 0 0 0 8.6 0c0-2.5-1.5-4.4-4.1-5.8Z"
        fill={`url(#${innerId})`}
      />
    </svg>
  )
}

export function NavNotificationsIcon({ className = 'w-4 h-4', highlighted = false }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path
          d="M7 1h2v2h2v1h1v2h1v5h2v2H1v-2h2V6h1V4h1V3h2V1Z"
          fill="currentColor"
        />
        <rect x="6" y="14" width="4" height="1" fill="var(--fw-retro-gold)" />
        <rect x="6" y="5" width="2" height="3" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <path
          d="M18 10a6 6 0 1 0-12 0c0 4.5-2 6-2 6h16s-2-1.5-2-6Z"
          fill="var(--color-primary)"
          fillOpacity="0.18"
        />
        <path d="M10.3 20a1.9 1.9 0 0 0 3.4 0" />
        <circle cx="17.5" cy="5.5" r="2" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="9,4 15,4 18,9 18,15 20,17 4,17 6,15 6,9" />
        <line x1="10" y1="20" x2="14" y2="20" stroke="var(--fw-cyber-cyan)" />
        <line x1="12" y1="2" x2="12" y2="4" stroke="var(--fw-cyber-cyan)" />
        <rect x="10.5" y="10" width="3" height="3" fill="var(--fw-cyber-cyan)" stroke="none" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <path d="M7 9a5 5 0 0 1 10 0v6l2 2H5l2-2V9Z" />
        <line x1="9.5" y1="20" x2="14.5" y2="20" />
        <line x1="12" y1="2.5" x2="12" y2="4" />
        <line x1="9.5" y1="11.5" x2="14.5" y2="11.5" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const bellId = `fw-nav-notif-bell-${uid}`
  const dotId = `fw-nav-notif-dot-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={bellId} x1="12" y1="3" x2="12" y2="19" gradientUnits="userSpaceOnUse">
          {highlighted ? (
            <>
              <stop offset="0%" stopColor="#bbf7d0" />
              <stop offset="50%" stopColor="#4ade80" />
              <stop offset="100%" stopColor="#16a34a" />
            </>
          ) : (
            <>
              <stop offset="0%" stopColor="#ffe066" />
              <stop offset="55%" stopColor="#f59f00" />
              <stop offset="100%" stopColor="#d9480f" />
            </>
          )}
        </linearGradient>
        <linearGradient id={dotId} x1="12" y1="18" x2="12" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={highlighted ? '#86efac' : '#ff8787'} />
          <stop offset="100%" stopColor={highlighted ? '#15803d' : '#e03131'} />
        </linearGradient>
      </defs>
      <path
        d="M12 2.5a1.25 1.25 0 0 1 1.25 1.25v.6A6.25 6.25 0 0 1 18.25 10.5v4.1l1.55 2.15a1 1 0 0 1-.81 1.58H5.01a1 1 0 0 1-.81-1.58l1.55-2.15v-4.1a6.25 6.25 0 0 1 5-6.15v-.6A1.25 1.25 0 0 1 12 2.5Z"
        fill={`url(#${bellId})`}
      />
      <path d="M9.6 18.8h4.8a2.4 2.4 0 0 1-4.8 0Z" fill={`url(#${dotId})`} />
      <path
        d="M9.2 7.1a3.7 3.7 0 0 0-1.9 3.2v2.4"
        stroke={highlighted ? '#ecfdf5' : '#fff9db'}
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeOpacity="0.7"
      />
    </svg>
  )
}

export function NavSearchIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path
          d="M4 2h5v1h1v1h1v5h-1v1H9v1H4v-1H3V9H2V4h1V3h1V2Zm1 2v1H4v3h1v1h3V8h1V5H8V4H5Z"
          fill="currentColor"
        />
        <path d="M10 10h2v1h1v1h1v2h-2v-1h-1v-1h-1v-2Z" fill="var(--fw-retro-gold)" />
        <rect x="5" y="5" width="1" height="1" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <circle cx="10.5" cy="10.5" r="6.5" fill="var(--color-primary)" fillOpacity="0.16" />
        <path d="m15.5 15.5 5 5" stroke="var(--color-primary)" strokeWidth="2.4" />
        <circle cx="10.5" cy="10.5" r="1.7" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="7,3 14,3 17,6 17,13 14,16 7,16 4,13 4,6" />
        <line x1="15.5" y1="15.5" x2="21" y2="21" strokeWidth="2.4" />
        <circle cx="10.5" cy="9.5" r="2" fill="var(--fw-cyber-cyan)" stroke="none" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <line x1="15.4" y1="15.4" x2="20.5" y2="20.5" strokeWidth="2" />
        <line x1="10.5" y1="7.5" x2="10.5" y2="13.5" stroke="var(--color-primary)" />
        <line x1="7.5" y1="10.5" x2="13.5" y2="10.5" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const lensId = `fw-nav-search-lens-${uid}`
  const ringId = `fw-nav-search-ring-${uid}`
  const handleId = `fw-nav-search-handle-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={lensId} x1="4" y1="4" x2="17" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#74c0fc" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#3b5bdb" stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id={ringId} x1="4" y1="4" x2="17" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
        <linearGradient id={handleId} x1="15" y1="15" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffd43b" />
          <stop offset="100%" stopColor="#e8590c" />
        </linearGradient>
      </defs>
      <circle cx="10.5" cy="10.5" r="6.5" fill={`url(#${lensId})`} stroke={`url(#${ringId})`} strokeWidth="2.2" />
      <path d="M7.6 8.6a3.4 3.4 0 0 1 3.7-1.9" stroke="#e0f2fe" strokeWidth="1.5" strokeLinecap="round" />
      <path d="m15.6 15.6 4.7 4.7" stroke={`url(#${handleId})`} strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  )
}

export function NavLiveIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <rect x="6" y="6" width="4" height="4" fill="var(--fw-retro-pink)" />
        <path
          d="M3 3h2v2H4v6h1v2H3v-2H2V5h1V3Zm8 0h2v2h1v6h-1v2h-2v-2h1V5h-1V3Z"
          fill="currentColor"
        />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <path d="M5.2 6.8a8.2 8.2 0 0 0 0 10.4" />
        <path d="M18.8 6.8a8.2 8.2 0 0 1 0 10.4" />
        <circle cx="12" cy="12" r="3" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="7,5 4,8 4,16 7,19" stroke="var(--fw-cyber-cyan)" />
        <polygon points="17,5 20,8 20,16 17,19" stroke="var(--fw-cyber-cyan)" />
        <polygon points="12,8.5 15.5,12 12,15.5 8.5,12" fill="var(--fw-cyber-magenta)" stroke="none" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <path d="M6 6.5v11M18 6.5v11" />
        <path d="M9 8.5v7M15 8.5v7" />
        <rect x="11" y="10.5" width="2" height="3" fill="var(--color-primary)" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const coreId = `fw-nav-live-core-${uid}`
  const outerArcId = `fw-nav-live-arc-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={coreId} x1="9" y1="9" x2="15" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff6b6b" />
          <stop offset="100%" stopColor="#c92a2a" />
        </linearGradient>
        <linearGradient id={outerArcId} x1="3" y1="5" x2="21" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff922b" />
          <stop offset="50%" stopColor="#f03e3e" />
          <stop offset="100%" stopColor="#e64980" />
        </linearGradient>
      </defs>
      <path
        d="M5.1 6.3a9 9 0 0 0 0 11.4M18.9 6.3a9 9 0 0 1 0 11.4"
        stroke={`url(#${outerArcId})`}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <path
        d="M8.1 8.9a5.1 5.1 0 0 0 0 6.2M15.9 8.9a5.1 5.1 0 0 1 0 6.2"
        stroke="#ff922b"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="2.7" fill={`url(#${coreId})`} />
      <circle cx="11.3" cy="11.3" r="0.8" fill="#ffe3e3" />
    </svg>
  )
}

export function NavBookmarksIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path d="M4 2h8v12h-2v-1H9v-1H7v1H6v1H4V2Z" fill="currentColor" />
        <rect x="7" y="5" width="2" height="2" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <path
          d="M6.5 4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5v16l-5.5-3.4-5.5 3.4v-16Z"
          fill="var(--color-primary)"
          fillOpacity="0.18"
        />
        <circle cx="12" cy="9" r="1.8" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="6,3 18,3 18,20 12,15.5 6,20" />
        <rect x="10" y="7" width="4" height="4" fill="var(--fw-cyber-cyan)" stroke="none" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <polygon points="7,3 17,3 17,20 12,16.5 7,20" />
        <line x1="9.5" y1="8" x2="14.5" y2="8" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const ribbonId = `fw-nav-bm-ribbon-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={ribbonId} x1="6" y1="3" x2="18" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#a855f7" />
          <stop offset="60%" stopColor="#ec4899" />
          <stop offset="100%" stopColor="#f43f5e" />
        </linearGradient>
      </defs>
      <path
        d="M6.5 4.2A2.2 2.2 0 0 1 8.7 2h6.6a2.2 2.2 0 0 1 2.2 2.2v16.7a.7.7 0 0 1-1.12.56L12 18.2l-4.38 3.26A.7.7 0 0 1 6.5 20.9V4.2Z"
        fill={`url(#${ribbonId})`}
      />
      <path
        d="m12 6.8.92 1.86 2.05.3-1.48 1.45.35 2.04L12 11.48l-1.84.97.35-2.04L9.03 8.96l2.05-.3L12 6.8Z"
        fill="#ffd43b"
      />
    </svg>
  )
}

export function NavListsIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path
          d="M6 3h8v2H6V3Zm0 4h8v2H6V7Zm0 4h8v2H6v-2Z"
          fill="currentColor"
        />
        <path d="M2 3h2v2H2V3Zm0 4h2v2H2V7Zm0 4h2v2H2v-2Z" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <circle cx="5" cy="7" r="1.4" fill="var(--color-primary)" stroke="none" />
        <circle cx="5" cy="12" r="1.4" fill="var(--color-primary)" stroke="none" />
        <circle cx="5" cy="17" r="1.4" fill="var(--color-primary)" stroke="none" />
        <path d="M9.5 7h10M9.5 12h10M9.5 17h7.5" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <rect x="3" y="5" width="3" height="3" fill="var(--fw-cyber-cyan)" stroke="none" />
        <rect x="3" y="10.5" width="3" height="3" fill="var(--fw-cyber-cyan)" stroke="none" />
        <rect x="3" y="16" width="3" height="3" fill="var(--fw-cyber-cyan)" stroke="none" />
        <line x1="9" y1="6.5" x2="21" y2="6.5" />
        <line x1="9" y1="12" x2="21" y2="12" />
        <line x1="9" y1="17.5" x2="18" y2="17.5" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <rect x="3" y="4" width="18" height="16" />
        <line x1="7" y1="8.5" x2="17" y2="8.5" stroke="var(--color-primary)" />
        <line x1="7" y1="12" x2="17" y2="12" />
        <line x1="7" y1="15.5" x2="14" y2="15.5" />
      </TelemetrySvg>
    )
  }

  const bar1Id = `fw-nav-list-1-${uid}`
  const bar2Id = `fw-nav-list-2-${uid}`
  const bar3Id = `fw-nav-list-3-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={bar1Id} x1="8" y1="6" x2="21" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#818cf8" />
        </linearGradient>
        <linearGradient id={bar2Id} x1="8" y1="12" x2="21" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#2dd4bf" />
        </linearGradient>
        <linearGradient id={bar3Id} x1="8" y1="18" x2="21" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffd43b" />
          <stop offset="100%" stopColor="#f97316" />
        </linearGradient>
      </defs>
      <circle cx="4.5" cy="6.2" r="1.7" fill="#38bdf8" />
      <rect x="8.2" y="4.8" width="12.3" height="2.8" rx="1.4" fill={`url(#${bar1Id})`} />
      <circle cx="4.5" cy="12" r="1.7" fill="#4ade80" />
      <rect x="8.2" y="10.6" width="12.3" height="2.8" rx="1.4" fill={`url(#${bar2Id})`} />
      <circle cx="4.5" cy="17.8" r="1.7" fill="#ffd43b" />
      <rect x="8.2" y="16.4" width="12.3" height="2.8" rx="1.4" fill={`url(#${bar3Id})`} />
    </svg>
  )
}

export function NavProfileIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path d="M6 2h4v1h1v4h-1v1H6V7H5V3h1V2Z" fill="var(--fw-retro-gold)" />
        <path d="M3 11h2v-1h6v1h2v3H3v-3Z" fill="currentColor" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <circle cx="12" cy="8" r="3.4" fill="var(--color-primary)" fillOpacity="0.22" />
        <path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" />
        <circle cx="17.5" cy="6.5" r="1.6" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="12,3 16,6 16,10 12,12.5 8,10 8,6" fill="var(--fw-cyber-cyan)" fillOpacity="0.2" stroke="var(--fw-cyber-cyan)" />
        <polygon points="5,20 7,15 17,15 19,20" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <rect x="3.5" y="3.5" width="17" height="17" />
        <circle cx="12" cy="9.5" r="2.6" stroke="var(--color-primary)" />
        <path d="M7.5 18a4.5 4.5 0 0 1 9 0" />
      </TelemetrySvg>
    )
  }

  const bgId = `fw-nav-prof-bg-${uid}`
  const fgId = `fw-nav-prof-fg-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={bgId} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#6366f1" />
        </linearGradient>
        <linearGradient id={fgId} x1="12" y1="6" x2="12" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff3bf" />
          <stop offset="100%" stopColor="#ff922b" />
        </linearGradient>
      </defs>
      <circle cx="12" cy="12" r="9.5" fill={`url(#${bgId})`} />
      <circle cx="12" cy="9.4" r="3.1" fill={`url(#${fgId})`} />
      <path d="M6.4 18.2a6.4 6.4 0 0 1 11.2 0 9.4 9.4 0 0 1-11.2 0Z" fill={`url(#${fgId})`} />
    </svg>
  )
}

export function NavSettingsIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path
          d="M7 1h2v2h2V2h2v2h-1v2h2v2h-2v2h1v2h-2v-1H9v2H7v-2H5v1H3v-2h1v-2H2V8h2V6H3V4h2V2h2V1Zm0 5v4h2V6H7Z"
          fill="currentColor"
        />
        <rect x="7" y="7" width="2" height="2" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <circle cx="12" cy="12" r="7.5" strokeDasharray="3.2 2.4" />
        <circle cx="12" cy="12" r="3" fill="var(--color-primary)" stroke="var(--color-primary)" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" />
        <polygon points="12,8.5 15.5,12 12,15.5 8.5,12" stroke="var(--fw-cyber-cyan)" fill="var(--fw-cyber-cyan)" fillOpacity="0.22" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <line x1="4" y1="7" x2="20" y2="7" />
        <line x1="4" y1="12" x2="20" y2="12" />
        <line x1="4" y1="17" x2="20" y2="17" />
        <rect x="13" y="5" width="3" height="4" fill="var(--color-surface-1)" stroke="var(--color-primary)" />
        <rect x="7" y="10" width="3" height="4" fill="var(--color-surface-1)" stroke="var(--color-primary)" />
        <rect x="14" y="15" width="3" height="4" fill="var(--color-surface-1)" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const gearId = `fw-nav-set-gear-${uid}`
  const coreId = `fw-nav-set-core-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gearId} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffd43b" />
          <stop offset="55%" stopColor="#f59f00" />
          <stop offset="100%" stopColor="#e8590c" />
        </linearGradient>
        <linearGradient id={coreId} x1="9" y1="9" x2="15" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#4f46e5" />
        </linearGradient>
      </defs>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M10.4 2.4a1.6 1.6 0 0 1 3.2 0l.3 1.47a7.8 7.8 0 0 1 1.94.8l1.26-.82a1.6 1.6 0 0 1 2.26 2.26l-.82 1.26c.34.61.61 1.26.8 1.94l1.47.3a1.6 1.6 0 0 1 0 3.2l-1.47.3a7.8 7.8 0 0 1-.8 1.94l.82 1.26a1.6 1.6 0 0 1-2.26 2.26l-1.26-.82a7.8 7.8 0 0 1-1.94.8l-.3 1.47a1.6 1.6 0 0 1-3.2 0l-.3-1.47a7.8 7.8 0 0 1-1.94-.8l-1.26.82a1.6 1.6 0 0 1-2.26-2.26l.82-1.26a7.8 7.8 0 0 1-.8-1.94l-1.47-.3a1.6 1.6 0 0 1 0-3.2l1.47-.3a7.8 7.8 0 0 1 .8-1.94l-.82-1.26a1.6 1.6 0 0 1 2.26-2.26l1.26.82c.61-.34 1.26-.61 1.94-.8l.3-1.47ZM12 8.7a3.3 3.3 0 1 0 0 6.6 3.3 3.3 0 0 0 0-6.6Z"
        fill={`url(#${gearId})`}
      />
      <circle cx="12" cy="12" r="2.2" fill={`url(#${coreId})`} />
    </svg>
  )
}

export function NavMessagesIcon({ className = 'w-4 h-4' }: NavIconProps) {
  const themeId = useSettingsStore((s) => s.themeId)
  const uid = normalizeId(useId())

  if (themeId === 'retro') {
    return (
      <PixelSvg className={className}>
        <path
          d="M2 3h12v9H6l-3 2v-2H2V3Z"
          fill="currentColor"
        />
        <path d="M4 5v1h2v1h4V6h2V5h-2v1H6V5H4Z" fill="var(--fw-retro-gold)" />
      </PixelSvg>
    )
  }

  if (themeId === 'ink') {
    return (
      <InkSvg className={className}>
        <rect x="3" y="5.5" width="18" height="13" rx="2" fill="var(--color-primary)" fillOpacity="0.16" />
        <path d="m4 7 8 5.5L20 7" />
        <circle cx="12" cy="12.5" r="1.5" fill="var(--color-primary)" stroke="none" />
      </InkSvg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <CyberSvg className={className}>
        <polygon points="3,5 19,5 21,7 21,18 5,18 3,16" />
        <polyline points="4,7 12,13 20,7" stroke="var(--fw-cyber-cyan)" />
      </CyberSvg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <TelemetrySvg className={className}>
        <rect x="3" y="5" width="18" height="14" />
        <polyline points="3,6 12,12.5 21,6" />
        <line x1="10" y1="15.5" x2="14" y2="15.5" stroke="var(--color-primary)" />
      </TelemetrySvg>
    )
  }

  const bubbleId = `fw-nav-dm-bubble-${uid}`
  const lockId = `fw-nav-dm-lock-${uid}`
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={bubbleId} x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ff922b" />
          <stop offset="55%" stopColor="#e8590c" />
          <stop offset="100%" stopColor="#c92a2a" />
        </linearGradient>
        <linearGradient id={lockId} x1="9" y1="7" x2="15" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fff9db" />
          <stop offset="100%" stopColor="#ffd43b" />
        </linearGradient>
      </defs>
      <path
        d="M4.5 5.2A2.7 2.7 0 0 1 7.2 2.5h9.6a2.7 2.7 0 0 1 2.7 2.7v8.6a2.7 2.7 0 0 1-2.7 2.7h-6.1l-4.2 3.3a.7.7 0 0 1-1.13-.55V16.5H7.2a2.7 2.7 0 0 1-2.7-2.7V5.2Z"
        fill={`url(#${bubbleId})`}
      />
      <rect x="8.8" y="8.8" width="6.4" height="4.4" rx="1.1" fill={`url(#${lockId})`} />
      <path
        d="M10.1 8.8V7.6a1.9 1.9 0 0 1 3.8 0v1.2"
        stroke="#fff9db"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}
