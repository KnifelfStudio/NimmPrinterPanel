import { describe, expect, it } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import type { Doc, El } from '../model/types'
import { resolveContent, rowRecord, tokensOf } from './resolve'

const c = { x: 50, y: 50 }
const now = new Date(2026, 11, 13, 14, 5, 9) // 2026-12-13 14:05:09 local, a Sunday
const ctx = (o: Partial<Parameters<typeof resolveContent>[1]> = {}) => ({ now, serialIndex: 0, ...o })
const mk = <T extends El['type']>(t: T, patch: Partial<Extract<El, { type: T }>>) =>
  ({ ...newElement(t, c), ...patch }) as Extract<El, { type: T }>

describe('tokens (text / qr / barcode)', () => {
  it('substitutes {列名} from the row', () => {
    const el = mk('text', { text: '品名：{品名}' })
    expect(resolveContent(el, ctx({ row: { 品名: '螺丝' } }))).toEqual({ text: '品名：螺丝', unknownTokens: [] })
  })
  it('keeps unknown tokens literal and reports each once', () => {
    const el = mk('text', { text: '{缺} {品名} {缺}' })
    expect(resolveContent(el, ctx({ row: { 品名: 'x' } }))).toEqual({ text: '{缺} x {缺}', unknownTokens: ['缺'] })
  })
  it('empty cell -> empty string, not unknown', () => {
    const el = mk('text', { text: '[{a}]' })
    expect(resolveContent(el, ctx({ row: { a: '' } }))).toEqual({ text: '[]', unknownTokens: [] })
  })
  it('without a row every token is unknown', () => {
    const el = mk('qr', { text: 'id={编号}' })
    expect(resolveContent(el, ctx())).toEqual({ text: 'id={编号}', unknownTokens: ['编号'] })
  })
  it('works for barcode, and does not treat Object.prototype keys as columns', () => {
    const el = mk('barcode', { text: '{编号}{constructor}' })
    expect(resolveContent(el, ctx({ row: { 编号: '0042' } }))).toEqual({ text: '0042{constructor}', unknownTokens: ['constructor'] })
  })
  it('no tokens / braces without a name pass through', () => {
    expect(resolveContent(mk('text', { text: 'a {} b' }), ctx({ row: {} })).text).toBe('a {} b')
  })
  it('image and shape resolve to nothing', () => {
    expect(resolveContent(newElement('shape', c), ctx())).toEqual({ text: '', unknownTokens: [] })
  })
})

describe('time', () => {
  const t = (patch: Partial<Extract<El, { type: 'time' }>>) => resolveContent(mk('time', patch), ctx()).text
  it('formats yyyy MM dd HH mm ss from the print time', () => {
    expect(t({ format: 'yyyy-MM-dd HH:mm:ss' })).toBe('2026-12-13 14:05:09')
  })
  it('keeps literal CJK text in the format; EEE is the weekday', () => {
    expect(t({ format: 'MM月dd日' })).toBe('12月13日')
    expect(t({ format: 'EEE' })).toBe('星期日')
  })
  it('applies +1 day offset', () => {
    expect(t({ format: 'yyyy-MM-dd', offset: { n: 1, unit: 'd' } })).toBe('2026-12-14')
  })
  it('offsets cross month and year boundaries', () => {
    expect(t({ format: 'yyyy-MM-dd', offset: { n: 19, unit: 'd' } })).toBe('2027-01-01')
    expect(t({ format: 'yyyy-MM-dd', offset: { n: -13, unit: 'd' } })).toBe('2026-11-30')
    expect(t({ format: 'yyyy-MM-dd', offset: { n: 2, unit: 'm' } })).toBe('2027-02-13')
    expect(t({ format: 'yyyy-MM-dd', offset: { n: 1, unit: 'y' } })).toBe('2027-12-13')
  })
  it('month offset clamps to the last day of the month', () => {
    const fixed = '2026-01-31'
    expect(t({ source: 'fixed', fixed, format: 'yyyy-MM-dd', offset: { n: 1, unit: 'm' } })).toBe('2026-02-28')
  })
  it("source 'fixed' uses el.fixed (date or datetime-local), as local time", () => {
    expect(t({ source: 'fixed', fixed: '2020-02-29', format: 'yyyy-MM-dd' })).toBe('2020-02-29')
    expect(t({ source: 'fixed', fixed: '2020-02-29T07:08', format: 'HH:mm' })).toBe('07:08')
  })
  it("'fixed' with a missing/garbage value falls back to now", () => {
    expect(t({ source: 'fixed', fixed: undefined, format: 'yyyy' })).toBe('2026')
    expect(t({ source: 'fixed', fixed: 'nope', format: 'yyyy' })).toBe('2026')
  })
  it('wraps prefix and suffix', () => {
    expect(t({ format: 'yyyy', prefix: '开封 ', suffix: ' 前' })).toBe('开封 2026 前')
  })
})

describe('serial', () => {
  const s = (patch: Partial<Extract<El, { type: 'serial' }>>, serialIndex: number) =>
    resolveContent(mk('serial', patch), ctx({ serialIndex })).text
  it('prefix + zero-padded start + index*step + suffix', () => {
    expect(s({ start: 1, step: 1, digits: 3, prefix: 'A-' }, 2)).toBe('A-003')
    expect(s({ start: 10, step: 5, digits: 4, suffix: '#' }, 3)).toBe('0025#')
  })
  it('carryOver=false wraps within digits', () => {
    expect(s({ start: 999, step: 1, digits: 3, carryOver: false }, 1)).toBe('000')
    expect(s({ start: 998, step: 3, digits: 3, carryOver: false }, 1)).toBe('001')
  })
  it('carryOver=true grows past digits', () => {
    expect(s({ start: 999, step: 1, digits: 3, carryOver: true }, 1)).toBe('1000')
  })
  it('negative steps wrap upward when not carrying over', () => {
    expect(s({ start: 1, step: -1, digits: 3, carryOver: false }, 2)).toBe('999')
  })
  it('unknown-token list is empty', () => {
    expect(resolveContent(mk('serial', {}), ctx()).unknownTokens).toEqual([])
  })
})

describe('rowRecord / tokensOf', () => {
  it('maps a data row to {column: value}; missing cells are empty; no row index → undefined', () => {
    const doc: Doc = { ...newDoc(), data: { name: 't', columns: ['品名', '编号'], rows: [['花椒']], checked: [], previewRow: 0 } }
    expect(rowRecord(doc, 0)).toEqual({ 品名: '花椒', 编号: '' })
    expect(rowRecord(doc, 1)).toBeUndefined()
    expect(rowRecord(doc, undefined)).toBeUndefined()
    expect(rowRecord(newDoc(), 0)).toBeUndefined()
  })
  it('tokensOf lists each {name} once, in order', () => {
    expect(tokensOf('{a}-{b} {a} {}')).toEqual(['a', 'b'])
    expect(tokensOf('plain')).toEqual([])
  })
})
