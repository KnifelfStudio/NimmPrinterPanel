// '/browser' subpath: the bare specifier's types sit behind a "browser" export condition tsc doesn't use.
import bwipjs from 'bwip-js/browser'
import type { El } from '../model/types'
import { ptToDots } from './units'

export type Ecc = Extract<El, { type: 'qr' }>['ecc']
export type Symbology = Extract<El, { type: 'barcode' }>['symbology']
type Fail = { ok: false; reason: 'empty' | 'invalid' | 'toolong'; message: string }
export type CodeResult =
  | { ok: true; canvas: HTMLCanvasElement | OffscreenCanvas; modules: number; wDots: number; hDots: number }
  | Fail

const fail = (reason: Fail['reason'], message: string): Fail => ({ ok: false, reason, message })

// ---------------------------------------------------------------- pure layer

// bwip-js throws strings/Errors like "bwipp.qrcodeInputTooLong#123: ..."; map to our reasons.
function mapThrow(e: unknown, what: '二维码' | '条码'): Fail {
  const s = String((e as Error)?.message ?? e)
  if (/empty/i.test(s)) return fail('empty', `${what}内容为空`)
  if (/toolong|too long|exceed/i.test(s)) return fail('toolong', `内容过长：超出${what}容量`)
  if (/check ?digit/i.test(s)) return fail('invalid', `${what}内容无效：校验位错误`)
  return fail('invalid', `${what}内容无效`)
}

export type RawQr = { ok: true; size: number; dark: Uint8Array } | Fail

// Module matrix, row-major, 1 = dark. Never throws.
export function rawQr(text: string, ecc: Ecc): RawQr {
  if (text === '') return fail('empty', '二维码内容为空')
  try {
    const r = bwipjs.raw('qrcode', text, `eclevel=${ecc}`)[0] as { pixs: number[]; pixx: number; pixy: number }
    return { ok: true, size: r.pixx, dark: Uint8Array.from(r.pixs) }
  } catch (e) {
    const f = mapThrow(e, '二维码')
    return f.reason === 'toolong' ? fail('toolong', `内容过长：超出二维码容量（纠错等级 ${ecc}）`) : f
  }
}

export function qrStats(text: string, ecc: Ecc): { modules: number; version: number } | null {
  const r = rawQr(text, ecc)
  return r.ok ? { modules: r.size, version: (r.size - 17) / 4 } : null
}

// 'auto' = largest whole dots per module such that symbol + quiet zone fits maxWDots (min 1).
export function qrLayout(modules: number, quiet: number, moduleDots: number | 'auto', maxWDots: number) {
  const total = modules + 2 * (Math.max(0, quiet) || 0)
  const k = moduleDots === 'auto' ? Math.floor(maxWDots / total) : Math.floor(moduleDots)
  const dots = Math.max(1, k || 1) // NaN reads as the smallest
  return { moduleDots: dots, wDots: total * dots }
}

const MAX_VARIABLE_CHARS = 100 // sanity cap for Code 128 / Code 39: far wider than any label anyway

// GS1 check digit for a digit body: weights 3,1,3,1... from the right.
const checkDigit = (body: string) =>
  (10 - ([...body].reverse().reduce((s, d, i) => s + +d * (i % 2 ? 1 : 3), 0) % 10)) % 10

// Fixed-length numeric symbologies take body-only (check digit computed) or full (check verified).
const NUMERIC: Partial<Record<Symbology, { name: string; body: number }>> = {
  ean13: { name: 'EAN-13', body: 12 },
  ean8: { name: 'EAN-8', body: 7 },
  upca: { name: 'UPC-A', body: 11 },
  itf14: { name: 'ITF-14', body: 13 },
}
/** Display names (UI spec 7.6 类型). */
export const NAMES: Record<Symbology, string> = {
  code128: 'Code 128', ean13: 'EAN-13', ean8: 'EAN-8', upca: 'UPC-A', code39: 'Code 39', itf14: 'ITF-14',
}

// Returns the normalised text (check digit appended where it was omitted).
export function validateBarcode(sym: Symbology, text: string): { ok: true; text: string } | Fail {
  if (text === '') return fail('empty', '条码内容为空')
  const num = NUMERIC[sym]
  if (num) {
    if (!/^\d+$/.test(text)) return fail('invalid', `条码内容无效：${num.name} 只能包含数字`)
    if (text.length !== num.body && text.length !== num.body + 1) {
      return fail('invalid', `条码内容无效：${num.name} 需要 ${num.body} 或 ${num.body + 1} 位数字（校验位自动计算）`)
    }
    const body = text.slice(0, num.body)
    const cd = checkDigit(body)
    if (text.length > num.body && +text[num.body] !== cd) {
      return fail('invalid', `条码内容无效：${num.name} 校验位应为 ${cd}`)
    }
    return { ok: true, text: body + cd }
  }
  if (text.length > MAX_VARIABLE_CHARS) return fail('toolong', `内容过长：${NAMES[sym]} 最多 ${MAX_VARIABLE_CHARS} 个字符`)
  if (sym === 'code39' && !/^[0-9A-Z\-. $/+%]+$/.test(text)) {
    return fail('invalid', '条码内容无效：Code 39 只能包含数字、大写字母和 - . 空格 $ / + %')
  }
  if (sym === 'code128' && !/^[\x00-\x7f]+$/.test(text)) {
    return fail('invalid', '条码内容无效：Code 128 只能包含 ASCII 字符')
  }
  return { ok: true, text }
}

// bars: alternating bar/space widths in modules, starting with a bar.
export type RawBarcode = { ok: true; bars: number[]; modules: number; text: string } | Fail

export function rawBarcode(sym: Symbology, text: string): RawBarcode {
  const v = validateBarcode(sym, text)
  if (!v.ok) return v
  try {
    const r = bwipjs.raw({ bcid: sym, text: v.text })[0] as { sbs: number[] }
    return { ok: true, bars: r.sbs, modules: r.sbs.reduce((a, b) => a + b, 0), text: v.text }
  } catch (e) {
    return mapThrow(e, '条码')
  }
}

// heightDots is the bar height; the human-readable row is added below it.
export function barcodeLayout(modules: number, moduleDots: number, heightDots: number, showText: boolean, textSizePt: number) {
  const barH = Math.max(1, Math.round(heightDots))
  const fontDots = Math.max(1, Math.round(ptToDots(textSizePt)))
  return { wDots: modules * moduleDots, barH, fontDots, hDots: barH + (showText ? fontDots + 1 : 0) }
}

// -------------------------------------------------------------- drawing layer

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function surface(w: number, h: number): { canvas: HTMLCanvasElement | OffscreenCanvas; ctx: Ctx } | null {
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas')
    : typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : null
  if (!canvas) return null
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d') as Ctx | null
  if (!ctx) return null
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.fillStyle = '#000'
  return { canvas, ctx }
}
const noCanvas = fail('invalid', '无法创建画布')

export function makeQr(text: string, ecc: Ecc, moduleDots: number | 'auto', quietModules: number, maxWDots: number): CodeResult {
  const q = rawQr(text, ecc)
  if (!q.ok) return q
  const quiet = Math.max(0, quietModules)
  const { moduleDots: k, wDots } = qrLayout(q.size, quiet, moduleDots, maxWDots)
  const s = surface(wDots, wDots)
  if (!s) return noCanvas
  for (let i = 0; i < q.dark.length; i++) {
    if (q.dark[i]) s.ctx.fillRect(((i % q.size) + quiet) * k, (Math.floor(i / q.size) + quiet) * k, k, k)
  }
  return { ok: true, canvas: s.canvas, modules: q.size, wDots, hDots: wDots }
}

export function makeBarcode(
  sym: Symbology, text: string, moduleDots: 1 | 2 | 3 | 4, heightDots: number, showText: boolean, textSizePt: number,
): CodeResult {
  const b = rawBarcode(sym, text)
  if (!b.ok) return b
  const { wDots, barH, fontDots, hDots } = barcodeLayout(b.modules, moduleDots, heightDots, showText, textSizePt)
  const s = surface(wDots, hDots)
  if (!s) return noCanvas
  let x = 0
  b.bars.forEach((w, i) => {
    if (i % 2 === 0) s.ctx.fillRect(x * moduleDots, 0, w * moduleDots, barH)
    x += w
  })
  if (showText) {
    s.ctx.font = `${fontDots}px sans-serif`
    s.ctx.textAlign = 'center'
    s.ctx.textBaseline = 'top'
    s.ctx.fillText(b.text, wDots / 2, barH + 1, wDots)
  }
  return { ok: true, canvas: s.canvas, modules: b.modules, wDots, hDots }
}
