// The warnings engine (UI spec 8): one pure pass over the document — no DOM, the document is never changed, and
// nothing here blocks printing (D11). It feeds the canvas badges, the status-bar pill, the right panel and the
// print-dialog checklist.
import { printArea, safeArea } from '../canvas/snap'
import type { Doc, El } from '../model/types'
import { barsOf, bounds, type Box } from './arrange'
import { borderBand, bordered } from './borders'
import { qrLayout, rawBarcode, rawQr } from './codes'
import { resolveContent, rowRecord, tokensOf } from './resolve'
import { layoutText, type Measure } from './textLayout'
import { dotsToMm, fmtMm, labelSizeDots, mmToDots, ptToDots } from './units'

/** 提示 / 警告 / 错误 (UI spec 8). */
export type Level = 'info' | 'warn' | 'error'
const LEVEL = {
  OUT_PRINTABLE: 'info', IN_MARGIN: 'info', OFF_LABEL: 'info', TEXT_SMALL: 'info', TEXT_TINY: 'warn', TEXT_OVERFLOW: 'info',
  QR_SMALL: 'info', QR_QUIET: 'info', QR_INVALID: 'error', BC_THIN: 'warn', BC_SHORT: 'info', BC_QUIET: 'info',
  BC_INVALID: 'error', EMPTY_CODE: 'error', CODE_WIDER: 'warn', IMAGE_PLACEHOLDER: 'error', FONT_MISSING: 'error',
  FIELD_MISSING: 'error', FIELD_EMPTY: 'info',
  WIDER_THAN_HEAD: 'info', BAD_GEOMETRY: 'warn',
} satisfies Record<string, Level>
export type Code = keyof typeof LEVEL
/** `elementId` is null for the label itself (WIDER_THAN_HEAD). */
export type Warning = { elementId: string | null; level: Level; code: Code; message: string }
export type WarnCtx = {
  headDots: number
  fontsAvailable: (family: string) => boolean
  /** True when an image's stored data is gone. */
  imageMissing?: (blobId: string) => boolean
  /** The data source's columns; undefined without a data source, and then `{列名}` tokens aren't checked. */
  columns?: string[]
  /** The data row content is checked with (the preview row); without one, tokens stay literal `{列名}`. */
  row?: Record<string, string>
  /** Text measure (as the canvas draws): without it TEXT_OVERFLOW isn't judged and 自动缩小 counts as the set size. */
  measure?: Measure
  now?: Date
}

const EPS = 1e-6
const QUIET = 10 // barcode quiet zone, modules each side (UI spec 7.6)
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u
const within = (a: Box, b: Box) =>
  a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.w <= b.x + b.w + EPS && a.y + a.h <= b.y + b.h + EPS
const overlap = (a: Box, b: Box) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > EPS && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > EPS
const sane = (e: El) => [e.x, e.y, e.w, e.h, e.angle].every(Number.isFinite) && e.w > 0 && e.h > 0

// A rect in `e`'s unrotated frame, as it shows on the label: turned with `e` about `e`'s centre.
function turned(r: Box, e: El): Box {
  const a = (e.angle * Math.PI) / 180
  const dx = r.x + r.w / 2 - (e.x + e.w / 2)
  const dy = r.y + r.h / 2 - (e.y + e.h / 2)
  const cx = e.x + e.w / 2 + dx * Math.cos(a) - dy * Math.sin(a)
  const cy = e.y + e.h / 2 + dx * Math.sin(a) + dy * Math.cos(a)
  return bounds({ x: cx - r.w / 2, y: cy - r.h / 2, w: r.w, h: r.h, angle: e.angle })
}

// Does `o`'s ink reach `r`? Its bounds do, except the hollow of an unfilled, unturned rect or ellipse (a 边框).
// ponytail: 圆角 is treated as a square-cornered rect, and turned shapes as solid boxes.
function touches(o: El, r: Box): boolean {
  const b = bounds(o)
  if (!overlap(b, r)) return false
  if (o.type !== 'shape' || o.shape === 'line' || o.angle % 90 !== 0) return true
  // A 边框样式 is never filled; its ink is a band as deep as the pattern.
  const framed = bordered(o)
  if (o.fill && !framed) return true
  const s = framed ? borderBand(o.border, o.w, o.h, o.strokeDots) : o.strokeDots
  const inner = { x: b.x + s, y: b.y + s, w: b.w - 2 * s, h: b.h - 2 * s }
  if (o.shape !== 'ellipse') return !within(r, inner)
  const [cx, cy, rx, ry] = [inner.x + inner.w / 2, inner.y + inner.h / 2, inner.w / 2, inner.h / 2]
  return [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]
    .some(([x, y]) => !(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1))
}

/**
 * Everything worth telling the user about `doc` (UI spec 8): the label's own warnings first, then each element's
 * in z-order, at most one per element and code. An element with zero or non-finite geometry (BAD_GEOMETRY) or
 * entirely off the label (OFF_LABEL) gets that one warning only: it prints nothing either way.
 */
export function computeWarnings(doc: Doc, ctx: WarnCtx): Warning[] {
  const out: Warning[] = []
  const { label } = doc
  const cut = mmToDots(label.widthMm) - ctx.headDots
  if (cut > 0) {
    const where = label.orientation === 'h' ? '上下' : '左右'
    out.push({ elementId: null, level: LEVEL.WIDER_THAN_HEAD, code: 'WIDER_THAN_HEAD', message: `标签比打印头宽，${where}各 ${fmtMm(Math.floor(cut / 2))} mm 不会打印` })
  }
  const L = { x: 0, y: 0, ...labelSizeDots(label) }
  const P = printArea(label, ctx.headDots)
  const S = safeArea(label, ctx.headDots)
  const others = doc.elements.filter(sane)
  const now = ctx.now ?? new Date()
  const cols = ctx.columns && Object.fromEntries(ctx.columns.map((c) => [c, '']))
  const { row } = ctx

  for (const e of doc.elements) {
    const add = (code: Code, message: string, level: Level = LEVEL[code]) => out.push({ elementId: e.id, level, code, message })
    // BAD_GEOMETRY and OFF_LABEL end the element's checks: it prints nothing, so its font, {列名} tokens and content
    // (FONT_MISSING, FIELD_MISSING, code errors) can't matter — one warning per element that won't print.
    if (!sane(e)) {
      add('BAD_GEOMETRY', '元素尺寸或位置无效，不会打印')
      continue
    }
    const b = bounds(e)
    if (!overlap(b, L)) {
      add('OFF_LABEL', '元素在标签外，不会打印')
      continue
    }
    const clipped = !within(b, P)
    if (clipped) add('OUT_PRINTABLE', '部分内容在可打印区域外，将被裁掉')
    else if (!within(b, S)) add('IN_MARGIN', '太靠近边缘，走纸偏差时可能被裁掉')
    // A code's quiet zone: cut by the label edge (already said, if the element itself is clipped) or inked by another.
    const crowded = (z: Box) => (!clipped && !within(z, L)) || others.some((o) => o !== e && touches(o, z))
    if (cols) {
      const miss = resolveContent(e, { row: cols, now, serialIndex: 0 }).unknownTokens
      if (miss.length) add('FIELD_MISSING', `字段 ${miss.map((t) => `{${t}}`).join('、')} 不在数据源中`)
    }
    // What the canvas shows: the row's values (no row: tokens stay literal).
    const text = resolveContent(e, { row, now, serialIndex: 0 }).text
    // A blank cell; a code left with no content at all says EMPTY_CODE instead.
    const blank = row && 'text' in e ? tokensOf(e.text).filter((t) => Object.hasOwn(row, t) && !row[t].trim()) : []
    if (blank.length && (e.type === 'text' || text)) add('FIELD_EMPTY', `字段 ${blank.map((t) => `{${t}}`).join('、')} 为空`)

    switch (e.type) {
      case 'text': case 'time': case 'serial': {
        if (!ctx.fontsAvailable(e.style.font)) add('FONT_MISSING', `缺少字体 ${e.style.font}，已用默认字体代替`)
        if (!text.trim()) break
        const lay = ctx.measure && layoutText(text, e.style, e, ctx.measure)
        const em = lay ? lay.fontDots : ptToDots(e.style.sizePt) // 自动缩小: the size it lands on
        const cjk = CJK.test(text)
        if (em < (cjk ? 12 : 9)) add('TEXT_TINY', '字号过小，笔画会粘连')
        else if (em < (cjk ? 16 : 12)) add('TEXT_SMALL', `字号偏小（≈${dotsToMm(em).toFixed(1)} mm），打印后可能难以辨认`)
        if (lay?.overflow) add('TEXT_OVERFLOW', '文字超出文本框')
        break
      }
      case 'qr': {
        const q = rawQr(text, e.ecc)
        if (!q.ok) {
          add(q.reason === 'empty' ? 'EMPTY_CODE' : 'QR_INVALID', q.message)
          break
        }
        const { moduleDots: k, wDots } = qrLayout(q.size, e.quiet, e.module, Math.min(e.w, e.h))
        if (wDots > Math.min(e.w, e.h)) add('CODE_WIDER', '二维码比元素框大，将超出框外')
        if (k < 3) add('QR_SMALL', `二维码模块偏小（${dotsToMm(k)} mm），手机可能扫不出`, k < 2 ? 'warn' : 'info')
        // symbol + quiet zone, centred in the box as LabelBitmap draws it
        const z = { x: e.x + Math.floor((e.w - wDots) / 2), y: e.y + Math.floor((e.h - wDots) / 2), w: wDots, h: wDots }
        if (crowded(turned(z, e))) add('QR_QUIET', '二维码四周留白被遮挡')
        break
      }
      case 'barcode': {
        const r = rawBarcode(e.symbology, text)
        if (!r.ok) {
          add(r.reason === 'empty' ? 'EMPTY_CODE' : 'BC_INVALID', r.message)
          break
        }
        if (e.module === 1) add('BC_THIN', '条码线条过细（0.125 mm），多数扫码器无法识别')
        if (barsOf(e) < mmToDots(3)) add('BC_SHORT', '条码过矮，可能难以扫描')
        const w = r.modules * e.module
        // The box is sized from one row (D10, fitCode); a longer value prints wider, centred, never scaled.
        if (w > e.w) add('CODE_WIDER', `条码比元素框宽 ${fmtMm(w - e.w)} mm，将超出框外`)
        const q = QUIET * e.module
        const x0 = e.x + Math.floor((e.w - w) / 2) // the bars, centred in the box
        if ([x0 - q, x0 + w].some((x) => crowded(turned({ x, y: e.y, w: q, h: e.h }, e)))) add('BC_QUIET', '条码两侧留白不足')
        break
      }
      case 'image':
        if (!e.blobId) add('IMAGE_PLACEHOLDER', '还没有选择图片，将打印占位图案')
        else if (ctx.imageMissing?.(e.blobId)) add('IMAGE_PLACEHOLDER', '图片丢失或无法读取，将打印占位图案')
    }
  }
  return out
}

/** Codes that depend on a data row's values: what lintRows checks per row (UI spec 5.3: text fit, code validity). */
const ROW_CODES = new Set<Code>(['TEXT_OVERFLOW', 'QR_INVALID', 'BC_INVALID', 'EMPTY_CODE', 'CODE_WIDER', 'FIELD_EMPTY'])
const bound = (e: El) => 'text' in e && tokensOf(e.text).length > 0
/** True when `w` is one lintRows reports per row instead (a row-dependent code on an element bound to a column). */
export const perRow = (doc: Doc, w: Warning) =>
  ROW_CODES.has(w.code) && doc.elements.some((e) => e.id === w.elementId && bound(e))

export type RowWarning = Warning & { row: number }

/**
 * Per-row warnings (UI spec 5.3 data drawer ⚠, 9.7 checklist): each data row (or just `rows`, by index) through the
 * row-dependent checks of the elements bound to a column. Label, geometry and FIELD_MISSING stay with
 * computeWarnings. ponytail: re-renders every bound element per row (≈ms each); fine for thousands of rows.
 */
export function lintRows(doc: Doc, ctx: WarnCtx, rows?: number[]): RowWarning[] {
  const els = doc.elements.filter(bound)
  if (!doc.data?.rows.length || !els.length) return []
  const d = { ...doc, elements: els }
  return (rows ?? doc.data.rows.map((_, i) => i)).flatMap((i) => computeWarnings(d, { ...ctx, row: rowRecord(doc, i) })
    .filter((w) => ROW_CODES.has(w.code)).map((w) => ({ ...w, row: i })))
}

/**
 * lintRows over `rows` in order until `ms` is spent (always at least one row): a big batch (QR re-encodes ≈1 ms a row)
 * can't stall the print dialog. `checked` < rows.length means the rest went unchecked ("仅检查前 N 行").
 */
export function lintRowsWithin(doc: Doc, ctx: WarnCtx, rows: number[], ms: number, now = () => performance.now()) {
  const start = now()
  const warnings: RowWarning[] = []
  let checked = 0
  for (const i of rows) {
    if (checked && now() - start >= ms) break
    warnings.push(...lintRows(doc, ctx, [i]))
    checked++
  }
  return { warnings, checked }
}
