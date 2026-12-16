// Edge cases found in review (hostile or unusual input).
import { beforeEach, describe, expect, it } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import { parseDoc } from '../model/parse'
import { useStore } from '../model/store'
import type { El, TextStyle } from '../model/types'
import { printerError } from '../printer/client'
import { withLabel } from '../ui/stock'
import { fitToHead, shiftRows } from './bitmap'
import { qrLayout } from './codes'
import { parseTable } from './csv'
import { resolveContent } from './resolve'
import { layoutText, type Measure } from './textLayout'
import { dotsToPt, ptToDots } from './units'

const c = { x: 50, y: 50 }
const now = new Date(2026, 11, 13)
const mk = <T extends El['type']>(t: T, p: object) => ({ ...newElement(t, c), ...p }) as Extract<El, { type: T }>
const show = (el: El) => resolveContent(el, { now, serialIndex: 0 }).text

const mono: Measure = (_g, s) => ptToDots(s.sizePt) // 1 em per grapheme
const style: TextStyle = { ...mk('text', {}).style, sizePt: dotsToPt(10), valign: 'top' }
const lines = (t: string, w: number) => layoutText(t, style, { w, h: 200 }, mono).lines.map((l) => l.glyphs.map((g) => g.ch).join(''))

describe('line breaking', () => {
  it('a word wider than the line starts on its own line', () => {
    expect(lines('xx ABCDEFGH', 40)).toEqual(['xx', 'ABCD', 'EFGH'])
  })
  it('a bare CR, U+2028, U+2029 and U+0085 are hard breaks', () => {
    expect(lines('a\rb c d\u0085e\r\nf', 100)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })
  it('a no-break space is kept', () => {
    expect(lines('aaaa b', 40)).toEqual(['aaaa', ' b'])
  })
  it('closing punctuation never starts a line', () => {
    expect(lines('螺丝螺母。', 40)).toEqual(['螺丝螺', '母。'])
    expect(lines('ab cd, e', 50)).toEqual(['ab', 'cd, e'])
  })
})

describe('numbers that are not numbers', () => {
  it('qrLayout survives NaN', () => {
    expect(qrLayout(21, 2, 'auto', NaN)).toEqual({ moduleDots: 1, wDots: 25 })
    expect(qrLayout(21, NaN, NaN, 96)).toEqual({ moduleDots: 1, wDots: 21 })
  })
  it('a serial with absurd digits or fractional start still formats', () => {
    expect(show(mk('serial', { digits: 400, carryOver: false, start: 1 }))).toBe('000000000000001')
    expect(show(mk('serial', { start: 1.4, step: 1, digits: 3 }))).toBe('001')
  })
  it('a time with an impossible offset or date does not print NaN', () => {
    expect(show(mk('time', { offset: { n: 1e15, unit: 'd' } }))).toBe('2026-12-13')
    expect(show(mk('time', { source: 'fixed', fixed: '2026-02-31' }))).toBe('2026-02-28')
  })
  it('bitmap placement treats NaN as 0 instead of blanking the label', () => {
    const b = { w: 2, h: 1, data: new Uint8Array([1, 1]) }
    expect([...fitToHead(b, 2, NaN).data]).toEqual([1, 1])
    expect([...shiftRows(b, NaN).data]).toEqual([1, 1])
    expect(fitToHead(b, NaN, 0).w).toBe(0)
  })
})

describe('tables and files', () => {
  it('duplicate column names in a loaded document are made unique', () => {
    const d = parseDoc({ ...newDoc(), data: { name: 'x', columns: ['名', '名', ''], rows: [['a', 'b', 'c']], checked: [true], previewRow: 0 } })
    expect(d.data!.columns).toEqual(['名', '名_2', '列3'])
  })
  it('a tab-separated paste with a one-cell header is still a table', () => {
    expect(parseTable('清单\nA\t1\nB\t2').rows).toEqual([['A', '1'], ['B', '2']])
  })
})

describe('printer errors', () => {
  it('codes 8 and 9 have their own messages', () => {
    expect(printerError(8)).toEqual({ code: 'no-labels', message: '标签用完或出纸异常，请检查标签卷' })
    expect(printerError(9)).toEqual({ code: 'other', message: '打印机忙，请稍候再试' })
  })
})

describe('store and stock', () => {
  const s = () => useStore.getState()
  beforeEach(() => s().load(newDoc()))

  it('a patch cannot change an element’s id or type', () => {
    s().add(newElement('text', c))
    const { id } = s().doc.elements[0]
    s().update(id, { id: 'other', type: 'shape', x: 7 } as Partial<El>)
    expect(s().doc.elements[0]).toMatchObject({ id, type: 'text', x: 7 })
  })
  it('removing nothing is not an undo step', () => {
    s().remove(['nope'])
    expect(s().canUndo).toBe(false)
  })
  it('a slider left mid-drag does not leak into the next document', () => {
    s().add(newElement('text', c))
    s().updateMany([s().doc.elements[0].id], () => ({ x: 1 }), 'k', true)
    s().load(newDoc())
    s().updateMany([], () => ({}))
    expect(s().canUndo).toBe(false)
  })
  it('横竖 and back returns elements to the same dot when the difference is odd', () => {
    const doc = { ...newDoc(), elements: [{ ...newElement('text', c), x: 10, y: 4 }] }
    doc.label = { ...doc.label, widthMm: 14, lengthMm: 30.125 } // 112 × 241 dots
    const back = withLabel(withLabel(doc, { orientation: 'v' }), { orientation: 'h' })
    expect([back.elements[0].x, back.elements[0].y]).toEqual([10, 4])
  })
})
