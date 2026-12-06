import { useSettingsStore } from '../lib/store/useSettingsStore'

/** Theme-matched Fire Wisp brand mark: original mascot on Ember, brush stamp on Ink, 8-bit pixel flame on Retro, framed HUD mark on Cyberpunk/Telemetry. */
export function ThemeBrandLogo({ className = 'w-9 h-9 rounded-xl' }: { className?: string }) {
  const themeId = useSettingsStore((s) => s.themeId)

  if (themeId === 'ink') {
    return (
      <svg
        viewBox="0 0 36 36"
        className={`${className} fw-ink-logo`}
        role="img"
        aria-label="Fire Wisp"
      >
        <rect
          x="1.5"
          y="1.5"
          width="33"
          height="33"
          rx="6"
          fill="var(--color-surface-1)"
          stroke="var(--fw-ink-rule)"
          strokeWidth="1.6"
        />
        <path
          d="M19.2 5.2c1.1 4.1-1.3 6.8-3.8 8.9-1.9-1.6-2.5-3.9-2-6.1-4.1 2.9-6.6 7.8-6.6 12.6a11.2 11.2 0 0 0 22.4 0c0-6.8-4.2-12-10-15.4Z"
          fill="var(--color-primary)"
          stroke="var(--fw-ink-rule)"
          strokeWidth="1.35"
          strokeLinejoin="round"
        />
        <path
          d="M18.3 15.6c.7 2.2-.5 3.9-1.9 5.1-1.1-.8-1.4-2-1.1-3.2-2.1 1.6-3.4 4-3.4 6.6a6.1 6.1 0 0 0 12.2 0c0-3.7-2.2-6.6-5.8-8.5Z"
          fill="var(--color-surface-1)"
          opacity="0.92"
        />
        <circle cx="15.4" cy="24.2" r="1.25" fill="var(--fw-ink-rule)" />
        <circle cx="20.6" cy="24.2" r="1.25" fill="var(--fw-ink-rule)" />
      </svg>
    )
  }

  if (themeId === 'retro') {
    return (
      <svg
        viewBox="0 0 16 16"
        shapeRendering="crispEdges"
        className={`${className} fw-retro-logo`}
        role="img"
        aria-label="Fire Wisp"
      >
        <rect x="0" y="0" width="16" height="16" fill="var(--color-surface-0)" />
        <path
          d="M8 1h2v2h1v2h2v3h1v4h-1v2h-2v1H5v-1H3v-2H2V8h1V5h2v2h1V4h1V2h1V1Z"
          fill="var(--ember-600)"
        />
        <path
          d="M7 5h2v2h2v2h1v4h-1v1H5v-1H4V9h1V7h2V5Z"
          fill="var(--ember-400)"
        />
        <path d="M6 9h4v4H6V9Z" fill="var(--honey)" />
        <rect x="6" y="10" width="1" height="2" fill="var(--ink)" />
        <rect x="9" y="10" width="1" height="2" fill="var(--ink)" />
      </svg>
    )
  }

  if (themeId === 'cyberpunk') {
    return (
      <svg
        viewBox="0 0 36 36"
        className={`${className} fw-cyber-logo`}
        role="img"
        aria-label="Fire Wisp"
      >
        <path
          d="M5 1h25l5 5v25l-5 5H6l-5-5V5Z"
          fill="var(--color-surface-1)"
          stroke="var(--fw-cyber-cyan)"
          strokeWidth="1.5"
        />
        <path
          d="M3 9V4l1-1h5M27 3h5l1 1v5M33 27v5l-1 1h-5M9 33H4l-1-1v-5"
          fill="none"
          stroke="var(--fw-cyber-cyan)"
          strokeWidth="1.6"
        />
        <polygon
          points="19,5 22,12 27,15 27,25 22,30 14,30 9,25 9,16 14,12 13,8"
          fill="var(--color-primary)"
        />
        <polygon
          points="18.5,14 21,18 23,20 22,26 18,28 14,26 13,20 16,17"
          fill="var(--fw-cyber-cyan)"
          fillOpacity="0.88"
        />
        <rect x="13.5" y="21" width="2.8" height="2.4" fill="var(--color-surface-0)" />
        <rect x="19.7" y="21" width="2.8" height="2.4" fill="var(--color-surface-0)" />
      </svg>
    )
  }

  if (themeId === 'telemetry') {
    return (
      <svg
        viewBox="0 0 36 36"
        className={`${className} fw-telemetry-logo`}
        role="img"
        aria-label="Fire Wisp"
      >
        <rect
          x="1"
          y="1"
          width="34"
          height="34"
          rx="2"
          fill="var(--color-surface-1)"
          stroke="var(--color-outline-variant)"
          strokeWidth="1.5"
        />
        <path
          d="M19 6c.9 3.7-1.1 6.3-3.4 8.2-1.7-1.4-2.3-3.6-1.8-5.6-3.7 2.7-6 7.2-6 11.7a10.2 10.2 0 0 0 20.4 0c0-6.2-3.8-11-9.2-14.3Z"
          fill="var(--color-primary)"
        />
        <path
          d="M18.3 15.8c.6 2-.5 3.6-1.8 4.7-.9-.8-1.2-1.8-1-2.9-1.9 1.4-3 3.6-3 6a5.5 5.5 0 0 0 11 0c0-3.3-2-6-5.2-7.8Z"
          fill="var(--honey)"
        />
      </svg>
    )
  }

  return <img src="/firewisp-logo.png" alt="Fire Wisp" className={className} />
}
