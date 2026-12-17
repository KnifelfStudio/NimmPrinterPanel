import { barcodeLayout } from '../core/codes'
import { mmToDots } from '../core/units'
import type { Base, Doc, El, TextStyle } from './types'

const id = () => crypto.randomUUID()

export const newDoc = (): Doc => ({
  id: id(), name: '未命名标签', updatedAt: Date.now(),
  // N1 density range is 1-3, default 2 (n1-protocol-facts.md)
  label: { widthMm: 14, lengthMm: 30, material: 'clear', orientation: 'h', density: 2, mirror: false },
  elements: [],
})

const textStyle = (): TextStyle => ({
  font: /Windows/.test(navigator.userAgent) ? 'Microsoft YaHei' : 'PingFang SC', sizePt: 12, autoFit: false,
  bold: false, italic: false, underline: false, strike: false, vertical: false,
  color: 'black', align: 'left', valign: 'middle', letterMm: 0, lineMm: 0, wordWrap: true,
})

type Sized = { w: number; h: number }

// Default boxes are in dots (8/mm); placed so the box is centred on `c`. Text-like boxes are 42 tall: one 1.2 em line
// of the default 12 pt (40.6 dots) fits, so a new element isn't TEXT_OVERFLOW.
export function newElement(type: El['type'], c: { x: number; y: number }): El {
  const base = (s: Sized): Base => ({
    id: id(), x: Math.round(c.x - s.w / 2), y: Math.round(c.y - s.h / 2), w: s.w, h: s.h,
    angle: 0, flipX: false, flipY: false, locked: false,
  })
  switch (type) {
    case 'text':
      return { ...base({ w: 96, h: 42 }), type, text: '文本', style: textStyle() } satisfies El
    case 'time':
      return {
        ...base({ w: 160, h: 42 }), type, format: 'yyyy-MM-dd', source: 'print',
        offset: { n: 0, unit: 'd' }, prefix: '', suffix: '', style: textStyle(),
      } satisfies El
    case 'serial':
      return {
        ...base({ w: 96, h: 42 }), type, start: 1, step: 1, digits: 3, prefix: '', suffix: '',
        carryOver: true, continueAfterPrint: true, style: textStyle(),
      } satisfies El
    case 'qr':
      return { ...base({ w: 80, h: 80 }), type, text: 'https://example.com', ecc: 'L', module: 'auto', quiet: 2 } satisfies El
    case 'barcode': {
      // "0042" = 57 modules x 2 dots wide; el.h is the whole box: 3 mm (24 dot) bars, the BC_SHORT minimum (UI spec 8),
      // + the 6 pt text row
      const { wDots, hDots } = barcodeLayout(57, 2, mmToDots(3), true, 6)
      return {
        ...base({ w: wDots, h: hDots }), type, symbology: 'code128', text: '0042',
        module: 2, showText: true, textSizePt: 6,
      } satisfies El
    }
    case 'image':
      return { ...base({ w: 80, h: 80 }), type, blobId: '', mode: 'dither', threshold: 128, invert: false } satisfies El
    case 'shape':
      return {
        ...base({ w: 80, h: 40 }), type, shape: 'rect', strokeDots: 2, dashed: false, fill: false, radiusMm: 1, border: 'none',
      } satisfies El
  }
}
