import { describe, expect, it } from 'vitest'
import { fitToHead, fromImageData, mirrorH, rotate, shiftRows, toPacked, type Bitmap1, monochrome } from './bitmap'

// Build from rows of '#' (black) and '.' (white).
const bm = (...rows: string[]): Bitmap1 => ({
  w: rows[0]?.length ?? 0, h: rows.length,
  data: Uint8Array.from(rows.join(''), c => (c === '#' ? 1 : 0)),
})
const rows = (b: Bitmap1) =>
  Array.from({ length: b.h }, (_, y) => Array.from(b.data.subarray(y * b.w, (y + 1) * b.w), v => (v ? '#' : '.')).join(''))
const blackAt = (w: number, h: number, ...xs: number[]): Bitmap1 => {
  const b: Bitmap1 = { w, h, data: new Uint8Array(w * h) }
  for (let y = 0; y < h; y++) for (const x of xs) b.data[y * w + x] = 1
  return b
}
const inkXs = (b: Bitmap1, y = 0) => [...b.data.subarray(y * b.w, (y + 1) * b.w).keys()].filter(x => b.data[y * b.w + x])

const img = (px: number[][], width = px.length) => ({
  width, height: px.length / width, data: Uint8ClampedArray.from(px.flat()),
})

describe('fromImageData', () => {
  it('luminance 127 -> black, 128 -> white (threshold 128)', () => {
    const b = fromImageData(img([[127, 127, 127, 255], [128, 128, 128, 255]]))
    expect([b.w, b.h]).toEqual([2, 1])
    expect([...b.data]).toEqual([1, 0])
  })
  it('honours a custom threshold and composites transparency over white', () => {
    expect([...fromImageData(img([[100, 100, 100, 255]]), 100).data]).toEqual([0])
    expect([...fromImageData(img([[0, 0, 0, 0], [0, 0, 0, 255]])).data]).toEqual([0, 1])
  })
})

describe('mirrorH', () => {
  it('[1,0,0] -> [0,0,1]', () => {
    expect(rows(mirrorH(bm('#..', '.#.')))).toEqual(['..#', '.#.'])
  })
})

describe('rotate', () => {
  // facts §3: rotate(D, 90) is clockwise, P(x', y') = D(x = y', y = H-1-x'), P is H wide x W tall.
  const D = bm(
    '##',
    '#.',
    '..',
  )
  it('90 is clockwise: 2x3 -> 3x2 with P(x,y) = D(y, H-1-x)', () => {
    const P = rotate(D, 90)
    expect([P.w, P.h]).toEqual([3, 2])
    expect(rows(P)).toEqual([
      '.##',
      '..#',
    ])
    for (let y = 0; y < P.h; y++)
      for (let x = 0; x < P.w; x++) expect(P.data[y * P.w + x]).toBe(D.data[(D.h - 1 - x) * D.w + y])
  })
  it('180 and 270', () => {
    expect(rows(rotate(D, 180))).toEqual(['..', '.#', '##'])
    expect(rows(rotate(D, 270))).toEqual(['#..', '##.'])
  })
  it('0 and 4 x 90 are identity', () => {
    expect(rows(rotate(D, 0))).toEqual(rows(D))
    expect(rows(rotate(rotate(rotate(rotate(D, 90), 90), 90), 90))).toEqual(rows(D))
  })
})

describe('fitToHead (cross-feed axis = x)', () => {
  it('112 -> 96 crops 8 dots each side', () => {
    const r = fitToHead(blackAt(112, 2, 8, 103), 96, 0)
    expect([r.w, r.h]).toEqual([96, 2])
    expect(inkXs(r, 1)).toEqual([0, 95])
    expect(inkXs(fitToHead(blackAt(112, 1, 7, 104), 96, 0))).toEqual([])
  })
  it('112 -> 120 pads 4 dots of white each side', () => {
    const r = fitToHead(blackAt(112, 1, 0, 111), 120, 0)
    expect(r.w).toBe(120)
    expect(inkXs(r)).toEqual([4, 115])
  })
  it('odd difference: the source centre lands on the floor side (extra crop on +x, extra pad on -x)', () => {
    expect(inkXs(fitToHead(blackAt(101, 1, 2, 97), 96, 0))).toEqual([0, 95])   // cut 2 left, 3 right
    expect(inkXs(fitToHead(blackAt(91, 1, 0, 90), 96, 0))).toEqual([3, 93])    // pad 3 left, 2 right
  })
  it('offset +2 shifts ink toward +x with white fill; ink pushed off the edge is lost', () => {
    const r = fitToHead(blackAt(96, 1, 0, 50, 95), 96, 2)
    expect(inkXs(r)).toEqual([2, 52])
    expect(inkXs(fitToHead(blackAt(96, 1, 0, 50, 95), 96, -2))).toEqual([48, 93])
  })
  it('offset applies after centring', () => {
    expect(inkXs(fitToHead(blackAt(112, 1, 8), 96, 2))).toEqual([2])
  })
})

describe('shiftRows (feed axis = y)', () => {
  const B = bm('#.', '.#', '##')
  it('+1 moves ink one row later with a white first row; the last row falls off', () => {
    expect(rows(shiftRows(B, 1))).toEqual(['..', '#.', '.#'])
  })
  it('-2 moves ink two rows earlier with white fill at the end', () => {
    expect(rows(shiftRows(B, -2))).toEqual(['##', '..', '..'])
  })
  it('rounds, 0/NaN is identity, a shift past the height blanks everything', () => {
    expect(rows(shiftRows(B, 0.6))).toEqual(rows(shiftRows(B, 1)))
    expect(rows(shiftRows(B, 0))).toEqual(rows(B))
    expect(rows(shiftRows(B, NaN))).toEqual(rows(B))
    expect(rows(shiftRows(B, 5))).toEqual(['..', '..', '..'])
    expect(shiftRows(B, 1).data).not.toBe(B.data)
  })
})

describe('toPacked', () => {
  it('10 dots -> 2 bytes/row, MSB-first, trailing bits 0', () => {
    expect(toPacked(bm('##########', '#........#')).map(r => [...r])).toEqual([[0xff, 0xc0], [0x80, 0x40]])
  })
  it('a 96-dot row is 12 bytes', () => {
    const p = toPacked(blackAt(96, 3, 0, 95))
    expect(p.length).toBe(3)
    expect([...p[0]]).toEqual([0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x01])
  })
})

describe('degenerate sizes', () => {
  it('zero-size bitmaps never throw', () => {
    const z: Bitmap1 = { w: 0, h: 0, data: new Uint8Array(0) }
    expect(fromImageData({ width: 0, height: 0, data: new Uint8ClampedArray(0) }).data.length).toBe(0)
    expect(mirrorH(z).w).toBe(0)
    for (const d of [0, 90, 180, 270] as const) expect(rotate({ w: 3, h: 0, data: new Uint8Array(0) }, d).data.length).toBe(0)
    expect(fitToHead(z, 96, 0)).toEqual({ w: 96, h: 0, data: new Uint8Array(0) })
    expect(fitToHead(blackAt(5, 2, 0), 0, 3)).toEqual({ w: 0, h: 2, data: new Uint8Array(0) })
    expect(fitToHead(blackAt(5, 2, 0), -4, 0).w).toBe(0)
    expect(toPacked(z)).toEqual([])
    expect(shiftRows(z, 3)).toEqual(z)
    expect(toPacked({ w: 0, h: 2, data: new Uint8Array(0) }).map(r => r.length)).toEqual([0, 0])
  })
})

describe('monochrome (images → 1 bit)', () => {
  // w × h RGBA with `grey(x, y)` and alpha
  const img = (w: number, h: number, grey: (x: number, y: number) => number, a = 255) => {
    const data = new Uint8ClampedArray(w * h * 4)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([grey(x, y), grey(x, y), grey(x, y), a], (y * w + x) * 4)
    return { width: w, height: h, data }
  }
  const ink = (b: { data: Uint8Array }) => b.data.reduce((s, v) => s + v, 0)

  it('threshold: a half-black image is half black, at the image size', () => {
    const b = monochrome(img(8, 4, (x) => (x < 4 ? 0 : 255)), 'threshold', 128, false)
    expect([b.w, b.h, ink(b)]).toEqual([8, 4, 16])
  })

  it('threshold moves the cut; 反色 flips the result', () => {
    expect(ink(monochrome(img(4, 4, () => 100), 'threshold', 90, false))).toBe(0)
    expect(ink(monochrome(img(4, 4, () => 100), 'threshold', 101, false))).toBe(16)
    expect(ink(monochrome(img(4, 4, () => 100), 'threshold', 101, true))).toBe(0)
  })

  it('dither: mid grey is about half ink, and a higher 阈值 is darker', () => {
    const grey = img(32, 32, () => 128)
    const mid = ink(monochrome(grey, 'dither', 128, false))
    expect(mid).toBeGreaterThan(32 * 32 * 0.4)
    expect(mid).toBeLessThan(32 * 32 * 0.6)
    expect(ink(monochrome(grey, 'dither', 180, false))).toBeGreaterThan(mid)
    expect(ink(monochrome(grey, 'dither', 76, false))).toBeLessThan(mid)
  })

  it('transparent pixels read as white', () => {
    expect(ink(monochrome(img(4, 4, () => 0, 0), 'threshold', 128, false))).toBe(0)
  })
})
