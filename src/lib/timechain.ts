export const HALVING_INTERVAL = 210_000
export const DIFFICULTY_INTERVAL = 2_016
export const AVG_BLOCK_MS = 10 * 60 * 1000
export const INITIAL_SUBSIDY_SATS = 5_000_000_000n
export const MAX_SUPPLY_BTC = 21_000_000

const UTC_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const

export interface UpcomingHalving {
  number: number
  epochRoman: string
  height: number
  subsidyBtc: string
  estDate: string
}

export interface TimechainMetrics {
  height: number
  epochIndex: number
  epochNumber: number
  epochRoman: string
  blocksIntoHalving: number
  blocksToHalving: number
  halvingProgress: number
  nextHalvingHeight: number
  estHalvingLabel: string
  blocksIntoDifficulty: number
  blocksToAdjust: number
  difficultyProgress: number
  adjustDays: number
  subsidyBtc: string
  nextSubsidyBtc: string
  supplyMinedBtc: number
  issuedPercent: number
  upcomingHalvings: UpcomingHalving[]
}

/**
 * Converts a positive integer (1..39) to a Roman numeral for Bitcoin Epoch labels.
 */
export function toRomanNumeral(n: number): string {
  if (!Number.isInteger(n) || n < 1) return 'I'
  const numerals: Array<[number, string]> = [
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ]
  let rem = Math.min(n, 39)
  let out = ''
  for (const [val, sym] of numerals) {
    while (rem >= val) {
      out += sym
      rem -= val
    }
  }
  return out
}

/**
 * Returns the block subsidy in satoshis for a 0-based Bitcoin halving epoch.
 */
export function subsidySatsForEpoch(epochIndex: number): bigint {
  if (!Number.isInteger(epochIndex) || epochIndex < 0) return INITIAL_SUBSIDY_SATS
  if (epochIndex >= 33) return 0n
  return INITIAL_SUBSIDY_SATS >> BigInt(epochIndex)
}

/**
 * Formats a satoshi block subsidy into a clean BTC decimal string without trailing zeroes.
 */
export function formatBtcSubsidy(sats: bigint): string {
  if (sats <= 0n) return '0'
  const whole = sats / 100_000_000n
  const frac = sats % 100_000_000n
  if (frac === 0n) return String(whole)
  const fracStr = String(frac).padStart(8, '0').replace(/0+$/, '')
  return `${whole}.${fracStr}`
}

/**
 * Formats a UTC millisecond timestamp as `MMM YYYY` (e.g. `Apr 2028`).
 */
export function formatEstMonthYear(timestampMs: number): string {
  const d = new Date(timestampMs)
  if (!Number.isFinite(d.getTime())) return '—'
  return `${UTC_MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

/**
 * Computes deterministic Bitcoin halving, difficulty, supply, and halving-calendar
 * metrics strictly from a single block height integer (zero external APIs).
 */
export function computeTimechainMetrics(
  height: number,
  nowMs = Date.now(),
): TimechainMetrics {
  const safeHeight = Number.isSafeInteger(height) && height >= 0 ? height : 0
  const epochIndex = Math.floor(safeHeight / HALVING_INTERVAL)
  const epochNumber = epochIndex + 1
  const epochRoman = toRomanNumeral(epochNumber)

  const blocksIntoHalving = safeHeight % HALVING_INTERVAL
  const blocksToHalving = HALVING_INTERVAL - blocksIntoHalving
  const halvingProgress = blocksIntoHalving / HALVING_INTERVAL
  const nextHalvingHeight = (epochIndex + 1) * HALVING_INTERVAL
  const estHalvingLabel = formatEstMonthYear(nowMs + blocksToHalving * AVG_BLOCK_MS)

  const blocksIntoDifficulty = safeHeight % DIFFICULTY_INTERVAL
  const blocksToAdjust = DIFFICULTY_INTERVAL - blocksIntoDifficulty
  const difficultyProgress = blocksIntoDifficulty / DIFFICULTY_INTERVAL
  const adjustDays = (blocksToAdjust * 10) / 1440

  const subsidySats = subsidySatsForEpoch(epochIndex)
  const nextSubsidySats = subsidySatsForEpoch(epochIndex + 1)

  let supplyMinedSats = 0n
  const clampedEpoch = Math.min(epochIndex, 33)
  for (let e = 0; e < clampedEpoch; e++) {
    supplyMinedSats += BigInt(HALVING_INTERVAL) * subsidySatsForEpoch(e)
  }
  supplyMinedSats += BigInt(blocksIntoHalving) * subsidySats

  const supplyMinedBtc = Number(supplyMinedSats) / 100_000_000
  const issuedPercent = (supplyMinedBtc / MAX_SUPPLY_BTC) * 100

  const upcomingHalvings: UpcomingHalving[] = [1, 2, 3].map((offset) => {
    const targetNumber = epochIndex + offset
    const targetHeight = targetNumber * HALVING_INTERVAL
    const remainingBlocks = targetHeight - safeHeight
    return {
      number: targetNumber,
      epochRoman: toRomanNumeral(targetNumber + 1),
      height: targetHeight,
      subsidyBtc: formatBtcSubsidy(subsidySatsForEpoch(targetNumber)),
      estDate: formatEstMonthYear(nowMs + remainingBlocks * AVG_BLOCK_MS),
    }
  })

  return {
    height: safeHeight,
    epochIndex,
    epochNumber,
    epochRoman,
    blocksIntoHalving,
    blocksToHalving,
    halvingProgress,
    nextHalvingHeight,
    estHalvingLabel,
    blocksIntoDifficulty,
    blocksToAdjust,
    difficultyProgress,
    adjustDays,
    subsidyBtc: formatBtcSubsidy(subsidySats),
    nextSubsidyBtc: formatBtcSubsidy(nextSubsidySats),
    supplyMinedBtc,
    issuedPercent,
    upcomingHalvings,
  }
}

/**
 * Computes a point along a circle starting at 12 o'clock and moving clockwise.
 */
export function clockArcPoint(
  center: number,
  radius: number,
  fraction: number,
): { x: number; y: number } {
  const angle = fraction * 2 * Math.PI - Math.PI / 2
  return {
    x: center + radius * Math.cos(angle),
    y: center + radius * Math.sin(angle),
  }
}

/**
 * Builds a non-degenerate clockwise SVG arc path starting at 12 o'clock.
 */
export function describeClockArc(
  center: number,
  radius: number,
  progress: number,
): { d: string; endX: number; endY: number } {
  const clamped = Number.isFinite(progress)
    ? Math.min(Math.max(progress, 0.002), 0.9999)
    : 0.002
  const end = clockArcPoint(center, radius, clamped)
  const largeArcFlag = clamped > 0.5 ? 1 : 0
  const d = `M ${center} ${center - radius} A ${radius} ${radius} 0 ${largeArcFlag} 1 ${end.x.toFixed(3)} ${end.y.toFixed(3)}`
  return { d, endX: end.x, endY: end.y }
}
