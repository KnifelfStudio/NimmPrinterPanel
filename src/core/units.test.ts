import { describe, expect, it } from 'vitest'
import { DOTS_PER_MM, dotsToMm, dotsToPt, labelSizeDots, mmToDots, ptToDots, snapDot } from './units'
import type { Doc } from '../model/types'

const label = (orientation: 'h' | 'v'): Doc['label'] => ({
  widthMm: 14, lengthMm: 30, material: 'clear', orientation, density: 2, mirror: false,
})

describe('units', () => {
  it('converts mm <-> dots at 8 dots/mm', () => {
    expect(DOTS_PER_MM).toBe(8)
    expect(mmToDots(14)).toBe(112)
    expect(mmToDots(30)).toBe(240)
    expect(dotsToMm(112)).toBe(14)
  })
  it('mmToDots rounds to integer dots', () => {
    expect(mmToDots(0.1)).toBe(1)
    expect(mmToDots(2.5)).toBe(20)
  })
  it('converts pt <-> dots at 203 dpi', () => {
    expect(Math.abs(ptToDots(7.5) - 21)).toBeLessThanOrEqual(1)
    expect(Math.round(ptToDots(7.5))).toBe(21)
    expect(dotsToPt(ptToDots(10))).toBeCloseTo(10, 6)
  })
  it('snapDot rounds', () => {
    expect(snapDot(1.4)).toBe(1)
    expect(snapDot(1.5)).toBe(2)
  })
  it('zero and negative inputs do not throw', () => {
    for (const f of [mmToDots, dotsToMm, ptToDots, dotsToPt, snapDot]) {
      expect(() => f(0)).not.toThrow()
      expect(() => f(-3)).not.toThrow()
    }
    expect(mmToDots(0) + 0).toBe(0)
    expect(mmToDots(-1)).toBe(-8)
    expect(dotsToMm(-8)).toBe(-1)
    expect(() => labelSizeDots({ ...label('h'), widthMm: 0, lengthMm: -5 })).not.toThrow()
  })
  it('labelSizeDots is orientation-aware', () => {
    expect(labelSizeDots(label('h'))).toEqual({ w: 240, h: 112 })
    expect(labelSizeDots(label('v'))).toEqual({ w: 112, h: 240 })
  })
})
