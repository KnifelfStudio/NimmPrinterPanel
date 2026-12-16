import { FabricObject } from 'fabric'

/** Stroke width in whole dots, at least 1 (0, negative or NaN would give a zero-length dash loop). */
export const stroke = (s: number) => Math.max(1, Math.round(s) || 0)

/** 虚线 pattern in dots, scaled with the stroke ([4, 3] at 1 dot). Shared with the Rect/Ellipse dash array. */
export const dash = (s: number) => [4 * stroke(s), 3 * stroke(s)]

/** 直线: a bar `strokeDots` thick along the box width, centred across it; dashed = repeated rects (UI spec 16.2). */
export class LabelLine extends FabricObject {
  static type = 'LabelLine'
  declare strokeDots: number
  declare dashed: boolean

  _render(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this
    const s = stroke(this.strokeDots)
    const y = -h / 2 + Math.floor((h - s) / 2)
    const [on, off] = this.dashed ? dash(s) : [w, 0]
    ctx.fillStyle = '#000'
    for (let x = 0; x < w; x += on + off) ctx.fillRect(-w / 2 + x, y, Math.min(on, w - x), s)
  }
}
