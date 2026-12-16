// Dev-only page script for /smoke.html (driven by tools/smoke-render.mjs). Not part of the app.
// Renders a sample 14×30 mm label through the real pipeline and exposes the 1-bit result on `window`.
import type { Bitmap1 } from '../core/bitmap'
import { renderBitmap } from '../canvas/render'
import { newDoc, newElement } from '../model/defaults'
import type { Doc, El, TextStyle } from '../model/types'

type Box = { x: number; y: number; w: number; h: number }

function el(type: El['type'], id: string, box: Box, o: object = {}, style: Partial<TextStyle> = {}): El {
  const e = newElement(type, { x: 0, y: 0 })
  return { ...e, ...box, ...o, id, ...('style' in e && { style: { ...e.style, ...style } }) } as El
}

const doc: Doc = {
  ...newDoc(),
  elements: [
    el('qr', 'qr', { x: 1, y: 1, w: 60, h: 60 }, { text: 'https://example.com' }),
    el('barcode', 'barcode', { x: 2, y: 64, w: 114, h: 38 }, { text: '0042' }),
    el('text', 'title', { x: 64, y: 1, w: 174, h: 32 }, { text: '花椒 Pepper' }, { sizePt: 9, bold: true, underline: true }),
    el('text', 'invert', { x: 64, y: 36, w: 106, h: 24 }, { text: '开封 OPEN' },
      { sizePt: 7, color: 'invert', align: 'center' }),
    el('shape', 'rect', { x: 174, y: 36, w: 36, h: 24 }, { shape: 'rect', strokeDots: 2 }),
    el('serial', 'serial', { x: 176, y: 38, w: 32, h: 20 }, {}, { sizePt: 6, align: 'center' }),
    el('text', 'vertical', { x: 214, y: 36, w: 24, h: 72 }, { text: '竖排字' }, { sizePt: 7, vertical: true }),
    el('shape', 'ellipse', { x: 120, y: 64, w: 36, h: 36 }, { shape: 'ellipse', strokeDots: 2 }),
    el('shape', 'round', { x: 160, y: 64, w: 50, h: 36 }, { shape: 'round', strokeDots: 1, dashed: true }),
    el('time', 'time', { x: 162, y: 70, w: 46, h: 24 }, { format: 'MM-dd' },
      { sizePt: 8, autoFit: true, align: 'center', strike: true }),
    el('shape', 'line', { x: 120, y: 106, w: 118, h: 2 }, { shape: 'line', strokeDots: 2 }),
  ],
}

const SCALE = 4
const out = document.getElementById('out')!

function draw(b: Bitmap1, caption: string): HTMLCanvasElement {
  const img = new ImageData(Math.max(1, b.w), Math.max(1, b.h))
  b.data.forEach((v, i) => img.data.set(v ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4))
  const one = Object.assign(document.createElement('canvas'), { width: b.w, height: b.h })
  one.getContext('2d')!.putImageData(img, 0, 0)
  const big = Object.assign(document.createElement('canvas'), { width: b.w * SCALE, height: b.h * SCALE })
  const g = big.getContext('2d')!
  g.imageSmoothingEnabled = false
  g.drawImage(one, 0, 0, big.width, big.height)
  const fig = document.createElement('figure')
  fig.style.margin = '0'
  fig.append(big, Object.assign(document.createElement('figcaption'), { textContent: caption }))
  out.append(fig)
  return big
}

let first: HTMLCanvasElement | undefined

/** Renders `doc` with a label patch, draws it on the page and returns the bitmap as text ('#' = black). */
async function render(label: Partial<Doc['label']> = {}) {
  const d = { ...doc, label: { ...doc.label, ...label } }
  const b = await renderBitmap(d, { now: new Date(2026, 11, 13), serialIndex: 0 })
  const shown = draw(b, `${b.w}×${b.h} ${JSON.stringify(label)}`)
  first ??= shown
  let blackCount = 0
  for (const v of b.data) blackCount += v
  const ascii = Array.from({ length: b.h }, (_, y) =>
    Array.from(b.data.subarray(y * b.w, (y + 1) * b.w), v => (v ? '#' : '.')).join('')).join('\n')
  const boxes = Object.fromEntries(d.elements.map(e => [e.id, { x: e.x, y: e.y, w: e.w, h: e.h }]))
  return { w: b.w, h: b.h, blackCount, ascii, boxes }
}

type Detector = { detect(s: CanvasImageSource): Promise<{ format: string; rawValue: string }[]> }
const BD = (globalThis as unknown as { BarcodeDetector?: new (o: object) => Detector }).BarcodeDetector

/** Scans the first (4× scaled) render with Chrome's BarcodeDetector; null where the API is missing. */
async function decode() {
  if (!BD || !first) return null
  const r = await new BD({ formats: ['qr_code', 'code_128'] }).detect(first)
  return r.map(({ format, rawValue }) => ({ format, rawValue }))
}

Object.assign(window, { __render: render, __decode: decode, __result: await render() })
