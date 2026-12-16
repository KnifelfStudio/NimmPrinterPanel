import { describe, expect, it, vi } from 'vitest'
import { newDoc, newElement } from './defaults'
import type { El } from './types'
import { ptToDots } from '../core/units'

const c = { x: 100, y: 50 }

describe('newDoc', () => {
  it('is an empty 14x30 clear horizontal label', () => {
    const d = newDoc()
    expect(d.elements).toEqual([])
    expect(d.label).toMatchObject({
      widthMm: 14, lengthMm: 30, material: 'clear', orientation: 'h', density: 2, mirror: false,
    })
  })
  it('gets unique ids', () => {
    expect(newDoc().id).not.toBe(newDoc().id)
  })
})

describe('newElement', () => {
  const types: El['type'][] = ['text', 'time', 'serial', 'qr', 'barcode', 'image', 'shape']
  it.each(types)('%s is centred on the given point with integer dots', (t) => {
    const e = newElement(t, c)
    expect(e.type).toBe(t)
    expect(e.w).toBeGreaterThan(0)
    expect(e.h).toBeGreaterThan(0)
    expect(Number.isInteger(e.x) && Number.isInteger(e.y) && Number.isInteger(e.w) && Number.isInteger(e.h)).toBe(true)
    expect(Math.abs(e.x + e.w / 2 - c.x)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(e.y + e.h / 2 - c.y)).toBeLessThanOrEqual(0.5)
    expect(e).toMatchObject({ angle: 0, flipX: false, flipY: false, locked: false })
  })
  it('gets unique ids', () => {
    expect(newElement('text', c).id).not.toBe(newElement('text', c).id)
  })
  it('barcode: code128, module >= 2, box = 3 mm (24 dot) bars + the 6 pt text row', () => {
    const b = newElement('barcode', c)
    if (b.type !== 'barcode') throw new Error('type')
    expect(b.symbology).toBe('code128')
    expect(b.module).toBeGreaterThanOrEqual(2)
    expect(b).toMatchObject({ showText: true, textSizePt: 6, w: 114 })
    expect(b.h).toBe(24 + Math.round(ptToDots(6)) + 1) // el.h is the whole box: bars + text row (font + 1 gap)
  })
  it('qr: ecc L (UI spec 7.5: smallest symbol), auto module', () => {
    const q = newElement('qr', c)
    if (q.type !== 'qr') throw new Error('type')
    expect(q).toMatchObject({ ecc: 'L', module: 'auto' })
  })
  it("time: format uses resolveContent's tokens", () => {
    const t = newElement('time', c)
    if (t.type !== 'time') throw new Error('type')
    expect(t.format).toBe('yyyy-MM-dd')
  })
  it('serial: 打印后接着编号 (continueAfterPrint) is ticked by default (UI spec 7.4), separate from carryOver', () => {
    const t = newElement('serial', c)
    if (t.type !== 'serial') throw new Error('type')
    expect(t.continueAfterPrint).toBe(true)
    expect(t.carryOver).toBe(true) // grow past `digits` rather than wrap
  })
  it('text has content and a style', () => {
    const t = newElement('text', c)
    if (t.type !== 'text') throw new Error('type')
    expect(t.text).toBe('文本')
    expect(t.style.sizePt).toBeGreaterThan(0)
  })
})

// UI spec 10 lists fonts for macOS and Windows: a default that isn't installed puts an error on every new text.
describe('default text font', () => {
  it.each([['Macintosh; Intel Mac OS X 10_15_7', 'PingFang SC'], ['Windows NT 10.0; Win64; x64', 'Microsoft YaHei']])(
    'on %s is %s', (ua, font) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua)
      expect(newElement('text', { x: 0, y: 0 })).toMatchObject({ style: { font } })
      vi.restoreAllMocks()
    })
})
