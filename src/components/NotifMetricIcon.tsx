import type { NotificationChartType } from '../lib/nostr/notificationChart'

/**
 * Colourful duotone metric icons for the Notifications summary bar — mirrored from the
 * Fire Wisp Android drawables (ic_notif_reply / reaction / zap / repost / mention / dm)
 * using web-valid 6-digit #RRGGBB fills + explicit fillOpacity (never Android #AARRGGBB).
 * Each of the 7 metrics has a distinct accent so combined multi-series charts stay legible.
 */

export const NOTIF_METRIC_ACCENTS: Record<NotificationChartType, string> = {
  replies: '#38BDF8',
  reactions: '#FB7185',
  zaps: '#FF9800',
  reposts: '#34D399',
  mentions: '#A78BFA',
  quotes: '#2DD4BF',
  scraps: '#E8590C',
}

export function NotifMetricIcon({
  type,
  className = 'w-6 h-6',
}: {
  type: NotificationChartType
  className?: string
}) {
  const common = {
    viewBox: '0 0 24 24',
    className,
    'aria-hidden': true as const,
    fill: 'none' as const,
  }

  if (type === 'replies') {
    return (
      <svg {...common}>
        <path
          d="M5,4 L19,4 L21,6 L21,15 L19,17 L10,17 L6,20.5 L6,17 L5,17 L3,15 L3,6 Z"
          fill="#38BDF8"
          fillOpacity="0.15"
        />
        <path
          d="M5,4 L19,4 L21,6 L21,15 L19,17 L10,17 L6,20.5 L6,17 L5,17 L3,15 L3,6 Z"
          stroke="#38BDF8"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="miter"
        />
        <path
          d="M11.5,8 L8.5,10.5 L11.5,13 M9,10.5 L14,10.5 C15.6,10.5 16.5,11.5 16.5,13"
          stroke="#38BDF8"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  if (type === 'reactions') {
    return (
      <svg {...common}>
        <path
          d="M12,20.5 L4,12.5 L4,7.5 L6.5,5 L9.8,5 L12,7.4 L14.2,5 L17.5,5 L20,7.5 L20,12.5 Z"
          fill="#FB7185"
          fillOpacity="0.19"
        />
        <path
          d="M12,20.5 L4,12.5 L4,7.5 L6.5,5 L9.8,5 L12,7.4 L14.2,5 L17.5,5 L20,7.5 L20,12.5 Z"
          stroke="#FB7185"
          strokeWidth="1.9"
          strokeLinejoin="miter"
        />
        <path
          d="M6.2,10.5 L6.2,8.2 L7.8,6.7"
          stroke="#FDA4AF"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    )
  }

  if (type === 'zaps') {
    return (
      <svg {...common}>
        <path
          d="M14.2,2.5 L6,13 L11.5,13 L9.8,21.5 L18,11 L12.5,11 Z"
          fill="#FFD54F"
          stroke="#FF9800"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  if (type === 'reposts') {
    return (
      <svg {...common}>
        <path
          d="M4.5,11.5 L4.5,8 L6.5,6.5 L18.5,6.5 M15.8,3.8 L18.8,6.5 L15.8,9.2"
          stroke="#34D399"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M19.5,12.5 L19.5,16 L17.5,17.5 L5.5,17.5 M8.2,14.8 L5.2,17.5 L8.2,20.2"
          stroke="#34D399"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  if (type === 'mentions') {
    return (
      <svg {...common}>
        <circle cx="12" cy="12" r="6.5" fill="#A78BFA" fillOpacity="0.15" />
        <path
          d="M15.2,12 A3.2,3.2 0 1,1 12,8.8 A3.2,3.2 0 0,1 15.2,12 L15.2,13.8 C15.2,15.3 16.5,16.2 17.8,15.8 C19.5,15.2 20.5,13.6 20.5,11.6 A8.5,8.5 0 1,0 16.2,19.3"
          stroke="#A78BFA"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  if (type === 'quotes') {
    return (
      <svg {...common}>
        <path
          d="M5.5,6.5 L11.5,6.5 L11.5,12 L8.5,16.5 L5.5,16.5 Z"
          fill="#2DD4BF"
          fillOpacity="0.16"
          stroke="#2DD4BF"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <path
          d="M13,6.5 L19,6.5 L19,12 L16,16.5 L13,16.5 Z"
          fill="#2DD4BF"
          fillOpacity="0.16"
          stroke="#2DD4BF"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  // scraps — ember coin stack
  return (
    <svg {...common}>
      <circle cx="12" cy="12" r="8" fill="#E8590C" fillOpacity="0.15" />
      <circle cx="12" cy="12" r="8" stroke="#E8590C" strokeWidth="1.9" />
      <path
        d="M8.5,9.5 L15.5,9.5 M8.5,12 L14.5,12 M8.5,14.5 L15.5,14.5"
        stroke="#E8590C"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <path
        d="M14.5,8.2 L14.5,15.8"
        stroke="#E8590C"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  )
}
