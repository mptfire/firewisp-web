import { useEffect, useRef, useState } from 'react'
import { formatBlockTiles, useBlockClock } from '../lib/blockClock'

const TURN_OUT_MS = 200
const TURN_IN_MS = 260
const STAGGER_MS = 45
const REDUCED_HIGHLIGHT_MS = 350

/**
 * BLOCKCLOCK mini-style Bitcoin block height display for the desktop sidebar
 * brand box: 7 matte e-ink style tiles in a dark housing, Fire Wisp palette.
 * Always renders the "Sovereign Nostr" subtitle; the clock appears beneath it
 * once a height is available — zero spinners, zero placeholders, no shift on load.
 * On a new block the changed tiles do a split-flap style turn: fold away with the
 * old digit, snap back with the new one, staggered per tile. Disabled under
 * prefers-reduced-motion (brief highlight only, no rotation).
 */
export function BlockClock({ enabled }: { enabled: boolean }) {
  const { height, previousHeight } = useBlockClock(enabled)
  // Digits currently painted; held back during the "out" phase so the fold
  // carries the OLD digit before the mid-turn swap reveals the new one.
  const [displayed, setDisplayed] = useState<number | null>(null)
  const [turn, setTurn] = useState<{ phase: 'out' | 'in'; changed: number[] } | null>(null)
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([])

  // Clear any pending turn timers on unmount.
  useEffect(
    () => () => {
      for (const t of timersRef.current) clearTimeout(t)
      timersRef.current = []
    },
    [],
  )

  useEffect(() => {
    if (height === null) return
    if (previousHeight === null || height <= previousHeight) {
      // First paint (or a same-height repoll): no turn, just paint.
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
      // No rotation: show the new digits with a brief warm highlight.
      setDisplayed(height)
      setTurn({ phase: 'in', changed })
      timersRef.current.push(setTimeout(() => setTurn(null), REDUCED_HIGHLIGHT_MS))
      return
    }
    setDisplayed(previousHeight) // fold away carrying the old digits
    setTurn({ phase: 'out', changed })
    timersRef.current.push(
      setTimeout(() => {
        // All tiles are edge-on (invisible) by now: swap digits, flip back in.
        setDisplayed(height)
        setTurn({ phase: 'in', changed })
      }, TURN_OUT_MS + lastDelay),
    )
    timersRef.current.push(
      setTimeout(() => setTurn(null), TURN_OUT_MS + 2 * lastDelay + TURN_IN_MS + 80),
    )
  }, [height, previousHeight])

  if (!enabled || height === null) {
    return <div className="text-[11px] text-[#9a9890]">Sovereign Nostr</div>
  }

  const shown = displayed ?? height
  const tiles = formatBlockTiles(shown)
  return (
    <>
      <div className="text-[11px] text-[#9a9890]">Sovereign Nostr</div>
      <div
        role="status"
        aria-label={`Bitcoin block height ${height.toLocaleString('en-US')}`}
        title={`Bitcoin block ${height.toLocaleString('en-US')}`}
        className="inline-flex items-center gap-[2px] py-[1px] px-[2px] mt-[2px] rounded-[5px] bg-[#0b0b0e] border border-[#232530] shadow-[inset_0_1px_0_rgba(255,255,255,0.03)] [perspective:140px]"
      >
        {tiles.map((ch, i) => {
          const isBtcTile = ch === '₿'
          const ord = turn ? turn.changed.indexOf(i) : -1
          const isTurning = turn !== null && ord >= 0
          const delayMs = isTurning ? ord * STAGGER_MS : 0
          const tileClass = [
            'w-[17px] h-[18px] rounded-[2.5px] flex items-center justify-center font-mono font-bold text-[11px] leading-none tabular-nums select-none relative overflow-hidden',
            'shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]',
            '[backface-visibility:hidden] [transform-origin:50%_50%]',
            isBtcTile
              ? 'bg-[#1b1713] border border-[#e8590c]/35 text-[#f59f00]'
              : 'bg-[#16171f] border border-[#2a2c38]/85 text-[#f4f1ea] group-hover:text-[#ffd43b] transition-colors',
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
              className={tileClass}
              style={delayMs > 0 ? { animationDelay: `${delayMs}ms` } : undefined}
            >
              {ch}
            </span>
          )
        })}
      </div>
    </>
  )
}
