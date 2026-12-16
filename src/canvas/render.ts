import { StaticCanvas } from 'fabric'
import { fromImageData, mirrorH, type Bitmap1 } from '../core/bitmap'
import { resolveContent, type ResolveCtx } from '../core/resolve'
import { labelSizeDots, ptToDots } from '../core/units'
import type { Doc } from '../model/types'
import { loadImages } from './images'
import { createObject } from './objects/factory'
import { fontCss } from './objects/LabelText'

/** Waits for every font the text elements use (UI spec 16.2 Fonts). System/unknown families resolve at once. */
export async function loadFonts(doc: Doc, ctx: ResolveCtx): Promise<void> {
  await Promise.all(doc.elements.map(el => 'style' in el
    ? document.fonts.load(fontCss(el.style, ptToDots(el.style.sizePt)), resolveContent(el, ctx).text || undefined).catch(() => [])
    : []))
}

/**
 * The one raster pipeline for preview, thumbnail and print (UI spec 16.3 steps 1–4): resolve content →
 * StaticCanvas(W×H) at zoom 1 on white → render → threshold (luminance < 128 = black) → mirror if label.mirror.
 */
export async function renderBitmap(
  doc: Doc, opts: { row?: Record<string, string>; serialIndex?: number; now: Date },
): Promise<Bitmap1> {
  const { w, h } = labelSizeDots(doc.label)
  if (!(w > 0 && h > 0)) return { w: Math.max(0, w || 0), h: Math.max(0, h || 0), data: new Uint8Array(0) }
  const ctx: ResolveCtx = { row: opts.row, now: opts.now, serialIndex: opts.serialIndex ?? 0 }
  await Promise.all([loadFonts(doc, ctx), loadImages(doc)])
  const canvas = new StaticCanvas(undefined, {
    width: w, height: h, enableRetinaScaling: false, imageSmoothingEnabled: false,
    backgroundColor: '#fff', renderOnAddRemove: false,
  })
  try {
    canvas.add(...doc.elements.map(el => createObject(el, ctx)))
    canvas.renderAll()
    const b = fromImageData(canvas.getContext().getImageData(0, 0, w, h))
    return doc.label.mirror ? mirrorH(b) : b
  } finally {
    await canvas.dispose()
  }
}
