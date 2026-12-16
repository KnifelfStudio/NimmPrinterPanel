import { MAX_DOTS } from './units'
import { describe, expect, it } from 'vitest'
import { newElement } from '../model/defaults'
import type { El } from '../model/types'
import {
  alignElements, alignToLabel, bounds, distribute, fitCode, mirror, nudge, ptHelp, resize, restack, snapPt, space, stepValue,
  typed, typedAngle,
} from './arrange'
import { dotsToPt, ptToDots } from './units'

const LABEL = { x: 0, y: 0, w: 240, h: 112 }
const box = (x: number, y: number, w: number, h: number, more: Partial<El> = {}): El =>
  ({ ...newElement('shape', { x: 0, y: 0 }), x, y, w, h, ...more }) as El
const xs = (els: El[]) => els.map((e) => e.x)
const ys = (els: El[]) => els.map((e) => e.y)

describe('alignToLabel', () => {
  it("'hcenter' sets x = round((W − w) / 2) and keeps y", () => {
    const e = box(5, 9, 31, 10)
    expect(alignToLabel(e, LABEL, 'hcenter')).toMatchObject({ x: Math.round((240 - 31) / 2), y: 9 })
  })
  it('left / right / top / vcenter / bottom against a box that is not at the origin (安全区)', () => {
    const safe = { x: 4, y: 12, w: 232, h: 88 }
    const e = box(50, 50, 20, 10)
    expect(alignToLabel(e, safe, 'left')).toMatchObject({ x: 4, y: 50 })
    expect(alignToLabel(e, safe, 'right')).toMatchObject({ x: 216 })
    expect(alignToLabel(e, safe, 'top')).toMatchObject({ y: 12, x: 50 })
    expect(alignToLabel(e, safe, 'vcenter')).toMatchObject({ y: 51 })
    expect(alignToLabel(e, safe, 'bottom')).toMatchObject({ y: 90 })
  })
  it('a quarter-turned element aligns by its rotated bounds', () => {
    const e = box(0, 0, 40, 10, { angle: 90 }) // shows as 10 wide × 40 tall about its centre
    expect(bounds(e)).toEqual({ x: 15, y: -15, w: 10, h: 40 })
    const l = alignToLabel(e, LABEL, 'left')
    expect(bounds(l).x).toBe(0)
    expect(l.x).toBe(-15)
    expect(bounds(alignToLabel(e, LABEL, 'bottom')).y + 40).toBe(112)
  })
  it('degenerate: zero size, far outside the label and a locked element never throw', () => {
    expect(alignToLabel(box(999, -50, 0, 0), LABEL, 'right')).toMatchObject({ x: 240, y: -50 })
    const locked = box(3, 3, 10, 10, { locked: true })
    expect(alignToLabel(locked, LABEL, 'right')).toBe(locked)
  })
})

describe('alignElements', () => {
  it('without a box aligns to the selection bounds (选区)', () => {
    const els = [box(10, 0, 20, 10), box(50, 30, 40, 10), box(100, 60, 10, 10)]
    expect(xs(alignElements(els, 'left'))).toEqual([10, 10, 10])
    expect(xs(alignElements(els, 'right'))).toEqual([90, 70, 100])
    expect(ys(alignElements(els, 'vcenter'))).toEqual([30, 30, 30])
  })
  it('with a box aligns each element to it, skipping locked ones', () => {
    const els = [box(10, 0, 20, 10), box(50, 30, 40, 10, { locked: true })]
    expect(xs(alignElements(els, 'hcenter', LABEL))).toEqual([110, 50])
  })
  it('empty list → empty list', () => {
    expect(alignElements([], 'left')).toEqual([])
  })
})

describe('distribute', () => {
  it("'h' equalises the gaps between neighbours, keeping the outer two, in input order", () => {
    const els = [box(0, 0, 10, 5), box(100, 0, 30, 5), box(20, 0, 10, 5)] // a | c | b by x
    const out = distribute(els, 'h')
    expect(xs(out)).toEqual([0, 100, 50]) // span 130, sizes 50 → gaps 40
    const [a, b, c] = [out[0], out[2], out[1]]
    expect(b.x - (a.x + a.w)).toBe(c.x - (b.x + b.w))
  })
  it("'v' works on y and rounds uneven gaps to whole dots", () => {
    const out = distribute([box(0, 0, 5, 10), box(0, 11, 5, 10), box(0, 40, 5, 10), box(0, 50, 5, 11)], 'v')
    expect(ys(out)).toEqual([0, 17, 33, 50])
    expect(out.every((e) => Number.isInteger(e.y))).toBe(true)
  })
  it('fewer than 3 elements (or none, or zero sizes) stay put without throwing', () => {
    const one = [box(5, 5, 10, 10)]
    expect(distribute(one, 'h')).toEqual(one)
    expect(distribute([], 'v')).toEqual([])
    expect(xs(distribute([box(0, 0, 0, 0), box(9, 0, 0, 0), box(30, 0, 0, 0)], 'h'))).toEqual([0, 15, 30])
  })
})

describe('space (间距)', () => {
  it('sets an exact gap left → right from the leftmost element', () => {
    const out = space([box(50, 0, 10, 5), box(0, 0, 20, 5), box(90, 0, 5, 5)], 'h', 8)
    expect(xs(out)).toEqual([28, 0, 46])
  })
  it('one element stays put', () => {
    expect(xs(space([box(7, 0, 1, 1)], 'v', 8))).toEqual([7])
  })
})

describe('nudge', () => {
  it('moves the unlocked selected elements by whole dots and clamps nothing', () => {
    const els = [box(0, 0, 10, 10), box(5, 5, 10, 10, { locked: true }), box(9, 9, 1, 1)]
    const out = nudge(els, [els[0].id, els[1].id], -1, 1)
    expect(out.map((e) => [e.x, e.y])).toEqual([[-1, 1], [5, 5], [9, 9]])
    expect(out[2]).toBe(els[2])
  })
})

describe('mirror', () => {
  it('toggles flipX / flipY on an unrotated element', () => {
    const e = box(0, 0, 10, 10)
    expect(mirror(e, 'h')).toEqual({ flipX: true, angle: 0 })
    expect(mirror(e, 'v')).toEqual({ flipY: true, angle: 0 })
  })
  it('mirrors on screen for a rotated element: the flip plus the negated angle; twice is a no-op', () => {
    const e = box(0, 0, 10, 10, { angle: 90 })
    const once = { ...e, ...mirror(e, 'h') }
    expect(once).toMatchObject({ flipX: true, angle: 270 })
    expect({ ...once, ...mirror(once, 'h') }).toMatchObject({ flipX: false, angle: 90 })
  })
})

describe('font size helpers', () => {
  it('every slider value (3–40 pt, step 0.5) round-trips through ptToDots', () => {
    for (let v = 3; v <= 40; v += 0.5) expect(snapPt(dotsToPt(ptToDots(v)))).toBe(v)
  })
  it('snapPt clamps to 3–120 and half points; NaN falls back to the minimum', () => {
    expect([snapPt(2), snapPt(121), snapPt(10.3), snapPt(10.26), snapPt(NaN)]).toEqual([3, 120, 10.5, 10.5, 3])
  })
  it('ptHelp gives the mm and dot helper', () => {
    expect(ptHelp(15)).toBe('≈ 5.3 mm · 42 点')
  })
  it('stepValue rounds to the step, clamps, and keeps float noise out', () => {
    expect(stepValue(0.1 + 0.2, 0.1, -1, 5)).toBe(0.3)
    expect(stepValue(9, 1, 1, 6)).toBe(6)
    expect(stepValue(NaN, 0.1, -1, 5)).toBe(-1)
  })
})

describe('typed geometry (对齐 tab fields)', () => {
  it('typed rejects non-finite input and clamps the rest', () => {
    expect([typed(Infinity, 1, 9), typed(-Infinity, 1, 9), typed(NaN, 1, 9), typed(+'1e999', 1, 9)]).toEqual([undefined, undefined, undefined, undefined])
    expect([typed(0, 1, 9), typed(5, 1, 9), typed(50, 1, 9)]).toEqual([1, 5, 9])
  })
  it('typedAngle gives a whole 0–359, or undefined', () => {
    expect([typedAngle(-90), typedAngle(450.4), typedAngle(-0), typedAngle(NaN), typedAngle(Infinity)]).toEqual([270, 90, 0, undefined, undefined])
  })
  it('resize: 🔗 scales the other axis only when both are free', () => {
    const t = box(0, 0, 40, 10)
    expect(resize(t, 'w', 80, true)).toEqual({ w: 80, h: 20 })
    expect(resize(t, 'h', 30, false)).toEqual({ h: 30 })
  })
  it('resize never touches the axis a barcode or line owns, even with 🔗 on', () => {
    const b = newElement('barcode', { x: 0, y: 0 })
    expect(resize(b, 'h', 60, true)).toEqual({ h: 60 }) // w stays the natural width
    expect(resize(b, 'w', 60, true)).toEqual({})
    const l = box(0, 0, 160, 2, { shape: 'line', strokeDots: 2 } as Partial<El>)
    expect(resize(l, 'w', 80, true)).toEqual({ w: 80 }) // h stays the stroke
    expect(resize(l, 'h', 9, false)).toEqual({})
  })
  it('resize keeps a QR square on 自动 and leaves a fixed-module QR alone', () => {
    const q = newElement('qr', { x: 0, y: 0 })
    expect(resize(q, 'h', 64, false)).toEqual({ w: 64, h: 64 })
    expect(resize({ ...q, module: 3 } as El, 'w', 64, true)).toEqual({})
  })
})

describe('restack (层级)', () => {
  const [a, b, c, d] = [0, 1, 2, 3].map(() => box(0, 0, 1, 1))
  const ids = (els: El[]) => els.map((e) => [a, b, c, d].indexOf(e))
  it('top / bottom keep the moved elements in their order', () => {
    expect(ids(restack([a, b, c, d], [a.id, c.id], 'top'))).toEqual([1, 3, 0, 2])
    expect(ids(restack([a, b, c, d], [b.id, d.id], 'bottom'))).toEqual([1, 3, 0, 2])
  })
  it('up / down move each by one, blocked at the ends', () => {
    expect(ids(restack([a, b, c, d], [a.id, d.id], 'up'))).toEqual([1, 0, 2, 3])
    expect(ids(restack([a, b, c, d], [c.id, d.id], 'up'))).toEqual([0, 1, 2, 3])
    expect(ids(restack([a, b, c, d], [b.id, c.id], 'down'))).toEqual([1, 2, 0, 3])
  })
})

describe('fitCode (D10: codes are sized by their modules)', () => {
  const bc = () => {
    const e = newElement('barcode', { x: 120, y: 56 })
    if (e.type !== 'barcode') throw new Error()
    return e
  }
  it('barcode w = modules × module dots, keeping the centre', () => {
    const e = bc() // "0042": 57 modules × 2 = 114
    expect(e.w).toBe(114)
    const p = fitCode(e, { module: 3 })
    expect(p).toMatchObject({ module: 3, w: 171, x: Math.round(e.x + (114 - 171) / 2) })
    expect(fitCode(e, { text: '00421234' }).w).toBe((57 + 22) * 2) // two more Code C pairs
  })
  it('barcode h = bars + text row: toggling the text or its size keeps the bars', () => {
    const e = bc()
    const bars = 24
    const off = fitCode(e, { showText: false })
    expect(off.h).toBe(bars)
    const big = fitCode(e, { textSizePt: 10 })
    expect(big.h).toBe(bars + Math.round(ptToDots(10)) + 1)
    expect(fitCode(e, { h: 50 }).h).toBe(50) // 条高 sets h itself
  })
  it('content that does not encode leaves the box alone', () => {
    const e = bc()
    expect(fitCode(e, { symbology: 'ean13', text: 'abc' })).toMatchObject({ symbology: 'ean13', text: 'abc', x: e.x, w: e.w, h: e.h })
  })
  it('QR with a fixed module is a (n + 2·quiet) × module square about its centre; 自动 keeps the box', () => {
    const q = newElement('qr', { x: 120, y: 56 }) // 80 × 80 at (80, 16); https://example.com at L = 25 modules
    if (q.type !== 'qr') throw new Error()
    expect(fitCode(q, { module: 3 })).toEqual({ module: 3, w: 87, h: 87, x: 77, y: 13 }) // (25 + 2·2) × 3
    expect(fitCode(q, { module: 'auto' })).toEqual({ module: 'auto' })
    expect(fitCode(q, { text: '' , module: 3 })).toEqual({ text: '', module: 3 })
  })
  it('a bound code is sized from the given data row (the preview row), not the literal {列名}', () => {
    const e = bc()
    expect(fitCode(e, { text: '{编号}' }, { 编号: '00421234' }).w).toBe((57 + 22) * 2)
    expect(fitCode(e, { text: '{编号}' }).w).toBe(e.w) // literal "{编号}" doesn't encode: box kept
    const q = newElement('qr', { x: 120, y: 56 })
    if (q.type !== 'qr') throw new Error()
    expect(fitCode(q, { module: 3, text: '{网址}' }, { 网址: 'https://example.com' })).toMatchObject({ w: 87, h: 87 })
  })
})

describe('resize stays within what a saved label may hold', () => {
  it('a kept aspect ratio cannot push the other side past MAX_DOTS', () => {
    const e = { ...newElement('image', { x: 0, y: 0 }), w: 160, h: 2 }
    expect(resize(e, 'h', 960, true)).toEqual({ w: MAX_DOTS, h: 960 })
    expect(resize(e, 'w', 9999, false)).toEqual({ w: MAX_DOTS })
  })
})
