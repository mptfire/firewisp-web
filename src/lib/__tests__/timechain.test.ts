import { describe, expect, it } from 'vitest'
import {
  computeTimechainMetrics,
  describeClockArc,
  formatBtcSubsidy,
  subsidySatsForEpoch,
  toRomanNumeral,
} from '../timechain'

describe('timechain consensus math', () => {
  it('computes exact metrics at block 978,344', () => {
    const fixedNow = Date.UTC(2026, 11, 1, 15, 0, 0)
    const m = computeTimechainMetrics(978_344, fixedNow)

    expect(m.height).toBe(978_344)
    expect(m.epochIndex).toBe(4)
    expect(m.epochNumber).toBe(5)
    expect(m.epochRoman).toBe('V')
    expect(m.blocksIntoHalving).toBe(138_344)
    expect(m.blocksToHalving).toBe(71_656)
    expect(m.halvingProgress).toBeCloseTo(138_344 / 210_000, 6)
    expect(m.blocksToAdjust).toBe(1_432)
    expect(m.difficultyProgress).toBeCloseTo(584 / 2_016, 6)
    expect(m.adjustDays).toBeCloseTo(9.944, 2)
    expect(m.subsidyBtc).toBe('3.125')
    expect(m.nextSubsidyBtc).toBe('1.5625')
    expect(m.supplyMinedBtc).toBe(20_119_825)
    expect(m.issuedPercent).toBeCloseTo(95.8087, 3)
    expect(m.upcomingHalvings.map((h) => h.height)).toEqual([
      1_050_000,
      1_260_000,
      1_470_000,
    ])
    expect(m.upcomingHalvings.map((h) => h.subsidyBtc)).toEqual([
      '1.5625',
      '0.78125',
      '0.390625',
    ])
  })

  it('handles exact halving boundary at 1,050,000', () => {
    const m = computeTimechainMetrics(1_050_000, Date.UTC(2028, 3, 15, 0, 0, 0))
    expect(m.epochIndex).toBe(5)
    expect(m.epochNumber).toBe(6)
    expect(m.epochRoman).toBe('VI')
    expect(m.blocksIntoHalving).toBe(0)
    expect(m.blocksToHalving).toBe(210_000)
    expect(m.subsidyBtc).toBe('1.5625')
    expect(m.nextSubsidyBtc).toBe('0.78125')
  })

  it('formats Roman numerals and subsidies cleanly', () => {
    expect(toRomanNumeral(1)).toBe('I')
    expect(toRomanNumeral(4)).toBe('IV')
    expect(toRomanNumeral(5)).toBe('V')
    expect(toRomanNumeral(6)).toBe('VI')
    expect(formatBtcSubsidy(subsidySatsForEpoch(0))).toBe('50')
    expect(formatBtcSubsidy(subsidySatsForEpoch(4))).toBe('3.125')
    expect(formatBtcSubsidy(subsidySatsForEpoch(33))).toBe('0')
  })

  it('describes non-degenerate SVG arcs across 0, 0.5, 0.659, and 1', () => {
    for (const p of [0, 0.5, 0.659, 1]) {
      const res = describeClockArc(110, 91, p)
      expect(res.d).toMatch(/^M 110 19 A 91 91 0 [01] 1 /)
      expect(Number.isFinite(res.endX)).toBe(true)
      expect(Number.isFinite(res.endY)).toBe(true)
    }
    expect(describeClockArc(110, 91, 0.659).d).toContain(' 0 1 1 ')
    expect(describeClockArc(110, 91, 0.29).d).toContain(' 0 0 1 ')
  })
})
