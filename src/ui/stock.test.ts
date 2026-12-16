import { beforeEach, describe, expect, it } from 'vitest'
import { labelSizeDots } from '../core/units'
import { newDoc, newElement } from '../model/defaults'
import { LIMITS, PRESETS, pushRecent, readStocks, stockText, validSize, withLabel, writeStocks, type Stock } from './stock'

const label = newDoc().label // 14 × 30 透明 横向

describe('label stock', () => {
  it('presets (UI spec 4.1) give 宽 × 长 in dots; 横向 shows the length across, 竖向 the tape width', () => {
    expect(PRESETS.map((p) => `${p.widthMm}×${p.lengthMm}`)).toEqual(['12×30', '12×40', '14×30', '14×40', '14×50', '15×30', '15×50'])
    expect(PRESETS.map((p) => labelSizeDots({ ...label, ...p }))).toEqual([
      { w: 240, h: 96 }, { w: 320, h: 96 }, { w: 240, h: 112 }, { w: 320, h: 112 },
      { w: 400, h: 112 }, { w: 240, h: 120 }, { w: 400, h: 120 },
    ])
    expect(labelSizeDots({ ...label, ...PRESETS[6], orientation: 'v' })).toEqual({ w: 120, h: 400 })
  })

  it('stockText reads like the roll', () => {
    expect(stockText(label)).toBe('14 × 30 mm · 透明')
    expect(stockText({ widthMm: 12.5, lengthMm: 40, material: 'white' })).toBe('12.5 × 40 mm · 白色')
  })

  it('withLabel keeps elements where they were relative to the label centre (横竖, size)', () => {
    const doc = { ...newDoc(), elements: [newElement('qr', { x: 120, y: 56 }), { ...newElement('text', { x: 0, y: 0 }), x: 10, y: 4 }] }
    const v = withLabel(doc, { orientation: 'v' }) // 240×112 → 112×240
    expect(v.label.orientation).toBe('v')
    const [qr, t] = v.elements
    expect([qr.x + qr.w / 2, qr.y + qr.h / 2]).toEqual([56, 120])
    expect([t.x, t.y]).toEqual([10 - 64, 4 + 64])
    const big = withLabel(doc, { widthMm: 15, lengthMm: 50 }) // 400×120: +80, +4
    expect([big.elements[1].x, big.elements[1].y]).toEqual([90, 8])
    expect(withLabel(v, { orientation: 'h' }).elements).toEqual(doc.elements) // round trip
  })

  it('withLabel returns the same doc when nothing changes; a material change leaves elements alone', () => {
    const doc = { ...newDoc(), elements: [newElement('text', { x: 50, y: 50 })] }
    expect(withLabel(doc, { widthMm: 14, material: 'clear' })).toBe(doc)
    const w = withLabel(doc, { material: 'white' })
    expect(w.label.material).toBe('white')
    expect(w.elements).toBe(doc.elements)
  })

  it('pushRecent puts the stock first, dedupes by size + material, keeps 3', () => {
    const a: Stock = { widthMm: 14, lengthMm: 30, material: 'clear' }
    const b: Stock = { widthMm: 12, lengthMm: 40, material: 'white' }
    const c: Stock = { widthMm: 14, lengthMm: 30, material: 'white' }
    const d: Stock = { widthMm: 15, lengthMm: 50, material: 'clear' }
    expect(pushRecent([b, a], a)).toEqual([a, b])
    expect(pushRecent([a, b, c], d)).toEqual([d, a, b])
    expect(pushRecent([], { ...c, name: 'x' } as Stock)).toEqual([c]) // only the stock fields
  })

  describe('storage', () => {
    beforeEach(() => localStorage.clear())
    it('round-trips, and survives missing, corrupt or malformed data', () => {
      expect(readStocks('k')).toEqual([])
      const mine: Stock[] = [{ widthMm: 15, lengthMm: 22, material: 'white', name: '药盒' }]
      writeStocks('k', mine)
      expect(readStocks('k')).toEqual(mine)
      localStorage.setItem('k', '{oops')
      expect(readStocks('k')).toEqual([])
      localStorage.setItem('k', JSON.stringify([{ widthMm: 14, lengthMm: 30, material: 'clear' }, { widthMm: '14' }, null, { widthMm: -1, lengthMm: 30, material: 'clear' }]))
      expect(readStocks('k')).toEqual([{ widthMm: 14, lengthMm: 30, material: 'clear' }])
      localStorage.setItem('k', '{"a":1}')
      expect(readStocks('k')).toEqual([])
    })
    it('keeps only sizes the custom-stock dialog accepts (LIMITS: 宽 5–50, 长 5–300 mm)', () => {
      expect(LIMITS).toEqual({ widthMm: [5, 50], lengthMm: [5, 300] })
      expect([validSize({ widthMm: 5, lengthMm: 300 }), validSize({ widthMm: 4.9, lengthMm: 30 }), validSize({ widthMm: 14, lengthMm: 301 })])
        .toEqual([true, false, false])
      localStorage.setItem('k', JSON.stringify([{ widthMm: 60, lengthMm: 30, material: 'clear' }, { widthMm: 14, lengthMm: 30, material: 'white' }]))
      expect(readStocks('k')).toEqual([{ widthMm: 14, lengthMm: 30, material: 'white' }])
    })
  })
})
