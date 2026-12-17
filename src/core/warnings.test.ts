import { describe, expect, it } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import type { Doc, El } from '../model/types'
import type { Measure } from './textLayout'
import { ptToDots } from './units'
import { computeWarnings, lintRows, lintRowsWithin, type Code, type WarnCtx } from './warnings'

type Of<T extends El['type']> = Extract<El, { type: T }>
const make = <T extends El['type']>(type: T, p: Partial<Of<T>>) => ({ ...newElement(type, { x: 0, y: 0 }), ...p }) as Of<T>
// 12 × 50 mm: as wide as the head (no 不可打印 band), 400 × 96 dots; 安全区 x 4–396, y 4–92.
const doc = (elements: El[], label: Partial<Doc['label']> = {}): Doc =>
  ({ ...newDoc(), label: { ...newDoc().label, widthMm: 12, lengthMm: 50, ...label }, elements })
// CJK one em wide, everything else 0.6 em.
const measure: Measure = (g, s) => ptToDots(s.sizePt) * (/\p{sc=Han}/u.test(g) ? 1 : 0.6)
const CTX: WarnCtx = { headDots: 96, fontsAvailable: () => true }
const run = (d: Doc, c: Partial<WarnCtx> = {}) => computeWarnings(d, { ...CTX, ...c })
const codes = (d: Doc, c: Partial<WarnCtx> = {}) => run(d, c).map((w) => w.code)
const one = (d: Doc, code: Code, c: Partial<WarnCtx> = {}) => {
  const ws = run(d, c).filter((w) => w.code === code)
  expect(ws).toHaveLength(1)
  return ws[0]
}

// A label nothing is wrong with: text, QR (module 3), barcode (3 mm bars, quiet zones clear), all in the 安全区.
const cleanText = () => make('text', { id: 't', x: 10, y: 10, w: 96, h: 48, text: '花椒' })
const cleanQr = () => make('qr', { id: 'q', x: 120, y: 10, w: 75, h: 75, text: 'https://a.b', module: 3, quiet: 2 })
const cleanBc = () => make('barcode', { id: 'b', x: 240, y: 10, w: 114, h: 42, text: '0042', module: 2 }) // 24-dot bars
const clean = () => doc([cleanText(), cleanQr(), cleanBc()])

describe('computeWarnings', () => {
  it('a clean label has no warnings (with a measure, fonts and columns too)', () => {
    expect(run(clean())).toEqual([])
    expect(run(clean(), { measure, columns: ['品名'] })).toEqual([])
  })

  it('never mutates the document', () => {
    const d = doc([...clean().elements, make('qr', { text: '' }), make('text', { text: '{缺}', x: 500 })],
      { widthMm: 14 })
    const before = structuredClone(d)
    run(d, { measure, columns: [] })
    expect(d).toEqual(before)
  })

  describe('geometry', () => {
    it('OFF_LABEL: an element entirely right of the label, and nothing else for it', () => {
      const d = doc([cleanText(), make('shape', { id: 's', x: 420, y: 10, w: 40, h: 20 })])
      expect(run(d)).toEqual([{ elementId: 's', level: 'info', code: 'OFF_LABEL', message: '元素在标签外，不会打印' }])
    })
    it('OUT_PRINTABLE: crossing the label edge, or into the 不可打印 band; not also IN_MARGIN', () => {
      expect(codes(doc([make('shape', { x: -10, y: 10, w: 40, h: 20 })]))).toEqual(['OUT_PRINTABLE'])
      // 14 mm stock: 240 × 112, printable y 8–104
      const band = doc([make('shape', { x: 20, y: 2, w: 40, h: 20 })], { widthMm: 14, lengthMm: 30 })
      expect(one(band, 'OUT_PRINTABLE').message).toBe('部分内容在可打印区域外，将被裁掉')
      expect(codes(band)).not.toContain('IN_MARGIN')
    })
    it('the band uses ctx.headDots: a 14 mm stock on a 112-dot head has none', () => {
      const d = doc([make('shape', { x: 20, y: 6, w: 40, h: 20 })], { widthMm: 14, lengthMm: 30 })
      expect(codes(d, { headDots: 112 })).toEqual([])
    })
    it('IN_MARGIN: inside the label but outside the 安全区', () => {
      expect(one(doc([make('shape', { id: 's', x: 1, y: 10, w: 40, h: 20 })]), 'IN_MARGIN')).toEqual(
        { elementId: 's', level: 'info', code: 'IN_MARGIN', message: '太靠近边缘，走纸偏差时可能被裁掉' })
    })
    it('a quarter-turned element is judged by its rotated bounds', () => {
      // 80 × 10 turned 90° about its centre shows as 10 × 80 at y 15–95: below the 安全区 (92)
      expect(codes(doc([make('shape', { x: 100, y: 50, w: 80, h: 10, angle: 90 })]))).toEqual(['IN_MARGIN'])
      expect(codes(doc([make('shape', { x: 100, y: 40, w: 80, h: 10, angle: 90 })]))).toEqual([])
    })
    it('zero size, NaN and Infinity geometry: no throw, one BAD_GEOMETRY and nothing else for the element', () => {
      for (const p of [{ w: 0 }, { h: 0 }, { w: -5 }, { x: NaN }, { y: Infinity }, { w: Infinity }, { angle: NaN }]) {
        const d = doc([make('qr', { id: 'z', text: '', x: 500, y: 10, w: 20, h: 20, ...p })])
        expect(run(d)).toEqual([{ elementId: 'z', level: 'warn', code: 'BAD_GEOMETRY', message: '元素尺寸或位置无效，不会打印' }])
      }
    })
    it('a NaN label size never throws', () => {
      expect(() => run(doc([cleanText(), cleanQr()], { widthMm: NaN }))).not.toThrow()
    })
  })

  describe('label', () => {
    it('WIDER_THAN_HEAD: label-level (elementId null), band per long edge = (stock − head) / 2', () => {
      expect(one(doc([], { widthMm: 14 }), 'WIDER_THAN_HEAD')).toEqual({
        elementId: null, level: 'info', code: 'WIDER_THAN_HEAD', message: '标签比打印头宽，上下各 1.0 mm 不会打印',
      })
      expect(one(doc([], { widthMm: 14, orientation: 'v' }), 'WIDER_THAN_HEAD').message).toBe('标签比打印头宽，左右各 1.0 mm 不会打印')
      expect(codes(doc([], { widthMm: 12 }))).toEqual([])
      expect(codes(doc([], { widthMm: 10 }))).toEqual([])
    })
    it('a label far wider than the head: no crash, the band grows', () => {
      const d = doc([cleanText()], { widthMm: 50 })
      expect(one(d, 'WIDER_THAN_HEAD').message).toBe('标签比打印头宽，上下各 19.0 mm 不会打印')
      expect(codes(d)).toContain('OUT_PRINTABLE') // the text at y 10 sits in the 152-dot band
    })
  })

  describe('text', () => {
    const text = (sizePt: number, t = '花椒', more: Partial<Of<'text'>> = {}) =>
      doc([make('text', { x: 10, y: 10, w: 200, h: 60, text: t, ...more, style: { ...cleanText().style, sizePt, ...more.style } })])
    it('3 pt → TEXT_TINY (警告), not also TEXT_SMALL', () => {
      expect(codes(text(3))).toEqual(['TEXT_TINY'])
      expect(one(text(3), 'TEXT_TINY')).toMatchObject({ level: 'warn', message: '字号过小，笔画会粘连' })
      expect(codes(text(3, 'Abc'))).toEqual(['TEXT_TINY'])
    })
    it('TEXT_SMALL: em < 16 dots with CJK, < 12 Latin-only, with the size in mm', () => {
      expect(one(text(5), 'TEXT_SMALL')).toMatchObject({ level: 'info', message: '字号偏小（≈1.8 mm），打印后可能难以辨认' })
      expect(codes(text(5, 'Abc 123'))).toEqual([]) // 14.1 dots is fine for Latin
      expect(codes(text(4, 'Abc 123'))).toEqual(['TEXT_SMALL'])
      expect(codes(text(4, 'Abc'))).not.toContain('TEXT_TINY')
      expect(codes(text(6))).toEqual([]) // 16.9 dots
    })
    it('empty text has no size warning', () => {
      expect(codes(text(3, ''))).toEqual([])
    })
    it('TEXT_OVERFLOW only with a measure; 自动缩小 that fits clears it', () => {
      const long = text(12, '花椒花椒花椒花椒花椒', { w: 60, h: 40 })
      expect(codes(long)).toEqual([])
      expect(one(long, 'TEXT_OVERFLOW', { measure })).toMatchObject({ level: 'info', message: '文字超出文本框' })
      const fit = text(12, '花椒', { w: 40, h: 30, style: { autoFit: true } as never })
      expect(codes(fit, { measure })).toEqual([])
    })
    it('自动缩小 judges the size it lands on', () => {
      // 10 CJK in a 60-wide box shrinks below 16 dots
      const d = text(12, '花椒花椒花椒花椒花椒', { w: 60, h: 60, style: { autoFit: true } as never })
      expect(codes(d, { measure })).toContain('TEXT_SMALL')
    })
    it('an Infinity size with 自动缩小 does not hang', () => {
      expect(() => run(text(Infinity, '花椒', { style: { autoFit: true } as never }), { measure })).not.toThrow()
    })
    it('FONT_MISSING (错误) names the family; time and serial too', () => {
      const d = doc([{ ...cleanText(), style: { ...cleanText().style, font: '没有这个字体' } },
        make('serial', { id: 's', x: 120, y: 10, w: 96, h: 48 })])
      const ws = run(d, { fontsAvailable: (f) => f !== '没有这个字体' && f !== 'PingFang SC' })
      expect(ws.filter((w) => w.code === 'FONT_MISSING')).toEqual([
        { elementId: 't', level: 'error', code: 'FONT_MISSING', message: '缺少字体 没有这个字体，已用默认字体代替' },
        { elementId: 's', level: 'error', code: 'FONT_MISSING', message: '缺少字体 PingFang SC，已用默认字体代替' },
      ])
    })
  })

  describe('FIELD_MISSING', () => {
    const d = () => doc([{ ...cleanText(), text: '品名：{品名} {缺}' }, { ...cleanQr(), text: '{缺}{也缺}' }])
    it('{缺} not in the columns → 错误, one per element listing its tokens', () => {
      expect(run(d(), { columns: ['品名'] }).filter((w) => w.code === 'FIELD_MISSING')).toEqual([
        { elementId: 't', level: 'error', code: 'FIELD_MISSING', message: '字段 {缺} 不在数据源中' },
        { elementId: 'q', level: 'error', code: 'FIELD_MISSING', message: '字段 {缺}、{也缺} 不在数据源中' },
      ])
    })
    it('only when a data source exists (ctx.columns defined)', () => {
      expect(codes(d())).not.toContain('FIELD_MISSING')
      expect(codes(d(), { columns: ['品名', '缺', '也缺'] })).not.toContain('FIELD_MISSING')
    })
  })

  describe('QR', () => {
    const qr = (p: Partial<Of<'qr'>>) => doc([{ ...cleanQr(), ...p }])
    it('module 3 is fine; module 2 → QR_SMALL 提示; module 1 → QR_SMALL 警告', () => {
      expect(codes(qr({ module: 3 }))).toEqual([])
      expect(one(qr({ module: 2, w: 50, h: 50 }), 'QR_SMALL')).toMatchObject({ level: 'info', message: '二维码模块偏小（0.25 mm），手机可能扫不出' })
      expect(one(qr({ module: 1, w: 25, h: 25 }), 'QR_SMALL')).toMatchObject({ level: 'warn', message: '二维码模块偏小（0.125 mm），手机可能扫不出' })
    })
    it('自动 uses the module the box allows', () => {
      expect(codes(qr({ module: 'auto', w: 75, h: 75 }))).toEqual([])
      expect(one(qr({ module: 'auto', w: 60, h: 60 }), 'QR_SMALL').level).toBe('info') // 60 / 25 → 2
    })
    it('empty text → EMPTY_CODE (错误) and nothing about modules', () => {
      expect(run(qr({ text: '' }))).toEqual([{ elementId: 'q', level: 'error', code: 'EMPTY_CODE', message: '二维码内容为空' }])
    })
    it('text too long for the symbol → QR_INVALID (错误)', () => {
      expect(one(qr({ text: 'x'.repeat(3000), ecc: 'H' }), 'QR_INVALID')).toMatchObject({ level: 'error', message: expect.stringContaining('内容过长') })
    })
    it('QR_QUIET: another element over the quiet zone', () => {
      const over = make('shape', { x: 190, y: 40, w: 20, h: 10 }) // QR box 120–195
      expect(one(doc([cleanQr(), over]), 'QR_QUIET')).toMatchObject({ elementId: 'q', level: 'info', message: '二维码四周留白被遮挡' })
      const beside = make('shape', { x: 196, y: 40, w: 20, h: 10 })
      expect(codes(doc([cleanQr(), beside]))).toEqual([])
    })
    it('a hollow 边框 around the QR does not touch its quiet zone; a filled one does', () => {
      const frame = make('shape', { x: 4, y: 4, w: 392, h: 88, strokeDots: 2, fill: false })
      expect(codes(doc([frame, cleanQr()]))).toEqual([])
      expect(codes(doc([{ ...frame, fill: true }, cleanQr()]))).toContain('QR_QUIET')
      // an ellipse's stroke cuts through its bounding box's corners: a QR in the corner touches it
      const ellipse = { ...frame, shape: 'ellipse' as const }
      expect(codes(doc([ellipse, cleanQr()]))).toEqual([])
      expect(codes(doc([ellipse, { ...cleanQr(), x: 10 }]))).toEqual(['QR_QUIET'])
      expect(codes(doc([frame, { ...cleanQr(), x: 10 }]))).toEqual([])
    })
    it('a 边框样式 inks a band as deep as its pattern, and is hollow even with 填充 on', () => {
      const frame = make('shape', { x: 4, y: 4, w: 392, h: 88, strokeDots: 2, fill: false, border: 'scallop' })
      expect(codes(doc([frame, cleanQr()]))).toContain('QR_QUIET') // the scallops reach the QR's quiet zone
      const small = make('qr', { id: 'q', x: 160, y: 30, w: 40, h: 40, text: 'a', module: 1, quiet: 2 })
      expect(codes(doc([frame, small]))).not.toContain('QR_QUIET')
      expect(codes(doc([{ ...frame, fill: true }, small]))).not.toContain('QR_QUIET')
      expect(codes(doc([{ ...frame, border: 'none', fill: true }, small]))).toContain('QR_QUIET')
    })
    it('a QR over the label edge is OUT_PRINTABLE only, not also QR_QUIET', () => {
      expect(codes(qr({ x: -20 }))).toEqual(['OUT_PRINTABLE'])
    })
  })

  describe('barcode', () => {
    const bc = (p: Partial<Of<'barcode'>>) => doc([{ ...cleanBc(), ...p }])
    it('EAN-13 with letters → BC_INVALID (错误) with the reason, and nothing else about bars', () => {
      expect(run(bc({ symbology: 'ean13', text: 'ABC123', module: 1 }))).toEqual([{
        elementId: 'b', level: 'error', code: 'BC_INVALID', message: '条码内容无效：EAN-13 只能包含数字',
      }])
      expect(one(bc({ symbology: 'ean13', text: '123' }), 'BC_INVALID').message).toContain('EAN-13 需要 12 或 13 位数字')
    })
    it('empty → EMPTY_CODE (错误)', () => {
      expect(run(bc({ text: '' }))).toEqual([{ elementId: 'b', level: 'error', code: 'EMPTY_CODE', message: '条码内容为空' }])
    })
    it('BC_THIN: module 1 → 警告', () => {
      expect(one(bc({ module: 1, w: 57 }), 'BC_THIN')).toMatchObject({ level: 'warn', message: '条码线条过细（0.125 mm），多数扫码器无法识别' })
    })
    it('a freshly created barcode (default content, centred on the default label) has no warnings', () => {
      const d = { ...newDoc(), elements: [newElement('barcode', { x: 120, y: 56 })] } // 14 × 30 mm: 240 × 112
      expect(run(d).filter((w) => w.elementId)).toEqual([])
    })
    it('BC_SHORT: bars under 3 mm → 提示', () => {
      expect(one(bc({ h: 41 }), 'BC_SHORT')).toMatchObject({ level: 'info', message: '条码过矮，可能难以扫描' })
      expect(codes(bc({ showText: false, h: 24 }))).toEqual([])
    })
    it('BC_QUIET: an element within 10 modules of either end, or the label edge cutting the zone', () => {
      const msg = { elementId: 'b', level: 'info', code: 'BC_QUIET', message: '条码两侧留白不足' }
      expect(run(doc([cleanBc(), make('shape', { x: 225, y: 20, w: 10, h: 10 })]))).toContainEqual(msg)
      expect(run(doc([cleanBc(), make('shape', { x: 360, y: 20, w: 10, h: 10 })]))).toContainEqual(msg)
      expect(codes(doc([cleanBc(), make('shape', { x: 200, y: 20, w: 10, h: 10 })]))).toEqual([])
      expect(run(bc({ x: 270 }))).toEqual([msg]) // right zone 384–404 runs off the 400-dot label
    })
    it('BC_QUIET follows a quarter turn: the zones move to the ends of the turned bars', () => {
      // 'v' label 96 × 400. 114 × 42 turned 90° shows at x 27–69, y 114–228; its zones are y 94–114 and 228–248.
      const turned = { ...cleanBc(), x: -9, y: 150, angle: 90 }
      expect(codes(doc([turned, make('shape', { x: 75, y: 150, w: 10, h: 10 })], { orientation: 'v' }))).toEqual([])
      expect(codes(doc([turned, make('shape', { x: 30, y: 100, w: 10, h: 10 })], { orientation: 'v' }))).toEqual(['BC_QUIET'])
    })
  })

  it('IMAGE_PLACEHOLDER: an image with no picture yet (错误)', () => {
    expect(run(doc([make('image', { id: 'i', x: 10, y: 10, w: 40, h: 40 })]))).toEqual([
      { elementId: 'i', level: 'error', code: 'IMAGE_PLACEHOLDER', message: '还没有选择图片，将打印占位图案' },
    ])
    expect(codes(doc([make('image', { x: 10, y: 10, w: 40, h: 40, blobId: 'b1' })]))).toEqual([])
  })

  it('each warning appears at most once per element and code', () => {
    const d = doc([make('qr', { text: '', x: -30, y: -30, w: 40, h: 40, module: 1 }), make('barcode', { text: 'é', x: 390, y: 90, w: 10, h: 10, module: 1 }),
      make('text', { text: '{缺}', x: -5, y: 90, w: 20, h: 20 })], { widthMm: 14 })
    const ws = run(d, { measure, columns: [] })
    expect(new Set(ws.map((w) => `${w.elementId}:${w.code}`)).size).toBe(ws.length)
  })
})

describe('data rows (ctx.row, lintRows)', () => {
  // EAN-13 bound to {编号}: 95 modules × 2 = 190 dots; the box fits it exactly.
  const ean = () => make('barcode', { id: 'b', x: 100, y: 10, w: 190, h: 42, symbology: 'ean13', text: '{编号}', module: 2 })
  const name = () => make('text', { id: 't', x: 10, y: 10, w: 80, h: 48, text: '{品名}' }) // two CJK fit
  const withRows = (els: El[], rows: string[][]): Doc =>
    ({ ...doc(els), data: { name: 't', columns: ['品名', '编号'], rows, checked: rows.map(() => true), previewRow: 0 } })
  const good = '690123456789' // 12 digits: check digit computed
  const rowCtx = (d: Doc, i: number): Partial<WarnCtx> =>
    ({ columns: d.data!.columns, row: Object.fromEntries(d.data!.columns.map((c, k) => [c, d.data!.rows[i][k]])) })

  it('codes are validated against the row value, not the literal {列名}', () => {
    const d = withRows([ean()], [['花椒', good], ['八角', '12AB']])
    expect(codes(d, { columns: ['品名', '编号'] })).toContain('BC_INVALID') // no row: "{编号}" is not digits
    expect(codes(d, rowCtx(d, 0))).toEqual([])
    expect(one(d, 'BC_INVALID', rowCtx(d, 1)).message).toBe('条码内容无效：EAN-13 只能包含数字')
  })

  it('FIELD_EMPTY: a token whose cell is blank (提示); a code that ends up empty says EMPTY_CODE instead', () => {
    const d = withRows([name(), ean()], [[' ', '']])
    expect(run(d, rowCtx(d, 0))).toEqual([
      { elementId: 't', level: 'info', code: 'FIELD_EMPTY', message: '字段 {品名} 为空' },
      { elementId: 'b', level: 'error', code: 'EMPTY_CODE', message: '条码内容为空' },
    ])
  })

  it('CODE_WIDER: a row whose barcode is wider than the box; a fixed-module QR bigger than its box', () => {
    const c128 = make('barcode', { id: 'b', x: 100, y: 10, w: 114, h: 42, text: '{编号}', module: 2 }) // fits "0042"
    const d = withRows([c128], [['', '0042'], ['', 'ABCDEFGH']])
    expect(codes(d, rowCtx(d, 0))).toEqual([])
    expect(one(d, 'CODE_WIDER', rowCtx(d, 1))).toMatchObject({ level: 'warn', message: expect.stringMatching(/^条码比元素框宽 \d+(\.\d)? mm，将超出框外$/) })
    const q = withRows([{ ...cleanQr(), text: 'https://a.b/{编号}' }], [['', '1'], ['', 'x'.repeat(40)]])
    expect(codes(q, rowCtx(q, 0))).toEqual([])
    expect(one(q, 'CODE_WIDER', rowCtx(q, 1)).message).toBe('二维码比元素框大，将超出框外')
  })

  it('lintRows: an EAN-13 bound to a column with one bad row flags exactly that row', () => {
    const rows = [['花椒', good], ['八角', '123'], ['孜然', good]]
    expect(lintRows(withRows([name(), ean()], rows), CTX)).toEqual([{
      row: 1, elementId: 'b', level: 'error', code: 'BC_INVALID',
      message: '条码内容无效：EAN-13 需要 12 或 13 位数字（校验位自动计算）',
    }])
    // with a measure, text fit per row too (UI spec 5.3: "⚠ 文字超出文本框")
    const long = withRows([name(), ean()], [...rows, ['孜然粉末调味料', good]])
    expect(lintRows(long, { ...CTX, measure }).map((w) => [w.row, w.code])).toEqual([[1, 'BC_INVALID'], [3, 'TEXT_OVERFLOW']])
  })

  it('lintRows: empty cells → FIELD_EMPTY; only the rows asked for; no data or nothing bound → none', () => {
    const d = withRows([name(), ean()], [['', good], ['八角', good], ['', good]])
    expect(lintRows(d, CTX).map((w) => [w.row, w.code])).toEqual([[0, 'FIELD_EMPTY'], [2, 'FIELD_EMPTY']])
    expect(lintRows(d, CTX, [2]).map((w) => w.row)).toEqual([2])
    expect(lintRows(doc([name()]), CTX)).toEqual([])
    expect(lintRows(withRows([cleanText(), cleanBc()], [['', 'x']]), CTX)).toEqual([])
  })

  it('lintRows leaves FIELD_MISSING and geometry to computeWarnings; FIELD_MISSING needs columns', () => {
    const d = withRows([{ ...name(), text: '{品牌}', x: -20 }], [['花椒', good]])
    expect(lintRows(d, { ...CTX, columns: d.data!.columns })).toEqual([])
    expect(codes(d, { columns: d.data!.columns })).toEqual(['OUT_PRINTABLE', 'FIELD_MISSING'])
    expect(codes(d)).toEqual(['OUT_PRINTABLE'])
  })

  it('lintRowsWithin: stops once the time budget is spent (at least one row), reports how many rows it checked', () => {
    const d = withRows([name(), ean()], Array.from({ length: 10 }, (_, i) => [i === 1 ? '' : '花椒', i === 5 ? '1' : good]))
    let t = 0
    const clock = () => t++ // every row costs 1 ms
    expect(lintRowsWithin(d, CTX, [0, 1, 2, 3, 4, 5, 6], 3, clock)).toEqual({ warnings: lintRows(d, CTX, [1]), checked: 3 })
    t = 0
    expect(lintRowsWithin(d, CTX, [5, 6], 0, clock)).toMatchObject({ checked: 1, warnings: [{ row: 5, code: 'BC_INVALID' }] })
    expect(lintRowsWithin(d, CTX, [0, 1, 5], 1e9)).toEqual({ warnings: lintRows(d, CTX, [0, 1, 5]), checked: 3 })
  })

  it('lintRows over 5 000 rows stays quick', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => [i % 2 ? '花椒' : '八角', String(690123456789 + i)])
    const t0 = performance.now()
    expect(lintRows(withRows([name(), ean()], rows), { ...CTX, measure })).toEqual([])
    expect(performance.now() - t0).toBeLessThan(3000)
  })
})
