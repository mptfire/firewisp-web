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
        <span className="font-semibold text-sm flex items-center gap-2 text-white group-hover:text-[#ffd43b] transition min-w-0">
          <Icon className="w-4 h-4 text-[#f59f00] shrink-0" />
          <span className="truncate">{title}</span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          {badge}
          <ChevronDown
            className={`w-4 h-4 text-[#8c8a82] transition-transform duration-200 ${
              isOpen ? 'rotate-180 text-[#f59f00]' : 'group-hover:text-white'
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
