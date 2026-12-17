import { Ellipse, FabricObject, Rect } from 'fabric'
import { bordered, renderBorder } from '../../core/borders'
import { barcodeLayout, makeBarcode, makeQr, type CodeResult } from '../../core/codes'
import { resolveContent, type ResolveCtx } from '../../core/resolve'
import { mmToDots } from '../../core/units'
import type { Base, El } from '../../model/types'
import { bitmapCanvas, imageOf, processImage } from '../images'
import { LabelBitmap, type Source } from './LabelBitmap'
import { LabelLine, dash, stroke } from './LabelLine'
import { LabelText } from './LabelText'

const classOf = (el: El): new () => FabricObject => {
  switch (el.type) {
    case 'text': case 'time': case 'serial': return LabelText
    case 'qr': case 'barcode': case 'image': return LabelBitmap
    case 'shape': return bordered(el) ? LabelBitmap :  el.shape === 'ellipse' ? Ellipse : el.shape === 'line' ? LabelLine : Rect
  }
}

/** False when `el` now needs another class (e.g. 矩形 → 椭圆): sync must recreate the object. */
export const sameKind = (obj: FabricObject, el: El) => obj.constructor === classOf(el)

// Fabric centres strokes on the path, so Rect/Ellipse paths are inset by the stroke: the outer edge then
// sits on the element box and a 1-dot stroke covers exactly 1 dot (UI spec 16.2).
// A 边框样式 is a bitmap that fills the box: no stroke to make room for.
const inset = (el: El) => (el.type === 'shape' && el.shape !== 'line' && !bordered(el) ? stroke(el.strokeDots) : 0)

// A quarter turn swaps the box's axes about its centre: with w−h odd the turned box would sit on half dots and
// smear 1-dot features (barcode bars measured 3/5/7 dots instead of 4/6). Nudge the centre half a dot instead.
const nudge = (angle: number, w: number, h: number) => (Math.abs(angle % 180) === 90 && (w - h) % 2 !== 0 ? 0.5 : 0)

const SHORT = { empty: '内容为空', invalid: '内容无效', toolong: '内容过长' } as const
const code = (r: CodeResult): Source => (r.ok ? r : { ok: false, message: SHORT[r.reason] })

export function createObject(el: El, ctx: ResolveCtx): FabricObject {
  const obj = new (classOf(el))()
  updateObject(obj, el, ctx)
  return obj
}

/** Syncs geometry and content from the model. `obj` must be `sameKind` as `el`. */
export function updateObject(obj: FabricObject, el: El, ctx: ResolveCtx): void {
  const s = inset(el)
  const n = nudge(el.angle, el.w, el.h)
  obj.set({
    // Centre origin: rotation/flip about the box centre; the model x/y/w/h is the unrotated box.
    originX: 'center', originY: 'center', left: el.x + el.w / 2 + n, top: el.y + el.h / 2 + n,
    width: Math.max(0, el.w - s), height: Math.max(0, el.h - s), scaleX: 1, scaleY: 1,
    angle: el.angle, flipX: el.flipX, flipY: el.flipY, objectCaching: false, strokeWidth: s,
  })
  const text = () => resolveContent(el, ctx).text
  switch (el.type) {
    case 'text': case 'time': case 'serial':
      Object.assign(obj as LabelText, { el, text: text() })
      break
    case 'qr': {
      const t = text()
      const max = Math.min(el.w, el.h)
      ;(obj as LabelBitmap).setSource(JSON.stringify(['qr', t, el.ecc, el.module, el.quiet, max]),
        () => code(makeQr(t, el.ecc, el.module, el.quiet, max)))
      break
    }
    case 'barcode': {
      // el.h is the whole box: the bars get what the text row leaves. A row that doesn't fit is dropped, and
      // a box too low for 1-dot bars draws nothing (empty placeholder, clipped to the box), never a spill.
      const t = text()
      const { hDots, barH } = barcodeLayout(0, 1, el.h, true, el.textSizePt)
      const showText = el.showText && el.h > hDots - barH
      const bars = showText ? el.h - (hDots - barH) : el.h
      ;(obj as LabelBitmap).setSource(JSON.stringify(['bc', el.symbology, t, el.module, bars, showText, el.textSizePt]),
        () => (bars < 1 ? { ok: false, message: '' } : code(makeBarcode(el.symbology, t, el.module, bars, showText, el.textSizePt))))
      break
    }
    case 'image': {
      const img = imageOf(el.blobId)
      ;(obj as LabelBitmap).original = img ?? undefined
      ;(obj as LabelBitmap).setSource(JSON.stringify(['img', el.blobId, !!img, img === null, el.w, el.h, el.mode, el.threshold, el.invert]),
        () => (img
          ? { ok: true, canvas: bitmapCanvas(processImage(img, el.w, el.h, el.mode, el.threshold, el.invert)) }
          : { ok: false, message: img === null ? '图片丢失' : '图片' }))
      break
    }
    case 'shape':
      if (obj instanceof LabelBitmap) {
        // 边框样式: drawn for the box as it is; stretched while a handle is dragged. Transparent off the pattern,
        // so what sits under the frame still shows.
        const { border, w, h, strokeDots } = el
        Object.assign(obj, { stretch: true })
        obj.setSource(JSON.stringify(['border', border, w, h, strokeDots]),
          () => ({ ok: true, canvas: bitmapCanvas(renderBorder(border, w, h, strokeDots), false) }))
        break
      }
      if (obj instanceof LabelLine) {
        Object.assign(obj, { strokeDots: el.strokeDots, dashed: el.dashed })
        break
      }
      obj.set({ stroke: '#000', fill: el.fill ? '#000' : null, strokeUniform: true, strokeDashArray: el.dashed ? dash(s) : null })
      if (obj instanceof Ellipse) obj.set({ rx: obj.width / 2, ry: obj.height / 2 })
      if (obj instanceof Rect) {
        const r = el.shape === 'round' ? Math.max(0, mmToDots(el.radiusMm) - s / 2) : 0
        obj.set({ rx: r, ry: r })
      }
  }
  obj.setCoords()
}

/**
 * Reads a (possibly dragged/scaled) object back into model geometry: scale baked into whole-dot w/h (the
 * stroke doesn't scale; w/h ≥ 1), position rounded to whole dots, angle to a whole 0–359 (UI spec 16.1).
 * Pure: `updateObject` resets scale.
 */
export function bakeGeometry(obj: FabricObject, el: El): Pick<Base, 'x' | 'y' | 'w' | 'h' | 'angle' | 'flipX' | 'flipY'> {
  const s = inset(el)
  const w = Math.max(1, Math.round(obj.width * obj.scaleX + s))
  const h = Math.max(1, Math.round(obj.height * obj.scaleY + s))
  const angle = ((Math.round(obj.angle) % 360) + 360) % 360
  const n = nudge(angle, w, h)
  return { x: Math.round(obj.left - n - w / 2), y: Math.round(obj.top - n - h / 2), w, h, angle, flipX: obj.flipX, flipY: obj.flipY }
}
