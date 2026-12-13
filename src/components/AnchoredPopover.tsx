import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

export interface AnchoredPopoverProps {
  isOpen: boolean
  anchorRef?: React.RefObject<HTMLElement | null>
  onClose: () => void
  preferredPlacement?: 'top' | 'bottom'
  align?: 'left' | 'right' | 'center'
  role?: 'dialog' | 'menu'
  ariaLabel?: string
  className?: string
  gap?: number
  margin?: number
  restoreFocusOnEscape?: boolean
  children: React.ReactNode
}

interface PopoverCoords {
  top: number
  left: number
  maxHeight: number
  placement: 'top' | 'bottom'
  ready: boolean
}

export const AnchoredPopover: React.FC<AnchoredPopoverProps> = ({
  isOpen,
  anchorRef,
  onClose,
  preferredPlacement = 'top',
  align = 'left',
  role = 'dialog',
  ariaLabel,
  className = '',
  gap = 6,
  margin = 8,
  restoreFocusOnEscape = true,
  children,
}) => {
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const [coords, setCoords] = useState<PopoverCoords>({
    top: 0,
    left: 0,
    maxHeight: 420,
    placement: preferredPlacement,
    ready: false,
  })

  const updatePosition = useCallback(() => {
    if (typeof window === 'undefined') return
    const popoverEl = popoverRef.current
    const anchorEl = anchorRef?.current
    const vw = window.innerWidth
    const vh = window.innerHeight
    const popW = popoverEl?.offsetWidth || 316
    const popH = popoverEl?.offsetHeight || 320

    if (!anchorEl) {
      setCoords({
        top: Math.max(margin, Math.round((vh - popH) / 2)),
        left: Math.max(margin, Math.round((vw - popW) / 2)),
        maxHeight: Math.max(180, vh - margin * 2),
        placement: preferredPlacement,
        ready: true,
      })
      return
    }

    const rect = anchorEl.getBoundingClientRect()
    const spaceAbove = Math.max(0, rect.top - margin - gap)
    const spaceBelow = Math.max(0, vh - rect.bottom - margin - gap)

    const placement: 'top' | 'bottom' =
      preferredPlacement === 'top'
        ? spaceAbove >= popH || spaceAbove >= spaceBelow
          ? 'top'
          : 'bottom'
        : spaceBelow >= popH || spaceBelow >= spaceAbove
          ? 'bottom'
          : 'top'

    const availableSpace = placement === 'top' ? spaceAbove : spaceBelow
    const maxHeight = Math.max(160, Math.floor(Math.min(vh - margin * 2, availableSpace)))
    const renderedH = Math.min(popH, maxHeight)

    let top =
      placement === 'top' ? rect.top - gap - renderedH : rect.bottom + gap
    top = Math.max(margin, Math.min(top, vh - renderedH - margin))

    let left = rect.left
    if (align === 'right') {
      left = rect.right - popW
    } else if (align === 'center') {
      left = rect.left + rect.width / 2 - popW / 2
    }
    left = Math.max(margin, Math.min(left, vw - popW - margin))

    setCoords({
      top: Math.round(top),
      left: Math.round(left),
      maxHeight,
      placement,
      ready: true,
    })
  }, [align, anchorRef, gap, margin, preferredPlacement])

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords((prev) => (prev.ready ? { ...prev, ready: false } : prev))
      return
    }
    updatePosition()
    const raf = requestAnimationFrame(updatePosition)
    return () => cancelAnimationFrame(raf)
  }, [isOpen, updatePosition])

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return

    const onViewportChange = () => updatePosition()
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver === 'function' && popoverRef.current) {
      resizeObserver = new ResizeObserver(onViewportChange)
      resizeObserver.observe(popoverRef.current)
    }

    return () => {
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
      resizeObserver?.disconnect()
    }
  }, [isOpen, updatePosition])

  useEffect(() => {
    if (!isOpen) return

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (popoverRef.current?.contains(target)) return
      if (anchorRef?.current?.contains(target)) return
      onClose()
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
        if (restoreFocusOnEscape) {
          requestAnimationFrame(() => anchorRef?.current?.focus())
        }
      }
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [anchorRef, isOpen, onClose, restoreFocusOnEscape])

  if (!isOpen || typeof document === 'undefined') return null

  return createPortal(
    <div
      ref={popoverRef}
      role={role}
      aria-label={ariaLabel}
      data-placement={coords.placement}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        maxHeight: `${coords.maxHeight}px`,
        visibility: coords.ready ? 'visible' : 'hidden',
      }}
      className={`z-[70] flex flex-col overflow-hidden ${className}`}
    >
      {children}
    </div>,
    document.body,
  )
}
