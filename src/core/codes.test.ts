import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  barcodeLayout, makeBarcode, makeQr, qrLayout, qrStats, rawBarcode, rawQr, validateBarcode,
} from './codes'
import { ptToDots } from './units'

describe('rawQr / qrStats', () => {
  it('empty text -> ok:false empty (Chinese message)', () => {
    expect(rawQr('', 'M')).toEqual({ ok: false, reason: 'empty', message: '二维码内容为空' })
  })
  it('10 000 chars -> ok:false toolong, no exception', () => {
    const r = rawQr('x'.repeat(10000), 'M')
    expect(r).toMatchObject({ ok: false, reason: 'toolong' })
    expect(r.ok ? '' : r.message).toContain('内容过长')
  })
  it('returns a size x size 0/1 matrix', () => {
    const r = rawQr('https://example.com', 'M')
    if (!r.ok) throw new Error('fail')
    expect(r.size).toBe(25)
    expect(r.dark).toHaveLength(25 * 25)
    expect(r.dark.every((v) => v === 0 || v === 1)).toBe(true)
    // finder pattern: top-left 7x7 ring is dark
    expect([...r.dark.slice(0, 7)]).toEqual([1, 1, 1, 1, 1, 1, 1])
  })
  it('handles CJK content', () => {
    expect(rawQr('螺丝 M6', 'L').ok).toBe(true)
  })
  // The brief says 'https://a.b' is 25 modules, but 11 bytes fit QR v1-M (14 bytes max) = 21 modules.
  // 25 modules (v2-M, up to 26 bytes) is what 'https://example.com' needs.
  it('qrStats picks the smallest version', () => {
    expect(qrStats('https://a.b', 'M')).toEqual({ modules: 21, version: 1 })
    expect(qrStats('https://example.com', 'M')).toEqual({ modules: 25, version: 2 })
  })
  it('qrStats is null for empty / over-capacity content', () => {
    expect(qrStats('', 'M')).toBeNull()
    expect(qrStats('x'.repeat(10000), 'L')).toBeNull()
  })
  it('higher ecc never gives a smaller symbol', () => {
    const t = 'https://example.com/s/0042?x=1234567890'
    const m = (e: 'L' | 'M' | 'Q' | 'H') => qrStats(t, e)!.modules
    expect(m('L')).toBeLessThan(m('H'))
  })
})

describe('qrLayout', () => {
  it('auto = largest whole dots per module that fits incl. quiet zone', () => {
    // 25 + 2*2 = 29 modules
    expect(qrLayout(25, 2, 'auto', 96)).toEqual({ moduleDots: 3, wDots: 87 })
    expect(qrLayout(25, 2, 'auto', 116)).toEqual({ moduleDots: 4, wDots: 116 })
    expect(qrLayout(25, 2, 'auto', 115)).toEqual({ moduleDots: 3, wDots: 87 })
  })
  it('auto never goes below 1 dot', () => {
    expect(qrLayout(177, 4, 'auto', 20)).toEqual({ moduleDots: 1, wDots: 185 })
  })
  it('explicit module size is used as given (min 1), quiet 0 allowed', () => {
    expect(qrLayout(25, 2, 5, 10)).toEqual({ moduleDots: 5, wDots: 145 })
    expect(qrLayout(25, 0, 0, 10)).toEqual({ moduleDots: 1, wDots: 25 })
  })
})

describe('validateBarcode', () => {
  const bad = (s: Parameters<typeof validateBarcode>[0], t: string, reason = 'invalid') => {
    const r = validateBarcode(s, t)
    expect(r).toMatchObject({ ok: false, reason })
    return r.ok ? '' : r.message
  }
  it('empty content -> empty for every symbology', () => {
    for (const s of ['code128', 'ean13', 'ean8', 'upca', 'code39', 'itf14'] as const) bad(s, '', 'empty')
  })
  it('EAN-13: letters invalid, wrong length invalid', () => {
    expect(bad('ean13', '12345678901X')).toContain('EAN-13 只能包含数字')
    expect(bad('ean13', '12345')).toContain('12 或 13 位')
    expect(bad('ean13', '12345678901234')).toContain('12 或 13 位')
  })
  it('EAN-13: 12 digits get the check digit computed, 13 digits must be correct', () => {
    expect(validateBarcode('ean13', '590123412345')).toEqual({ ok: true, text: '5901234123457' })
    expect(validateBarcode('ean13', '5901234123457')).toEqual({ ok: true, text: '5901234123457' })
    expect(bad('ean13', '5901234123450')).toContain('校验位')
  })
  it('EAN-8 / UPC-A / ITF-14 lengths and check digits', () => {
    expect(validateBarcode('ean8', '9638507')).toEqual({ ok: true, text: '96385074' })
    expect(validateBarcode('upca', '01234567890')).toEqual({ ok: true, text: '012345678905' })
    expect(validateBarcode('itf14', '1234567890123')).toEqual({ ok: true, text: '12345678901231' })
    bad('ean8', '96385070'); bad('upca', '0123456789'); bad('itf14', '123456789012')
    bad('itf14', 'ABCDEFGHIJKLMN')
  })
  it('Code 39: uppercase, digits and - . space $ / + % only', () => {
    expect(validateBarcode('code39', 'AB-12 .$/+%')).toEqual({ ok: true, text: 'AB-12 .$/+%' })
    expect(bad('code39', 'ab')).toContain('Code 39')
  })
  it('Code 128: any ASCII, rejects non-ASCII', () => {
    expect(validateBarcode('code128', 'Ab-0042~ !')).toEqual({ ok: true, text: 'Ab-0042~ !' })
    expect(bad('code128', '花椒')).toContain('ASCII')
  })
  it('variable-length symbologies cap absurd lengths as toolong', () => {
    expect(bad('code128', 'A'.repeat(10000), 'toolong')).toContain('内容过长')
    bad('code39', 'A'.repeat(10000), 'toolong')
  })
})

describe('rawBarcode / barcodeLayout', () => {
  it('Code 128 "AB" is 57 modules; width in dots = modules x module', () => {
    const r = rawBarcode('code128', 'AB')
    if (!r.ok) throw new Error('fail')
    expect(r.modules).toBe(57)
    expect(r.bars.reduce((a, b) => a + b, 0)).toBe(57)
    expect(barcodeLayout(r.modules, 2, 20, true, 6).wDots).toBe(114)
  })
  it('EAN-13 5901234123457 is 95 modules; 12-digit form gives the same bars', () => {
    const a = rawBarcode('ean13', '5901234123457')
    const b = rawBarcode('ean13', '590123412345')
    if (!a.ok || !b.ok) throw new Error('fail')
    expect(a.modules).toBe(95)
    expect(b.bars).toEqual(a.bars)
    expect(b.text).toBe('5901234123457')
  })
  it('invalid / empty / too long come back as ok:false, never throw', () => {
    expect(rawBarcode('ean13', '12345678901X')).toMatchObject({ ok: false, reason: 'invalid' })
    expect(rawBarcode('code128', '')).toMatchObject({ ok: false, reason: 'empty' })
    expect(rawBarcode('code128', 'A'.repeat(10000))).toMatchObject({ ok: false, reason: 'toolong' })
  })
  it('layout: text row = font dots + 1 gap, none without text', () => {
    const font = Math.round(ptToDots(6))
    expect(barcodeLayout(57, 2, 20, true, 6)).toMatchObject({ wDots: 114, barH: 20, hDots: 20 + font + 1 })
    expect(barcodeLayout(57, 2, 20, false, 6)).toMatchObject({ wDots: 114, barH: 20, hDots: 20 })
  })
})

// jsdom has no canvas: record the 2D calls on a fake context instead.
function fakeCtx() {
  const ctx = { fillRect: vi.fn(), fillText: vi.fn(), imageSmoothingEnabled: true, fillStyle: '', font: '', textAlign: '', textBaseline: '' }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  return ctx
}
afterEach(() => vi.restoreAllMocks())

describe('makeQr / makeBarcode (drawing layer, fake context)', () => {
  it('failures return before touching a canvas', () => {
    const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    expect(makeQr('', 'M', 'auto', 2, 96)).toMatchObject({ ok: false, reason: 'empty' })
    expect(makeQr('x'.repeat(10000), 'M', 'auto', 2, 96)).toMatchObject({ ok: false, reason: 'toolong' })
    expect(makeBarcode('ean13', '12345678901X', 2, 20, true, 6)).toMatchObject({ ok: false, reason: 'invalid' })
    expect(spy).not.toHaveBeenCalled()
  })
  it('QR: 1 canvas px = 1 dot, quiet zone as padding, smoothing off, one rect per dark module', () => {
    const ctx = fakeCtx()
    const r = makeQr('https://example.com', 'M', 'auto', 2, 96)
    if (!r.ok) throw new Error('fail')
    expect(r).toMatchObject({ modules: 25, wDots: 87, hDots: 87 })
    expect(r.canvas.width).toBe(87)
    expect(r.canvas.height).toBe(87)
    expect(ctx.imageSmoothingEnabled).toBe(false)
    const raw = rawQr('https://example.com', 'M')
    if (!raw.ok) throw new Error('fail')
    const dark = raw.dark.reduce((a, b) => a + b, 0)
    expect(ctx.fillRect).toHaveBeenCalledTimes(1 + dark) // background + modules
    expect(ctx.fillRect).toHaveBeenNthCalledWith(1, 0, 0, 87, 87)
    // first dark module (0,0) is offset by the 2-module quiet zone: 2*3 dots
    expect(ctx.fillRect).toHaveBeenNthCalledWith(2, 6, 6, 3, 3)
  })
  it('barcode: width = bar modules x module dots, text row below the bars', () => {
    const ctx = fakeCtx()
    const r = makeBarcode('code128', 'AB', 2, 20, true, 6)
    if (!r.ok) throw new Error('fail')
    const font = Math.round(ptToDots(6))
    expect(r).toMatchObject({ modules: 57, wDots: 114, hDots: 20 + font + 1 })
    expect([r.canvas.width, r.canvas.height]).toEqual([114, 20 + font + 1])
    expect(ctx.fillText).toHaveBeenCalledWith('AB', 57, 21, 114)
    // every bar is module-aligned and as tall as heightDots
    const bars = ctx.fillRect.mock.calls.slice(1)
    expect(bars.every(([x, y, w, h]) => y === 0 && h === 20 && x % 2 === 0 && w % 2 === 0)).toBe(true)
  })
  it('barcode without text is exactly heightDots tall; EAN-13 shows the computed check digit', () => {
    const ctx = fakeCtx()
    const r = makeBarcode('ean13', '590123412345', 1, 24, false, 6)
    if (!r.ok) throw new Error('fail')
    expect(r).toMatchObject({ modules: 95, wDots: 95, hDots: 24 })
    expect(ctx.fillText).not.toHaveBeenCalled()
    makeBarcode('ean13', '590123412345', 1, 24, true, 6)
    expect(ctx.fillText.mock.calls[0][0]).toBe('5901234123457')
  })
  it('no 2D context available -> ok:false, not an exception', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    expect(makeQr('abc', 'L', 'auto', 2, 96)).toMatchObject({ ok: false })
    expect(makeBarcode('code128', 'abc', 2, 20, false, 6)).toMatchObject({ ok: false })
  })
})
