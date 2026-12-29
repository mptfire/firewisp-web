import type { ComponentType, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export type SettingsGroupAccent = 'interface' | 'network' | 'safety' | 'apps'

interface SettingsSectionProps {
  id: string
  title: string
  icon: ComponentType<{ className?: string }>
  accent?: SettingsGroupAccent
  badge?: ReactNode
  isOpen: boolean
  onToggle: (id: string) => void
  children: ReactNode
}

const ACCENT_STYLES: Record<
  SettingsGroupAccent,
  { section: string; iconWrap: string }
> = {
  interface: {
    section: 'border-l-2 border-l-fw-primary/70',
    iconWrap: 'bg-fw-primary/15 text-fw-accent-text',
  },
  network: {
    section: 'border-l-2 border-l-sky-500/70',
    iconWrap: 'bg-sky-500/15 text-sky-800 dark:text-sky-400',
  },
  safety: {
    section: 'border-l-2 border-l-emerald-500/70',
    iconWrap: 'bg-emerald-500/15 text-fw-success-text',
  },
  apps: {
    section: 'border-l-2 border-l-violet-500/70',
    iconWrap: 'bg-violet-500/15 text-violet-800 dark:text-violet-400',
  },
}

/** Shared collapsible accordion section for SettingsPage. */
export function SettingsSection({
  id,
  title,
  icon: Icon,
  accent,
  badge,
  isOpen,
  onToggle,
  children,
}: SettingsSectionProps) {
  const accentStyle = accent ? ACCENT_STYLES[accent] : null
  return (
    <section className={`px-4 ${accentStyle ? accentStyle.section : ''}`}>
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={`settings-panel-${id}`}
        onClick={() => onToggle(id)}
        className="w-full py-3.5 flex items-center justify-between gap-3 text-left group cursor-pointer"
      >
        <span
          data-fw-section-title=""
          className="font-semibold text-sm flex items-center gap-2 text-fw-text group-hover:text-fw-accent-text transition min-w-0"
        >
          <span
            className={
              accentStyle
                ? `p-1.5 rounded-lg shrink-0 inline-flex items-center justify-center ${accentStyle.iconWrap}`
                : 'text-fw-accent-text shrink-0 inline-flex items-center justify-center'
            }
          >
            <Icon className={accentStyle ? 'w-3.5 h-3.5' : 'w-4 h-4'} />
          </span>
          <span className="truncate">{title}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          {badge}
          <ChevronDown
            className={`w-4 h-4 text-fw-muted transition-transform duration-200 ${
              isOpen ? 'rotate-180 text-fw-accent-text' : 'group-hover:text-fw-text'
            }`}
          />
        </span>
      </button>
      {isOpen && (
        <div id={`settings-panel-${id}`} className="pb-4 space-y-3">
          {children}
        </div>
      )}
    </section>
  )
}
