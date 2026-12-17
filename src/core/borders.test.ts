import { describe, expect, it } from 'vitest'
import { newElement } from '../model/defaults'
import type { El } from '../model/types'
import { BORDER_FAMILIES, BORDER_IDS, BORDERS, borderBand, borderMetrics, borderName, bordered, isBorder, renderBorder } from './borders'

const ids = BORDERS.map((b) => b.id)
// A wide label, a tiny thumbnail, a thick stroke on a short strip, a square, a box shorter than a motif.
const BOXES = [[240, 112, 2], [64, 40, 1], [400, 96, 4], [300, 300, 3], [96, 30, 2], [40, 12, 2]] as const

const at = (b: ReturnType<typeof renderBorder>, x: number, y: number) => b.data[y * b.w + x]
// How far the deepest ink sits in from the nearest box edge (1 = on the edge).
const depth = (b: ReturnType<typeof renderBorder>) => {
  let d = 0
  for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (at(b, x, y)) d = Math.max(d, Math.min(x + 1, y + 1, b.w - x, b.h - y))
  return d
}

describe('边框样式 catalogue', () => {
  it('has 50+ decorative styles across 线条 / 曲线 / 蕾丝 / 花边, ids and names unique', () => {
    expect(BORDERS.length).toBeGreaterThanOrEqual(50)
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(BORDERS.map((b) => b.name)).size).toBe(BORDERS.length)
    for (const [f] of BORDER_FAMILIES) expect(BORDERS.filter((b) => b.family === f).length).toBeGreaterThanOrEqual(10)
    expect(BORDER_IDS).toEqual(['none', ...ids])
  })

  it('names', () => {
    expect(borderName('scallop')).toBe('扇贝')
    expect(borderName('nope')).toBe('')
    expect([isBorder('none'), isBorder(undefined), isBorder('nope'), isBorder('hearts')]).toEqual([false, false, false, true])
  })

  it('only a 矩形 or 圆角 with a known style is bordered', () => {
    const s = (p: Partial<Extract<El, { type: 'shape' }>>) => ({ ...newElement('shape', { x: 0, y: 0 }), ...p }) as El
    expect(bordered(s({ border: 'wave' }))).toBe(true)
    expect(bordered(s({ border: 'wave', shape: 'round' }))).toBe(true)
    expect(bordered(s({ border: 'wave', shape: 'ellipse' }))).toBe(false)
    expect(bordered(s({ border: 'wave', shape: 'line' }))).toBe(false)
    expect(bordered(s({ border: 'none' }))).toBe(false)
    expect(bordered(newElement('text', { x: 0, y: 0 }))).toBe(false)
  })

  it('motif size follows the stroke, capped by the box', () => {
    expect(borderMetrics(240, 112, 2)).toEqual({ t: 2, S: 16 })
    expect(borderMetrics(240, 112, 0)).toEqual({ t: 1, S: 12 })
    expect(borderMetrics(64, 30, 4)).toEqual({ t: 4, S: 10 })
  })
})

describe('renderBorder', () => {
  it.each(['none', ...ids])('%s: 1-bit ink on every side, nothing past its band, the middle left clear', (id) => {
    for (const [w, h, t] of BOXES) {
      const b = renderBorder(id, w, h, t)
      expect([b.w, b.h, b.data.length]).toEqual([w, h, w * h])
      expect(b.data.every((v) => v === 0 || v === 1)).toBe(true)
      const band = borderBand(id, w, h, t)
      expect(depth(b)).toBeLessThanOrEqual(band)
      if (w < 64 || h < 30) continue // the tiny box only has to stay inside itself
      expect(at(b, w >> 1, h >> 1)).toBe(0)
      const strip = (x0: number, y0: number, x1: number, y1: number) => {
        for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++) if (at(b, x, y)) return true
        return false
      }
      // top, bottom, left, right: away from the corners (角标 / 角花 / 角心 only ink near them)
      const corner = ['corners', 'cornerFlower', 'cornerHeart'].includes(id)
      const [a, z] = corner ? [0, 1] : [0.3, 0.7]
      expect([
        strip(w * a, 0, w * z, band), strip(w * a, h - band, w * z, h),
        strip(0, h * a, band, h * z), strip(w - band, h * a, w, h * z),
      ]).toEqual([true, true, true, true])
    }
  })

  it('is deterministic, and turning the box a quarter turns the pattern (no favoured side)', () => {
    for (const id of ['scallop', 'hearts', 'wave', 'huizi']) {
      expect(renderBorder(id, 120, 80, 2)).toEqual(renderBorder(id, 120, 80, 2))
      // A square box's ink count is the same whichever corner the walk starts from.
      const sq = renderBorder(id, 160, 160, 2)
      const ink = (x0: number, x1: number) => { let n = 0; for (let y = 0; y < 160; y++) for (let x = x0; x < x1; x++) n += sq.data[y * 160 + x]; return n }
      expect(Math.abs(ink(0, 80) - ink(80, 160)) / ink(0, 160)).toBeLessThan(0.08)
    }
  })

  it('unknown ids draw a plain outline; an empty box draws nothing', () => {
    expect(renderBorder('nope', 50, 30, 2)).toEqual(renderBorder('none', 50, 30, 2))
    const plain = renderBorder('none', 50, 30, 2)
    expect([at(plain, 0, 0), at(plain, 1, 1), at(plain, 2, 2), at(plain, 25, 15)]).toEqual([1, 1, 0, 0])
    expect(renderBorder('wave', 0, 30, 2)).toEqual({ w: 0, h: 30, data: new Uint8Array(0) })
    expect(renderBorder('wave', NaN, -4, 2)).toEqual({ w: 0, h: 0, data: new Uint8Array(0) })
  })

  it('band never exceeds half the box', () => {
    expect(borderBand('net', 30, 12, 8)).toBe(6)
  })
})
