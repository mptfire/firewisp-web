import type { ComponentType, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

interface SettingsSectionProps {
  id: string
  title: string
  icon: ComponentType<{ className?: string }>
  badge?: ReactNode
  isOpen: boolean
  onToggle: (id: string) => void
  children: ReactNode
}

/** Shared collapsible accordion section for SettingsPage. */
export function SettingsSection({
  id,
  title,
  icon: Icon,
  badge,
  isOpen,
  onToggle,
  children,
}: SettingsSectionProps) {
  return (
    <section className="px-4">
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
          <Icon className="w-4 h-4 text-fw-accent-text shrink-0" />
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
