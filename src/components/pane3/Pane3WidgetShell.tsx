import type { ReactNode } from 'react'
import { X } from 'lucide-react'

interface Pane3WidgetShellProps {
  title: string
  icon?: ReactNode
  actions?: ReactNode
  onHide?: () => void
  testId?: string
  children: ReactNode
}

/**
 * Standardized Pane 3 widget container — one shared card border, surface, header
 * typography, padding and hide affordance across every right-rail widget.
 */
export function Pane3WidgetShell({
  title,
  icon,
  actions,
  onHide,
  testId,
  children,
}: Pane3WidgetShellProps) {
  return (
    <section
      data-testid={testId}
      aria-label={title}
      className="rounded-xl border border-fw-outline-variant bg-fw-surface-1 overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 pt-3 pb-2.5">
        <h3 className="text-xs font-bold text-fw-text flex items-center gap-1.5 min-w-0 truncate">
          {icon}
          <span className="truncate">{title}</span>
        </h3>
        {(actions || onHide) && (
          <div className="flex items-center gap-1.5 shrink-0">
            {actions}
            {onHide && (
              <button
                type="button"
                onClick={onHide}
                aria-label={`Hide ${title} widget`}
                title={`Hide ${title}`}
                className="p-0.5 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 rounded transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
      <div className="px-3.5 pb-3.5">{children}</div>
    </section>
  )
}
