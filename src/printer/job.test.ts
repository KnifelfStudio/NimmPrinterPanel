import { describe, expect, it } from 'vitest'
import type { Bitmap1 } from '../core/bitmap'
import { safeArea } from '../canvas/snap'
import { newDoc, newElement } from '../model/defaults'
import type { Doc } from '../model/types'
import { calibrationBitmap, expandJobs, prepareForPrint, resumeOptions, serialWriteBack } from './job'

const bm = (...rows: string[]): Bitmap1 => ({
  w: rows[0]?.length ?? 0, h: rows.length,
  data: Uint8Array.from(rows.join(''), c => (c === '#' ? 1 : 0)),
})
const rows = (b: Bitmap1) =>
  Array.from({ length: b.h }, (_, y) => Array.from(b.data.subarray(y * b.w, (y + 1) * b.w), v => (v ? '#' : '.')).join(''))
const blank = (w: number, h: number): Bitmap1 => ({ w, h, data: new Uint8Array(w * h) })
const dots = (b: Bitmap1) => [...b.data.keys()].filter(i => b.data[i]).map(i => [i % b.w, Math.floor(i / b.w)])
/** Moves ink by (dx, dy) in DISPLAYED coordinates: +x right, +y down. White fill. */
const shift2D = (b: Bitmap1, dx: number, dy: number): Bitmap1 => {
  const o = blank(b.w, b.h)
  for (const [x, y] of dots(b)) if (x + dx >= 0 && x + dx < b.w && y + dy >= 0 && y + dy < b.h) o.data[(y + dy) * b.w + x + dx] = 1
  return o
}
const zero = { headDots: 96, offsetXDots: 0, offsetYDots: 0 }

describe('prepareForPrint', () => {
  // Asymmetric: an "L" plus a lone dot, so any flip or wrong rotation shows.
  const D = bm(
    '#...',
    '#..#',
    '##..',
  )
  it("portrait 'v': no rotation, only fitToHead on x", () => {
    const P = prepareForPrint(D, 'v', { headDots: 4, offsetXDots: 0, offsetYDots: 0 })
    expect(rows(P)).toEqual(rows(D))
  })
  it("landscape 'h': rotated 90° clockwise (facts §3: P(x', y') = D(y', H-1-x'))", () => {
    const P = prepareForPrint(D, 'h', { headDots: 3, offsetXDots: 0, offsetYDots: 0 })
    expect([P.w, P.h]).toEqual([3, 4])
    expect(rows(P)).toEqual([
      '###',
      '#..',
      '...',
      '.#.',
    ])
  })
  it('14 × 30 landscape: 240 × 112 displayed → 96 wide × 240 rows, the 8-dot top/bottom bands are cut', () => {
    const d = blank(240, 112)
    d.data[50 * 240 + 10] = 1 // displayed (10, 50)
    d.data[3 * 240 + 20] = 1  // displayed (20, 3): in the top band, lost
    const P = prepareForPrint(d, 'h', zero)
    expect([P.w, P.h]).toEqual([96, 240])
    expect(dots(P)).toEqual([[111 - 50 - 8, 10]])
  })
  it('landscape offsets: displayed +x → later feed rows, displayed +y → −x on the print bitmap', () => {
    const d = blank(240, 112)
    d.data[50 * 240 + 10] = 1
    expect(dots(prepareForPrint(d, 'h', { ...zero, offsetXDots: 2 }))).toEqual([[53, 12]])
    expect(dots(prepareForPrint(d, 'h', { ...zero, offsetYDots: 2 }))).toEqual([[51, 10]])
  })
  it('portrait offsets: displayed +x → +x, displayed +y → later feed rows', () => {
    const d = blank(112, 240)
    d.data[10 * 112 + 50] = 1
    expect(dots(prepareForPrint(d, 'v', zero))).toEqual([[42, 10]])
    expect(dots(prepareForPrint(d, 'v', { ...zero, offsetXDots: 2, offsetYDots: -3 }))).toEqual([[44, 7]])
  })
  it('an offset equals shifting the displayed image by the same amount (both orientations)', () => {
    const d = blank(240, 112)
    for (const [x, y] of [[30, 20], [31, 20], [30, 21], [200, 90], [120, 56]]) d.data[y * 240 + x] = 1
    const v = blank(112, 240)
    for (const [x, y] of [[20, 30], [21, 30], [20, 31], [90, 200], [56, 120]]) v.data[y * 112 + x] = 1
    for (const [o, b] of [['h', d], ['v', v]] as const)
      for (const [dx, dy] of [[3, 0], [0, 3], [-2, 5], [4, -1]]) {
        expect(prepareForPrint(b, o, { ...zero, offsetXDots: dx, offsetYDots: dy }), `${o} ${dx},${dy}`)
          .toEqual(prepareForPrint(shift2D(b, dx, dy), o, zero))
      }
  })
  it('zero-size bitmaps and NaN offsets never throw', () => {
    expect(prepareForPrint(blank(0, 0), 'h', zero)).toEqual({ w: 96, h: 0, data: new Uint8Array(0) })
    expect(prepareForPrint(blank(0, 0), 'v', zero).h).toBe(0)
    expect(rows(prepareForPrint(D, 'v', { headDots: 4, offsetXDots: NaN, offsetYDots: NaN }))).toEqual(rows(D))
  })
})

describe('expandJobs', () => {
  const withData = (n: number, checked: boolean[] = []): Doc => ({
    ...newDoc(),
    data: { name: 't', columns: ['名称'], rows: Array.from({ length: n }, (_, i) => [`r${i}`]), checked, previewRow: 0 },
  })
  const now = new Date(2026, 11, 13)

  it('2 rows × 2 copies: copies of one row (and serial) are consecutive', () => {
    expect(expandJobs(withData(2), { copies: 2, now })).toEqual([
      { rowIndex: 0, serialIndex: 0 }, { rowIndex: 0, serialIndex: 0 },
      { rowIndex: 1, serialIndex: 1 }, { rowIndex: 1, serialIndex: 1 },
    ])
  })
  it('unticked rows are skipped and the serial advances only on printed rows', () => {
    expect(expandJobs(withData(4, [true, false, true]), { copies: 1, now })).toEqual([
      { rowIndex: 0, serialIndex: 0 }, { rowIndex: 2, serialIndex: 1 }, { rowIndex: 3, serialIndex: 2 },
    ])
  })
  it('an explicit rows mask (范围) replaces the ticks; only true rows print', () => {
    expect(expandJobs(withData(4, [false, false, false, false]), { copies: 1, now, rows: [false, true, true] })).toEqual([
      { rowIndex: 1, serialIndex: 0 }, { rowIndex: 2, serialIndex: 1 },
    ])
  })
  it('a rows override × copies: only the chosen rows, each repeated, serial per printed row', () => {
    expect(expandJobs(withData(4, [false, false, false, false]), { copies: 2, now, rows: [true, false, false, true] })).toEqual([
      { rowIndex: 0, serialIndex: 0 }, { rowIndex: 0, serialIndex: 0 },
      { rowIndex: 3, serialIndex: 1 }, { rowIndex: 3, serialIndex: 1 },
    ])
  })
  it('no data rows → plain copies of serial 0', () => {
    expect(expandJobs(newDoc(), { copies: 3, now })).toEqual([{ serialIndex: 0 }, { serialIndex: 0 }, { serialIndex: 0 }])
    expect(expandJobs(withData(0), { copies: 2, now })).toEqual([{ serialIndex: 0 }, { serialIndex: 0 }])
  })
  it('copies 0, negative or NaN → []; fractional copies round down', () => {
    for (const copies of [0, -2, NaN, Infinity]) expect(expandJobs(withData(3), { copies, now })).toEqual([])
    expect(expandJobs(newDoc(), { copies: 0, now })).toEqual([])
    expect(expandJobs(newDoc(), { copies: 2.7, now })).toHaveLength(2)
  })
  it('数量 (no data rows): distinct labels with serial 0..n-1, each repeated 份数 times', () => {
    expect(expandJobs(newDoc(), { copies: 2, quantity: 3, now }).map(j => j.serialIndex)).toEqual([0, 0, 1, 1, 2, 2])
    expect(expandJobs(newDoc(), { copies: 1, quantity: 2.9, now })).toEqual([{ serialIndex: 0 }, { serialIndex: 1 }])
    for (const quantity of [0, -1, NaN]) expect(expandJobs(newDoc(), { copies: 2, quantity, now })).toEqual([])
  })
  it('数量 is ignored with data rows: the rows set the count', () => {
    expect(expandJobs(withData(2), { copies: 1, quantity: 5, now })).toHaveLength(2)
  })
})

describe('resumeOptions (UI spec 9.7 failed state)', () => {
  it('printer error after 7 of 10: continue from 9, or reprint the interrupted 8th (primary, the default)', () => {
    expect(resumeOptions(10, 7, 'no-labels')).toEqual([
      { start: 8, label: '从第 9 张继续' },
      { start: 7, label: '从第 8 张重新打印', primary: true },
    ])
  })
  it('disconnected or timeout: the primary reconnects and reprints the interrupted label', () => {
    for (const code of ['disconnected', 'timeout'] as const)
      expect(resumeOptions(10, 7, code)).toEqual([
        { start: 8, label: '从第 9 张继续', reconnect: true },
        { start: 7, label: '重新连接并继续', primary: true, reconnect: true },
      ])
  })
  it('the last label was interrupted: only reprint it', () => {
    expect(resumeOptions(8, 7, 'cover-open')).toEqual([{ start: 7, label: '从第 8 张重新打印', primary: true }])
  })
  it('stopped by the user: the current label finished, so continue with the next one', () => {
    expect(resumeOptions(10, 3, 'aborted')).toEqual([{ start: 3, label: '从第 4 张继续', primary: true }])
  })
  it('nothing left (all printed, or an empty job) → no options', () => {
    expect(resumeOptions(5, 5, 'other')).toEqual([])
    expect(resumeOptions(0, 0, 'disconnected')).toEqual([])
  })
})

describe('serialWriteBack (打印后接着编号, UI spec 7.4)', () => {
  const serial = (id: string, more: object = {}) =>
    ({ ...newElement('serial', { x: 50, y: 50 }), id, start: 5, step: 2, continueAfterPrint: true, ...more }) as Doc['elements'][number]
  const doc: Doc = { ...newDoc(), elements: [serial('a'), serial('b', { continueAfterPrint: false }), newElement('text', { x: 1, y: 1 })] }
  const jobs = expandJobs(doc, { copies: 2, quantity: 3 }) // serials 0,0,1,1,2,2

  it('all 6 printed (3 serial values × 2 copies) → start + 3 × step, only where continueAfterPrint', () => {
    expect(serialWriteBack(doc, jobs, 6)).toEqual({ a: 11 })
  })
  it('partial failure writes back only what printed: 3 labels = serial values 0 and 1 → start + 2 × step', () => {
    expect(serialWriteBack(doc, jobs, 3)).toEqual({ a: 9 })
  })
  it('nothing printed → nothing to write', () => {
    expect(serialWriteBack(doc, jobs, 0)).toEqual({})
  })
  it('with data rows the serial advances per printed row', () => {
    const d: Doc = { ...doc, data: { name: 't', columns: ['x'], rows: [['1'], ['2'], ['3']], checked: [true, false, true], previewRow: 0 } }
    expect(serialWriteBack(d, expandJobs(d, { copies: 1 }), 2)).toEqual({ a: 9 })
  })
})

describe('calibrationBitmap (设置 › 打印校准标签)', () => {
  it('the 安全区 rectangle plus a centre cross, at the displayed label size', () => {
    const label = newDoc().label // 14 × 30 横向: 240 × 112
    const b = calibrationBitmap(label)
    const at = (x: number, y: number) => b.data[y * b.w + x]
    const s = safeArea(label)
    expect([b.w, b.h]).toEqual([240, 112])
    for (const [x, y] of [[s.x, s.y], [s.x + s.w - 1, s.y], [s.x, s.y + s.h - 1], [s.x + s.w - 1, s.y + s.h - 1]]) expect(at(x, y), `${x},${y}`).toBe(1)
    expect(at(120, 56)).toBe(1) // centre
    expect(at(s.x - 1, s.y - 1)).toBe(0) // outside the rectangle
    expect(at(s.x + 10, s.y + 20)).toBe(0) // between the rectangle and the cross
  })
})
