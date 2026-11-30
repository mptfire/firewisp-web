import { useEffect, useRef, useState } from 'react'
import { formatBlockTiles, useBlockClock } from '../lib/blockClock'

const TICK_MS = 1100

/**
 * BLOCKCLOCK mini-style Bitcoin block height display for the desktop sidebar
 * brand box: 7 matte e-ink style tiles in a dark housing, Fire Wisp palette.
 * Renders the plain "Sovereign Nostr" subtitle until a height is available —
 * zero spinners, zero placeholders, zero layout shift.
 */
export function BlockClock({ enabled }: { enabled: boolean }) {
  const { height, previousHeight } = useBlockClock(enabled)
  const [tickingTiles, setTickingTiles] = useState<ReadonlySet<number>>(() => new Set<number>())
  const tickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Highlight only the tiles whose character changed when a new block lands.
  useEffect(() => {
    if (height === null || previousHeight === null || height <= previousHeight) return
    const prevTiles = formatBlockTiles(previousHeight)
    const nextTiles = formatBlockTiles(height)
    const changed = new Set<number>()
    for (let i = 0; i < nextTiles.length; i++) {
      if (prevTiles[i] !== nextTiles[i]) changed.add(i)
    }
    if (changed.size === 0) return
    setTickingTiles(changed)
    if (tickTimerRef.current !== null) clearTimeout(tickTimerRef.current)
    tickTimerRef.current = setTimeout(() => {
      tickTimerRef.current = null
      setTickingTiles(new Set<number>())
    }, TICK_MS)
  }, [height, previousHeight])

  // Clear any pending tick timer on unmount.
  useEffect(
    () => () => {
      if (tickTimerRef.current !== null) {
        clearTimeout(tickTimerRef.current)
        tickTimerRef.current = null
      }
    },
    [],
  )

  if (!enabled || height === null) {
    return <div className="text-[11px] text-[#9a9890]">Sovereign Nostr</div>
  }

  const tiles = formatBlockTiles(height)
  return (
    <div
      role="status"
      aria-label={`Bitcoin block height ${height.toLocaleString('en-US')}`}
      title={`Bitcoin block ${height.toLocaleString('en-US')}`}
      className="inline-flex items-center gap-[2px] py-[1px] px-[2px] mt-[2px] rounded-[5px] bg-[#0b0b0e] border border-[#232530] shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]"
    >
      {tiles.map((ch, i) => {
        const isBtcTile = ch === '₿'
        const isTicking = tickingTiles.has(i)
        const tileClass = [
          'w-[17px] h-[18px] rounded-[2.5px] flex items-center justify-center font-mono font-bold text-[11px] leading-none tabular-nums select-none relative overflow-hidden',
          'shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]',
          isBtcTile
            ? 'bg-[#1b1713] border border-[#e8590c]/35 text-[#f59f00]'
            : 'bg-[#16171f] border border-[#2a2c38]/85 text-[#f4f1ea] group-hover:text-[#ffd43b] transition-colors',
          i === 4 ? 'ml-[1.5px]' : '',
          isTicking ? 'fw-block-tile-tick' : '',
        ]
          .filter(Boolean)
          .join(' ')
        return (
          <span key={i} className={tileClass}>
            {ch}
          </span>
        )
      })}
    </div>
  )
}
