import { useEffect, useRef } from 'react'

export interface ContextMenuItem {
  id: string
  label: string
  icon?: React.ReactNode
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

export interface ContextMenuState {
  x: number
  y: number
  title?: string
  items: ContextMenuItem[]
}

/**
 * Viewport-clamped borderless right-click context menu for /chat conversations and messages.
 */
export function ChatContextMenu({
  menu,
  onClose,
}: {
  menu: ContextMenuState | null
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!menu) return
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose()
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const onScroll = () => onClose()
    document.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [menu, onClose])

  if (!menu) return null

  const clampedX =
    typeof window !== 'undefined' ? Math.min(menu.x, Math.max(8, window.innerWidth - 224)) : menu.x
  const clampedY =
    typeof window !== 'undefined'
      ? Math.min(menu.y, Math.max(8, window.innerHeight - menu.items.length * 36 - 48))
      : menu.y

  return (
    <div
      ref={ref}
      role="menu"
      style={{ left: clampedX, top: clampedY }}
      className="fixed z-50 w-52 rounded-xl bg-fw-surface-2/95 backdrop-blur-md shadow-2xl shadow-black/50 py-1.5 text-xs"
    >
      {menu.title && (
        <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-fw-muted truncate">
          {menu.title}
        </div>
      )}
      {menu.items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            onClose()
            item.onSelect()
          }}
          className={`w-full px-3 py-1.5 text-left flex items-center gap-2 transition cursor-pointer disabled:opacity-40 ${
            item.danger
              ? 'text-fw-error-text hover:bg-red-500/15'
              : 'text-fw-text hover:bg-fw-surface-3'
          }`}
        >
          {item.icon && <span className="shrink-0 opacity-80">{item.icon}</span>}
          <span className="truncate">{item.label}</span>
        </button>
      ))}
    </div>
  )
}
