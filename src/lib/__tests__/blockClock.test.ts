import { describe, expect, it, vi } from 'vitest'
import { formatBlockTiles, parseBlockHeight } from '../blockClock'

describe('parseBlockHeight', () => {
  it('accepts a valid 6-digit height', () => {
    expect(parseBlockHeight('928412')).toBe(928412)
  })

  it('accepts a valid 7-digit height', () => {
    expect(parseBlockHeight('1000000')).toBe(1000000)
  })

  it('accepts a valid 8-digit height', () => {
    expect(parseBlockHeight('99999999')).toBe(99999999)
  })

  it('accepts whitespace-trimmed input', () => {
    expect(parseBlockHeight(' 928412\n')).toBe(928412)
    expect(parseBlockHeight('\t1000000 ')).toBe(1000000)
  })

  it('rejects empty strings', () => {
    expect(parseBlockHeight('')).toBeNull()
    expect(parseBlockHeight('   ')).toBeNull()
  })

  it('rejects non-numeric text', () => {
    expect(parseBlockHeight('abc')).toBeNull()
    expect(parseBlockHeight('92841a')).toBeNull()
  })

  it('rejects HTML error pages', () => {
    expect(parseBlockHeight('<html>502</html>')).toBeNull()
  })

  it('rejects JSON wrappers', () => {
    expect(parseBlockHeight('{"height":928412}')).toBeNull()
  })

  it('rejects floats', () => {
    expect(parseBlockHeight('928412.5')).toBeNull()
    expect(parseBlockHeight('928412.')).toBeNull()
  })

  it('rejects negative numbers', () => {
    expect(parseBlockHeight('-928412')).toBeNull()
  })

  it('rejects comma-grouped numbers', () => {
    expect(parseBlockHeight('928,412')).toBeNull()
  })

  it('rejects heights below 100000', () => {
    expect(parseBlockHeight('99999')).toBeNull() // too few digits
    expect(parseBlockHeight('092841')).toBeNull() // leading zero, value < 100000
  })

  it('rejects heights above 99999999', () => {
    expect(parseBlockHeight('999999999')).toBeNull() // 9 digits
    expect(parseBlockHeight('123456789')).toBeNull()
  })
})

describe('formatBlockTiles', () => {
  it('returns 7 blank-padded digit tiles for 6-digit heights (no ₿, no pad zero)', () => {
    const tiles = formatBlockTiles(928412)
    expect(tiles).toEqual([' ', '9', '2', '8', '4', '1', '2'])
    expect(tiles).toHaveLength(7)
    expect(tiles.every((t) => t.length === 1)).toBe(true)
    expect(tiles).not.toContain('₿')
  })

  it('blank-pads 999999 so the rollover to 1000000 changes every tile', () => {
    expect(formatBlockTiles(999999)).toEqual([' ', '9', '9', '9', '9', '9', '9'])
    expect(formatBlockTiles(1000000)).toEqual(['1', '0', '0', '0', '0', '0', '0'])
  })

  it('returns 7 all-digit tiles for 7-digit heights', () => {
    const tiles = formatBlockTiles(1000000)
    expect(tiles).toEqual(['1', '0', '0', '0', '0', '0', '0'])
    expect(tiles).toHaveLength(7)
    expect(tiles.every((t) => t.length === 1)).toBe(true)
  })

  it('slices the last 7 digits for 8-digit heights', () => {
    const tiles = formatBlockTiles(12345678)
    expect(tiles).toEqual(['2', '3', '4', '5', '6', '7', '8'])
    expect(tiles).toHaveLength(7)
    expect(tiles.every((t) => t.length === 1)).toBe(true)
  })

  it('still returns exactly 7 single-char tiles for out-of-contract input', () => {
    expect(formatBlockTiles(-1)).toHaveLength(7)
    expect(formatBlockTiles(NaN)).toHaveLength(7)
  })
})

describe('useSettingsStore showBlockClock', () => {
  it('defaults showBlockClock to true and setShowBlockClock updates state cleanly', async () => {
    vi.resetModules()
    const { useSettingsStore } = await import('../store/useSettingsStore')
    expect(useSettingsStore.getState().showBlockClock).toBe(true)
    useSettingsStore.getState().setShowBlockClock(false)
    expect(useSettingsStore.getState().showBlockClock).toBe(false)
    useSettingsStore.getState().setShowBlockClock(true)
    expect(useSettingsStore.getState().showBlockClock).toBe(true)
  })
})
