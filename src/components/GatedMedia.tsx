import { useEffect, useState, type ReactNode } from 'react'
import { Eye, Image as ImageIcon, Play, Volume2 } from 'lucide-react'
import { useSettingsStore } from '../lib/store/useSettingsStore'

function getHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname || 'external host'
  } catch {
    return 'external host'
  }
}

export interface GatedMediaProps {
  url: string
  kind: 'image' | 'video' | 'audio'
  allowAutoLoad?: boolean
  compact?: boolean
  variant?: 'inline' | 'tile'
  className?: string
  children: ReactNode
}

/**
 * Prevents mounting remote <img>/<video>/<audio> elements when Privacy Mode or Data Saver
 * is active until the user explicitly clicks to reveal, stopping third-party IP leakage.
 */
export function GatedMedia({
  url,
  kind,
  allowAutoLoad,
  compact = false,
  variant = 'inline',
  className = '',
  children,
}: GatedMediaProps) {
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const shouldGate =
    allowAutoLoad !== undefined ? !allowAutoLoad : !inlineMediaPlayback || mobileDataSaving

  const [revealed, setRevealed] = useState(false)

  useEffect(() => {
    setRevealed(false)
  }, [url])

  if (!shouldGate || revealed) {
    return <>{children}</>
  }

  const host = getHost(url)
  const Icon = kind === 'video' ? Play : kind === 'audio' ? Volume2 : ImageIcon
  const actionLabel = `Load ${kind}`

  if (variant === 'tile') {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setRevealed(true)
        }}
        title={`${actionLabel} from ${host} (reveals IP)`}
        aria-label={`${actionLabel} from ${host}`}
        className={`w-full h-full flex flex-col items-center justify-center gap-1.5 p-2 text-center bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text transition cursor-pointer ${className}`}
      >
        <Icon className="w-5 h-5 text-fw-accent-text shrink-0" />
        <span className="text-[11px] font-semibold text-fw-text">{actionLabel}</span>
        <span className="text-[10px] text-fw-muted truncate max-w-full">{host}</span>
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        setRevealed(true)
      }}
      title={`${actionLabel} from ${host} (reveals IP)`}
      aria-label={`${actionLabel} from ${host}`}
      className={`w-full rounded-lg bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-left flex items-center gap-1.5 text-fw-text-secondary hover:text-fw-text transition cursor-pointer ${
        compact ? 'px-2 py-1 text-[10px]' : 'mt-1.5 px-2.5 py-2 text-[11px]'
      } ${className}`}
    >
      <Eye className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
      <span className="truncate">
        {actionLabel} ({host} — reveals IP)
      </span>
    </button>
  )
}
