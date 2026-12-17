import { describe, expect, it } from 'vitest'
import { newDoc } from '../model/defaults'
import { fitZoom, place, printArea, safeArea, snapMove, snapResize, draggedEdge, stepZoom, wheelZoom, cycle, ticks } from './snap'

const label = { x: 0, y: 0, w: 240, h: 112 }

describe('fitZoom (UI spec 6.1: largest step where the label plus 48 px padding fits)', () => {
  it('picks the largest whole step', () => {
    // Brief expected 4 here, but 240·4 + 2·48 = 1056 > 1000: with the §6.1 padding the answer is 3.
    expect(fitZoom({ w: 1000, h: 600 }, { w: 240, h: 112 })).toBe(3)
    expect(fitZoom({ w: 1100, h: 600 }, { w: 240, h: 112 })).toBe(4) // 960 + 96 = 1056 ≤ 1100
    expect(fitZoom({ w: 836, h: 792 }, { w: 240, h: 112 })).toBe(3) // §1: 300% at 1440×900
  })
  it('only returns zoom steps, never below 100%', () => {
    expect(fitZoom({ w: 1300, h: 900 }, { w: 240, h: 112 })).toBe(4) // 5 is not a step
    expect(fitZoom({ w: 100, h: 100 }, { w: 240, h: 112 })).toBe(1)
    expect(fitZoom({ w: 9000, h: 9000 }, { w: 240, h: 112 })).toBe(16)
  })
})

describe('stepZoom', () => {
  it('moves one step through 1 2 3 4 6 8 12 16 and stops at the ends', () => {
    expect(stepZoom(3, 1)).toBe(4)
    expect(stepZoom(4, 1)).toBe(6)
    expect(stepZoom(6, -1)).toBe(4)
    expect(stepZoom(16, 1)).toBe(16)
    expect(stepZoom(1, -1)).toBe(1)
    expect(stepZoom(5, 1)).toBe(6)
    expect(stepZoom(5, -1)).toBe(4)
  })
})

describe('place (pan along one axis)', () => {
  it('centres content that fits with padding, on a whole pixel', () => {
    expect(place(-300, 720, 1000)).toBe(140)
    expect(place(0, 721, 1000)).toBe(140)
  })
  it('clamps larger content so it keeps 48 px of padding at either end', () => {
    expect(place(500, 1200, 1000)).toBe(48)
    expect(place(-500, 1200, 1000)).toBe(-248)
    expect(place(-100, 1200, 1000)).toBe(-100)
  })
})

describe('printArea (unprintable bands, n1-protocol-facts h)', () => {
  it('cuts 8 dots off each long edge of 14 mm tape', () => {
    expect(printArea(newDoc().label)).toEqual({ x: 0, y: 8, w: 240, h: 96 })
    expect(printArea({ ...newDoc().label, orientation: 'v' })).toEqual({ x: 8, y: 0, w: 96, h: 240 })
  })
  it('is the whole label when the tape is no wider than the head', () => {
    expect(printArea({ ...newDoc().label, widthMm: 12 })).toEqual({ x: 0, y: 0, w: 240, h: 96 })
  })
})

describe('snapMove', () => {
  it('snaps the centre to the label centre within 6/zoom dots and returns a centre guide', () => {
    // zoom 4 → 1.5 dots; centre 119 is 1 dot from 120
    expect(snapMove({ x: 99, y: 30, w: 40, h: 20 }, [], label, 4)).toEqual({ x: 100, y: 30, guides: [{ axis: 'x', at: 120 }] })
  })
  it('leaves the rect alone (rounded to whole dots) beyond the threshold', () => {
    expect(snapMove({ x: 97, y: 30, w: 40, h: 20 }, [], label, 4)).toEqual({ x: 97, y: 30, guides: [] })
    expect(snapMove({ x: 96.6, y: 30.2, w: 40, h: 20 }, [], label, 4)).toEqual({ x: 97, y: 30, guides: [] })
  })
  it('scales the threshold with zoom', () => {
    expect(snapMove({ x: 95, y: 30, w: 40, h: 20 }, [], label, 1).x).toBe(100) // 5 ≤ 6
    expect(snapMove({ x: 95, y: 30, w: 40, h: 20 }, [], label, 4).x).toBe(95) // 5 > 1.5
  })
  it('Alt (off) disables smart snap but still rounds to whole dots', () => {
    expect(snapMove({ x: 99.4, y: 30, w: 40, h: 20 }, [], label, 4, true)).toEqual({ x: 99, y: 30, guides: [] })
  })
  it('snaps edges to label edges and to other elements’ edges and centres', () => {
    expect(snapMove({ x: 1, y: 30, w: 20, h: 10 }, [], label, 4)).toEqual({ x: 0, y: 30, guides: [{ axis: 'x', at: 0 }] })
    const other = { x: 150, y: 60, w: 30, h: 30 }
    expect(snapMove({ x: 10, y: 59, w: 20, h: 10 }, [other], label, 4)).toEqual({ x: 10, y: 60, guides: [{ axis: 'y', at: 60 }] })
    // centre 166 → other's centre 165
    expect(snapMove({ x: 156, y: 0.8, w: 20, h: 10 }, [other], label, 4))
      .toEqual({ x: 155, y: 0, guides: [{ axis: 'x', at: 165 }, { axis: 'y', at: 0 }] })
  })
  it('an odd-sized box snapped to a centre lands on whole dots and still shows the guide', () => {
    // centre 119.5 → 120 would put x on 109.5: rounded to 110 (centre 120.5)
    expect(snapMove({ x: 109, y: 30, w: 21, h: 20 }, [], label, 4)).toEqual({ x: 110, y: 30, guides: [{ axis: 'x', at: 120 }] })
  })
})

describe('safeArea (安全区: 0.5 mm inside the printable area)', () => {
  it('insets the printable area by 4 dots on every side', () => {
    expect(safeArea(newDoc().label)).toEqual({ x: 4, y: 12, w: 232, h: 88 })
    expect(safeArea({ ...newDoc().label, orientation: 'v' })).toEqual({ x: 12, y: 4, w: 88, h: 232 })
  })
})

describe('wheelZoom (Ctrl+wheel / pinch accumulator, UI spec 6.1)', () => {
  it('adds deltas up to ±40, then steps once and starts over', () => {
    let r = wheelZoom(0, -15, 0)
    expect(r).toEqual({ acc: -15, step: 0 })
    r = wheelZoom(r.acc, -15, 16)
    expect(r).toEqual({ acc: -30, step: 0 })
    expect(wheelZoom(r.acc, -15, 16)).toEqual({ acc: 0, step: 1 }) // up = zoom in
    expect(wheelZoom(0, 100, 0)).toEqual({ acc: 0, step: -1 })
  })
  it('a change of direction drops what was accumulated the other way', () => {
    expect(wheelZoom(-35, 10, 16)).toEqual({ acc: 10, step: 0 })
  })
  it('a pause (> 300 ms) starts over', () => {
    expect(wheelZoom(-35, -10, 301)).toEqual({ acc: -10, step: 0 })
    expect(wheelZoom(-35, -10, 300)).toEqual({ acc: 0, step: 1 })
  })
})

describe('ruler ticks (UI spec 6.2)', () => {
  it('a tick per mm, numbers every 5 mm, 0 at the label edge', () => {
    const t = ticks(100, 3, 340) // 0 at x = 100, 3 px a dot → 24 px a mm
    expect(t[0]).toEqual({ at: 4, major: false }) // −4 mm
    expect(t.filter((x) => x.label !== undefined)).toEqual([{ at: 100, major: true, label: 0 }, { at: 220, major: true, label: 5 }, { at: 340, major: true, label: 10 }])
    expect(t).toHaveLength(15)
  })
  it('half-mm ticks from 800%', () => {
    expect(ticks(0, 8, 64).map((x) => x.at)).toEqual([0, 32, 64])
  })
})

describe('Tab cycling (UI spec 11)', () => {
  const ids = ['a', 'b', 'c']
  it('walks the elements and lets go past either end, so the canvas is no keyboard trap', () => {
    expect(cycle(ids, [], 1)).toBe('a')
    expect(cycle(ids, [], -1)).toBe('c')
    expect(cycle(ids, ['a'], 1)).toBe('b')
    expect(cycle(ids, ['c'], 1)).toBeUndefined()
    expect(cycle(ids, ['a'], -1)).toBeUndefined()
    expect(cycle([], [], 1)).toBeUndefined()
  })
})

describe('snapResize (UI spec 6.5: resize handles snap like a move)', () => {
  it('snaps the dragged right edge to the label centre and keeps the left edge', () => {
    // zoom 4 → 1.5 dots; right edge 119 is 1 dot from 120
    expect(snapResize({ x: 100, y: 30, w: 19, h: 20 }, { x: 'end' }, [], label, 4))
      .toEqual({ box: { x: 100, y: 30, w: 20, h: 20 }, guides: [{ axis: 'x', at: 120 }] })
  })
  it('snaps a dragged left / top edge and keeps the right / bottom one', () => {
    const r = snapResize({ x: 41, y: 51, w: 30, h: 20 }, { x: 'start', y: 'start' }, [{ x: 40, y: 50, w: 10, h: 10 }], label, 2)
    expect(r.box).toEqual({ x: 40, y: 50, w: 31, h: 21 })
    expect(r.guides).toEqual([{ axis: 'x', at: 40 }, { axis: 'y', at: 50 }])
  })
  it('snaps to other elements\' edges and centres', () => {
    const other = { x: 150, y: 10, w: 20, h: 20 } // centre x 160
    expect(snapResize({ x: 100, y: 60, w: 61, h: 10 }, { x: 'end' }, [other], label, 1).box).toEqual({ x: 100, y: 60, w: 60, h: 10 })
  })
  it('only snaps the axes being dragged', () => {
    // bottom edge 111 is near the label edge 112, but only x is dragged
    expect(snapResize({ x: 10, y: 91, w: 50, h: 20 }, { x: 'end' }, [], label, 4)).toEqual({ box: { x: 10, y: 91, w: 50, h: 20 }, guides: [] })
  })
  it('leaves the box alone beyond the threshold, when off, or with no dragged edge', () => {
    const r = { x: 100, y: 30, w: 17, h: 20 }
    expect(snapResize(r, { x: 'end' }, [], label, 4)).toEqual({ box: r, guides: [] }) // 3 dots > 1.5
    expect(snapResize({ ...r, w: 19 }, { x: 'end' }, [], label, 4, true)).toEqual({ box: { ...r, w: 19 }, guides: [] })
    expect(snapResize({ ...r, w: 19 }, {}, [], label, 4)).toEqual({ box: { ...r, w: 19 }, guides: [] })
  })
  it('never shrinks the box below 1 dot', () => {
    // dragging the left edge to x 120 would leave w 0
    expect(snapResize({ x: 118, y: 30, w: 2, h: 20 }, { x: 'start' }, [], label, 1).box).toEqual({ x: 118, y: 30, w: 2, h: 20 })
  })
  it('keeps the aspect with keepAspect: the closer edge snaps, the other axis follows', () => {
    // right edge 119 → 120 (1 dot), bottom 75 → nearest target 56 is far; height follows 20/40
    const r = snapResize({ x: 80, y: 55, w: 39, h: 19.5 }, { x: 'end', y: 'end' }, [], label, 4, false, true)
    expect(r.box).toEqual({ x: 80, y: 55, w: 40, h: 20 })
    expect(r.guides).toEqual([{ axis: 'x', at: 120 }])
  })
})

describe('draggedEdge (which edge a resize handle drags)', () => {
  it('is the edge that left its starting place', () => {
    expect(draggedEdge(10, 35, 10, 30)).toBe('end')
    expect(draggedEdge(4, 30, 10, 30)).toBe('start')
  })
  it('follows a flip past the pinned edge', () => {
    // right edge dragged left past x 10: the box is now [2, 10], with the pinned edge as its end
    expect(draggedEdge(2, 10, 10, 30)).toBe('start')
    expect(draggedEdge(30, 41, 10, 30)).toBe('end')
  })
  it('is undefined while that axis is unchanged', () => {
    expect(draggedEdge(10, 30, 10, 30)).toBeUndefined()
  })
})
