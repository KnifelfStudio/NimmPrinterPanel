import { Ellipse, Rect } from 'fabric'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ResolveCtx } from '../core/resolve'
import { labelSizeDots, ptToDots } from '../core/units'
import { newDoc, newElement } from '../model/defaults'
import type { El } from '../model/types'
import { LabelBitmap } from './objects/LabelBitmap'
import { LabelLine, dash } from './objects/LabelLine'
import { LabelText } from './objects/LabelText'
import { bakeGeometry, createObject, sameKind, updateObject } from './objects/factory'
import { renderBitmap } from './render'

const rctx: ResolveCtx = { now: new Date(2026, 11, 13), serialIndex: 0 }
const at = { x: 120, y: 56 }
const shape = (o: Partial<Extract<El, { type: 'shape' }>>) => ({ ...newElement('shape', at), ...o }) as El

// A 2D context that records every call (with the fillStyle at call time). measureText is a monospace
// font: every grapheme is as wide as the px size in ctx.font.
function fakeCtx() {
  const calls: { fn: string; args: unknown[]; fill: unknown }[] = []
  const state: Record<string, unknown> = { fillStyle: '#000', font: '10px x', imageSmoothingEnabled: true }
  const ctx = new Proxy(state, {
    get: (t, k: string) => k in t ? t[k]
      : k === 'measureText' ? (s: string) => ({ width: parseFloat(String(t.font).match(/([\d.]+)px/)![1]) * [...s].length })
      : (...args: unknown[]) => { calls.push({ fn: k, args, fill: t.fillStyle }) },
    set: (t, k: string, v) => { t[k] = v; return true },
  }) as unknown as CanvasRenderingContext2D
  return { ctx, calls, state, of: (fn: string) => calls.filter(c => c.fn === fn) }
}
afterEach(() => vi.restoreAllMocks())

describe('factory: El type -> object class', () => {
  it.each([
    ['text', LabelText], ['time', LabelText], ['serial', LabelText],
    ['qr', LabelBitmap], ['barcode', LabelBitmap], ['image', LabelBitmap],
  ] as const)('%s -> %o', (type, cls) => {
    expect(createObject(newElement(type, at), rctx)).toBeInstanceOf(cls)
  })
  it('shapes: rect/round -> Rect, ellipse -> Ellipse, line -> LabelLine', () => {
    expect(createObject(shape({ shape: 'rect' }), rctx)).toBeInstanceOf(Rect)
    expect(createObject(shape({ shape: 'round' }), rctx)).toBeInstanceOf(Rect)
    expect(createObject(shape({ shape: 'ellipse' }), rctx)).toBeInstanceOf(Ellipse)
    expect(createObject(shape({ shape: 'line' }), rctx)).toBeInstanceOf(LabelLine)
  })
  it('a 矩形/圆角 with a 边框样式 is a LabelBitmap filling its box (no stroke inset); ellipse/line ignore it', () => {
    const r = shape({ shape: 'rect', border: 'scallop', strokeDots: 3, w: 80, h: 40 })
    const o = createObject(r, rctx)
    expect(o).toBeInstanceOf(LabelBitmap)
    expect([o.width, o.height, o.strokeWidth]).toEqual([80, 40, 0])
    expect(createObject(shape({ shape: 'round', border: 'wave' }), rctx)).toBeInstanceOf(LabelBitmap)
    expect(createObject(shape({ shape: 'ellipse', border: 'wave' }), rctx)).toBeInstanceOf(Ellipse)
    expect(createObject(shape({ shape: 'line', border: 'wave' }), rctx)).toBeInstanceOf(LabelLine)
    expect(sameKind(createObject(shape({ shape: 'rect' }), rctx), r)).toBe(false)
    // scaled: baked straight into w/h, no stroke added back
    o.set({ scaleX: 1.5, scaleY: 0.5 })
    expect(bakeGeometry(o, r)).toMatchObject({ w: 120, h: 20 })
  })
  it('sameKind tells sync when an object must be recreated', () => {
    const o = createObject(shape({ shape: 'rect' }), rctx)
    expect(sameKind(o, shape({ shape: 'round' }))).toBe(true)
    expect(sameKind(o, shape({ shape: 'ellipse' }))).toBe(false)
    expect(sameKind(createObject(newElement('text', at), rctx), newElement('serial', at))).toBe(true)
  })
  it('custom objects never cache and have no implicit stroke', () => {
    for (const t of ['text', 'qr'] as const) {
      expect(createObject(newElement(t, at), rctx)).toMatchObject({ objectCaching: false, strokeWidth: 0 })
    }
  })
})

describe('geometry: model <-> fabric', () => {
  const all: El[] = [
    ...(['text', 'time', 'serial', 'qr', 'barcode', 'image'] as const).map(t => newElement(t, at)),
    shape({ shape: 'rect', strokeDots: 3 }), shape({ shape: 'round', strokeDots: 1 }),
    shape({ shape: 'ellipse', strokeDots: 2, w: 41, h: 27 }), shape({ shape: 'line', h: 2 }),
    shape({ shape: 'rect', border: 'hearts', strokeDots: 2, w: 81, h: 40 }),
  ]
  it.each(all.map(e => [e.type + ('shape' in e ? ':' + e.shape + (e.border !== 'none' ? ':' + e.border : '') : ''), e] as const))('%s round-trips', (_n, el) => {
    const o = createObject({ ...el, angle: 90, flipX: true }, rctx)
    expect(o.scaleX).toBe(1)
    expect(bakeGeometry(o, el)).toEqual({ x: el.x, y: el.y, w: el.w, h: el.h, angle: 90, flipX: true, flipY: false })
  })

  it('bakes scale into whole-dot w/h (stroke not scaled) and rounds position', () => {
    const r = shape({ shape: 'rect', strokeDots: 2, x: 10, y: 10, w: 80, h: 40 })
    const o = createObject(r, rctx)
    o.set({ scaleX: 1.5, scaleY: 0.5, left: o.left + 10.4, top: o.top - 0.3 })
    const g = bakeGeometry(o, r)
    expect(g).toMatchObject({ w: 119, h: 21 })        // (80-2)*1.5+2, (40-2)*0.5+2
    expect(Object.values(g).filter(v => typeof v === 'number' && v !== g.angle).every(Number.isInteger)).toBe(true)
    // baked back through updateObject: scale 1, same geometry
    const r2 = { ...r, ...g }
    updateObject(o, r2, rctx)
    expect([o.scaleX, o.scaleY]).toEqual([1, 1])
    expect(bakeGeometry(o, r2)).toEqual(g)

    const t = newElement('text', at)
    const ot = createObject(t, rctx)
    ot.set({ scaleX: 1.26 })
    expect(bakeGeometry(ot, t).w).toBe(Math.round(t.w * 1.26))
  })

  it('a quarter-turned box with odd w-h still lands on whole dots (barcode bars stay crisp), no drift', () => {
    const whole = (v: number) => Math.abs(v - Math.round(v)) < 1e-9
    for (const angle of [90, 270, -90, 0, 180]) {
      const el = { ...newElement('barcode', at), h: 37, angle } // 114 - 37 is odd
      const o = createObject(el, rctx)
      const r = o.getBoundingRect()
      expect([r.left, r.top, r.width, r.height].every(whole)).toBe(true)
      expect(bakeGeometry(o, el)).toMatchObject({ x: el.x, y: el.y, w: 114, h: 37 })
    }
  })

  it('bakes angle to a whole 0–359 and w/h to at least 1 dot', () => {
    const t = newElement('text', at)
    const o = createObject(t, rctx)
    for (const [angle, want] of [[-90.4, 270], [450, 90], [359.6, 0], [12.3, 12]]) {
      o.set({ angle })
      expect(bakeGeometry(o, t).angle).toBe(want)
    }
    o.set({ angle: 0, scaleX: 0.001, scaleY: 0 })
    expect(bakeGeometry(o, t)).toMatchObject({ w: 1, h: 1 })
  })

  it('stroke offset rule: outer edge on the element box', () => {
    const o = createObject(shape({ shape: 'rect', strokeDots: 3, w: 80, h: 40 }), rctx) as Rect
    expect([o.width, o.height, o.strokeWidth, o.strokeUniform]).toEqual([77, 37, 3, true])
    const e = createObject(shape({ shape: 'ellipse', strokeDots: 2, w: 40, h: 20 }), rctx) as Ellipse
    expect([e.rx, e.ry]).toEqual([19, 9])
    const round = createObject(shape({ shape: 'round', strokeDots: 2, radiusMm: 1 }), rctx) as Rect
    expect(round.rx).toBe(8 - 1)                       // outer radius 1 mm = 8 dots
  })
})

describe('LabelText._render (recorded calls)', () => {
  const text = (o: Partial<Extract<El, { type: 'text' }>['style']>, t = '花椒') => {
    const el = newElement('text', at)
    if (el.type !== 'text') throw new Error()
    return { ...el, text: t, style: { ...el.style, ...o } }
  }

  it('反白 fills the box black first, then draws the text white, clipped to the box', () => {
    const el = text({ color: 'invert' })
    const f = fakeCtx()
    createObject(el, rctx)._render(f.ctx)
    const box = [-el.w / 2, -el.h / 2, el.w, el.h]
    expect(f.calls.slice(0, 4).map(c => c.fn)).toEqual(['beginPath', 'rect', 'clip', 'fillRect'])
    expect(f.calls[1].args).toEqual(box)
    expect(f.calls[3]).toMatchObject({ args: box, fill: '#000' })
    expect(f.of('fillText').map(c => c.fill)).toEqual(['#fff', '#fff'])
  })

  it('draws one fillText per grapheme; 白字 is white without a box', () => {
    const f = fakeCtx()
    createObject(text({ color: 'white' }, 'A花'), rctx)._render(f.ctx)
    expect(f.of('fillText').map(c => [c.args[0], c.fill])).toEqual([['A', '#fff'], ['花', '#fff']])
    expect(f.of('fillRect')).toEqual([])
  })

  it('underline and strike are filled rects at least 1 dot thick, even at 4 pt', () => {
    const f = fakeCtx()
    createObject(text({ sizePt: 4, underline: true, strike: true }), rctx)._render(f.ctx)
    const rects = f.of('fillRect')
    expect(rects).toHaveLength(2)
    for (const r of rects) {
      const [, , w, h] = r.args as number[]
      expect(h).toBeGreaterThanOrEqual(1)
      expect(w).toBe(Math.round(2 * ptToDots(4)))      // two 1-em glyphs
    }
  })

  it('resolves time/serial content', () => {
    const f = fakeCtx()
    const s = newElement('serial', at)
    createObject(s, { ...rctx, serialIndex: 4 })._render(f.ctx)
    expect(f.of('fillText').map(c => c.args[0]).join('')).toBe('005')
  })
})

describe('LabelBitmap._render (recorded calls)', () => {
  it('draws the source 1 px = 1 dot, centred on whole dots, smoothing off', () => {
    const o = createObject(newElement('qr', at), rctx) as LabelBitmap // 80 x 80 box
    const src = { width: 50, height: 50 } as HTMLCanvasElement
    o.setSource('k', () => ({ ok: true, canvas: src }))
    const f = fakeCtx()
    o._render(f.ctx)
    expect(f.state.imageSmoothingEnabled).toBe(false)
    expect(f.of('drawImage')).toEqual([{ fn: 'drawImage', args: [src, -40 + 15, -40 + 15], fill: '#000' }])
  })

  it('regenerates only when the inputs (key) change', () => {
    const o = createObject(newElement('qr', at), rctx) as LabelBitmap
    const make = vi.fn(() => ({ ok: true as const, canvas: { width: 1, height: 1 } as HTMLCanvasElement }))
    o.setSource('a', make)
    o._render(fakeCtx().ctx)
    o.setSource('a', make)
    o._render(fakeCtx().ctx)
    expect(make).toHaveBeenCalledTimes(1)
    o.setSource('b', make)
    o._render(fakeCtx().ctx)
    expect(make).toHaveBeenCalledTimes(2)
  })

  it('invalid code -> hatched placeholder with the message, no image', () => {
    const el = { ...newElement('barcode', at), symbology: 'ean13', text: 'abc' } as El
    const f = fakeCtx()
    createObject(el, rctx)._render(f.ctx)
    expect(f.of('drawImage')).toEqual([])
    expect(f.of('lineTo').length).toBeGreaterThan(2)
    expect(String(f.of('fillText')[0].args[0])).toContain('无效')
  })

  it('barcode: el.h is the whole box -- bars + text row fill it exactly; text dropped if the row does not fit', () => {
    const surfaces: ReturnType<typeof fakeCtx>[] = [] // the code canvases makeBarcode draws on
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      surfaces.push(fakeCtx())
      return surfaces.at(-1)!.ctx as never
    })
    const bc = newElement('barcode', at)
    for (const [h, withText] of [[bc.h, true], [60, true], [12, false]] as const) {
      const f = fakeCtx()
      createObject({ ...bc, h }, rctx)._render(f.ctx)
      const img = f.of('drawImage')[0].args[0] as HTMLCanvasElement
      expect([img.width, img.height]).toEqual([bc.w, h])
      expect(surfaces.at(-1)!.of('fillText').length > 0).toBe(withText)
    }
  })

  it('barcode with a 0-high box draws nothing outside it (no 1-dot bar spill)', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeCtx().ctx as never)
    for (const showText of [false, true]) {
      const f = fakeCtx()
      createObject({ ...newElement('barcode', at), h: 0, showText } as El, rctx)._render(f.ctx)
      expect(f.of('drawImage')).toEqual([])
      expect(f.of('clip')).toHaveLength(1)           // anything else is clipped to the empty box
      expect(f.of('fillText')).toEqual([])
    }
  })
})

describe('LabelLine._render', () => {
  it('a bar strokeDots thick along the width, centred in the box; dashed = repeated rects', () => {
    const f = fakeCtx()
    createObject(shape({ shape: 'line', w: 40, h: 4, strokeDots: 2 }), rctx)._render(f.ctx)
    expect(f.of('fillRect').map(c => c.args)).toEqual([[-20, -1, 40, 2]])
    const d = fakeCtx()
    createObject(shape({ shape: 'line', w: 40, h: 2, strokeDots: 1, dashed: true }), rctx)._render(d.ctx)
    const rects = d.of('fillRect').map(c => c.args as number[])
    expect(rects.length).toBeGreaterThan(3)
    expect(rects.every(([x, , w]) => x >= -20 && x + w <= 20)).toBe(true)
  })

  it('strokeDots 0 / negative / NaN clamps to 1 dot: a dashed line terminates (no zero-length dash loop)', () => {
    for (const s of [0, -3, NaN]) {
      const [on, off] = dash(s) // checked before rendering, so a regression fails instead of hanging
      expect(on > 0 && off > 0).toBe(true)
    }
    for (const strokeDots of [0, -3]) {
      const f = fakeCtx()
      createObject(shape({ shape: 'line', w: 40, h: 2, strokeDots, dashed: true }), rctx)._render(f.ctx)
      expect(f.of('fillRect').map(c => c.args)).toEqual([[-20, -1, 4, 1], [-13, -1, 4, 1], [-6, -1, 4, 1], [1, -1, 4, 1], [8, -1, 4, 1], [15, -1, 4, 1]])
    }
    const r = createObject(shape({ shape: 'rect', strokeDots: 0, dashed: true, w: 20, h: 10 }), rctx) as Rect
    expect([r.strokeWidth, r.width, r.strokeDashArray]).toEqual([1, 19, [4, 3]])
  })
})

// jsdom has no 2D canvas; real rendering is covered by `npm run smoke:render` (headless Chrome).
const hasCanvas = typeof OffscreenCanvas !== 'undefined'
describe.runIf(hasCanvas)('renderBitmap (real canvas only)', () => {
  it('is labelSizeDots in both orientations', async () => {
    for (const orientation of ['h', 'v'] as const) {
      const doc = newDoc()
      doc.label.orientation = orientation
      doc.elements = [newElement('text', at)]
      const b = await renderBitmap(doc, { now: new Date() })
      expect([b.w, b.h]).toEqual(Object.values(labelSizeDots(doc.label)))
    }
  })
})
