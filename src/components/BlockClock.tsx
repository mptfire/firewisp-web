import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import { formatBlockTiles, useBlockClock } from '../lib/blockClock'

const TimechainHoverWheel = lazy(() =>
  import('./TimechainHoverWheel').then((m) => ({ default: m.TimechainHoverWheel })),
)

const TURN_OUT_MS = 200
const TURN_IN_MS = 260
const STAGGER_MS = 45
const REDUCED_HIGHLIGHT_MS = 350
const HOVER_OPEN_DELAY_MS = 120
const HOVER_CLOSE_DELAY_MS = 160

/**
 * BLOCKCLOCK mini-style Bitcoin block height display for the desktop sidebar
 * brand box: 7 matte e-ink style tiles in a dark housing, Fire Wisp palette.
 * Hovering or clicking opens the deterministic Timechain Calendar consensus wheel.
 */
export function BlockClock({ enabled }: { enabled: boolean }) {
  const { height, previousHeight } = useBlockClock(enabled)
  const [displayed, setDisplayed] = useState<number | null>(null)
  const [turn, setTurn] = useState<{ phase: 'out' | 'in'; changed: number[] } | null>(null)
  const [wheelOpen, setWheelOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null)

  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLElement | null>(null)

  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const openWheel = useCallback(() => {
    clearHoverTimers()
    if (triggerRef.current) {
      setAnchorRect(triggerRef.current.getBoundingClientRect())
    }
    setWheelOpen(true)
  }, [clearHoverTimers])

  const closeWheel = useCallback(() => {
    clearHoverTimers()
    setPinned(false)
    setWheelOpen(false)
  }, [clearHoverTimers])

  // Clear pending animation & hover timers on unmount.
  useEffect(
    () => () => {
      for (const t of timersRef.current) clearTimeout(t)
      timersRef.current = []
      clearHoverTimers()
    },
    [clearHoverTimers],
  )

  // Close wheel cleanly if BlockClock disables.
  useEffect(() => {
    if (!enabled) closeWheel()
  }, [enabled, closeWheel])

  // Dismiss wheel on outside pointerdown, Escape, or unpinned scroll/resize.
  useEffect(() => {
    if (!wheelOpen) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return
      }
      closeWheel()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (popoverRef.current?.contains(document.activeElement)) {
        triggerRef.current?.focus()
      }
      closeWheel()
    }
    const onScrollOrResize = () => {
      if (triggerRef.current && pinned) {
        setAnchorRect(triggerRef.current.getBoundingClientRect())
      } else {
        closeWheel()
      }
    }

    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScrollOrResize, { passive: true })
    window.addEventListener('resize', onScrollOrResize)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScrollOrResize)
      window.removeEventListener('resize', onScrollOrResize)
    }
  }, [wheelOpen, pinned, closeWheel])

  useEffect(() => {
    if (height === null) return
    if (previousHeight === null || height <= previousHeight) {
      setDisplayed(height)
      return
    }
    const before = formatBlockTiles(previousHeight)
    const after = formatBlockTiles(height)
    const changed: number[] = []
    for (let i = 0; i < after.length; i++) {
      if (before[i] !== after[i]) changed.push(i)
    }
    if (changed.length === 0) {
      setDisplayed(height)
      return
    }
    for (const t of timersRef.current) clearTimeout(t)
    timersRef.current = []
    const lastDelay = STAGGER_MS * (changed.length - 1)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setDisplayed(height)
      setTurn({ phase: 'in', changed })
      timersRef.current.push(setTimeout(() => setTurn(null), REDUCED_HIGHLIGHT_MS))
      return
    }
    setDisplayed(previousHeight)
    setTurn({ phase: 'out', changed })
    timersRef.current.push(
      setTimeout(() => {
        setDisplayed(height)
        setTurn({ phase: 'in', changed })
      }, TURN_OUT_MS + lastDelay),
    )
    timersRef.current.push(
      setTimeout(() => setTurn(null), TURN_OUT_MS + 2 * lastDelay + TURN_IN_MS + 80),
    )
  }, [height, previousHeight])

  if (!enabled || height === null) {
    return <div className="text-[11px] text-fw-muted">Sovereign Nostr</div>
  }

  const shown = displayed ?? height
  const tiles = formatBlockTiles(shown)

  const scheduleHoverOpen = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
      openWheel()
      return
    }
    if (wheelOpen || openTimerRef.current) return
    openTimerRef.current = setTimeout(() => {
      openTimerRef.current = null
      openWheel()
    }, HOVER_OPEN_DELAY_MS)
  }

  const scheduleHoverClose = (pointerType: string) => {
    if (pointerType === 'touch') return
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null
      if (!pinned && !popoverRef.current?.contains(document.activeElement)) {
        setWheelOpen(false)
      }
    }, HOVER_CLOSE_DELAY_MS)
  }

  return (
    <>
      <div className="text-[11px] text-fw-muted">Sovereign Nostr</div>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Bitcoin block height ${height.toLocaleString('en-US')}. Hover or click for consensus clock.`}
        aria-controls="consensus-clock"
        aria-expanded={wheelOpen}
        aria-pressed={pinned}
        title={`Bitcoin block ${height.toLocaleString('en-US')} — click to pin consensus wheel`}
        onPointerEnter={(e) => {
          if (e.pointerType !== 'touch') scheduleHoverOpen()
        }}
        onPointerLeave={(e) => scheduleHoverClose(e.pointerType)}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          clearHoverTimers()
          if (pinned) {
            closeWheel()
          } else {
            if (triggerRef.current) {
              setAnchorRect(triggerRef.current.getBoundingClientRect())
            }
            setPinned(true)
            setWheelOpen(true)
          }
        }}
        className={`inline-flex items-center gap-[2px] py-[1px] px-[2px] mt-[2px] rounded-[5px] bg-fw-surface-0 border shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] [perspective:140px] transition-colors cursor-pointer ${
          wheelOpen
            ? 'border-fw-primary'
            : 'border-fw-outline-variant hover:border-fw-primary'
        }`}
      >
        {tiles.map((ch, i) => {
          const ord = turn ? turn.changed.indexOf(i) : -1
          const isTurning = turn !== null && ord >= 0
          const delayMs = isTurning ? ord * STAGGER_MS : 0
          const tileClass = [
            'w-[17px] h-[18px] rounded-[2.5px] flex items-center justify-center font-mono font-bold text-[11px] leading-none tabular-nums select-none relative overflow-hidden',
            'shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]',
            '[backface-visibility:hidden] [transform-origin:50%_50%]',
            'bg-fw-surface-1 border border-fw-outline-variant/85 text-fw-text group-hover:text-fw-accent-text transition-colors',
            i === 4 ? 'ml-[1.5px]' : '',
            isTurning ? 'fw-tile-turning' : '',
            isTurning && turn.phase === 'out' ? 'fw-tile-turn-out' : '',
            isTurning && turn.phase === 'in' ? 'fw-tile-turn-in' : '',
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <span
              key={i}
              aria-hidden="true"
              className={tileClass}
              style={delayMs > 0 ? { animationDelay: `${delayMs}ms` } : undefined}
            >
              {ch}
            </span>
          )
        })}
      </button>

      {wheelOpen && anchorRect && (
        <Suspense fallback={null}>
          <TimechainHoverWheel
            ref={popoverRef}
            height={height}
            anchorRect={anchorRect}
            onPointerEnter={() => {
              if (closeTimerRef.current) {
                clearTimeout(closeTimerRef.current)
                closeTimerRef.current = null
              }
            }}
            onPointerLeave={(e) => scheduleHoverClose(e.pointerType)}
          />
        </Suspense>
      )}
    </>
  )
}
