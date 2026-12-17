import { FabricObject } from 'fabric'

export type Source = { ok: true; canvas: CanvasImageSource & { width: number; height: number } } | { ok: false; message: string }

/**
 * QR, barcode and image elements: draws a ready-made 1 px = 1 dot canvas, unscaled and centred on whole
 * dots (UI spec 16.2). A failed source renders as a hatched placeholder with a short message.
 */
export class LabelBitmap extends FabricObject {
  static type = 'LabelBitmap'
  private key?: string
  private make: () => Source = () => ({ ok: false, message: '' })
  private src?: Source
  /** An image element's original, drawn smoothly while a handle is dragged (UI spec 16.2). */
  original?: CanvasImageSource
  /** Without an original: draw the ready canvas stretched while a handle is dragged (边框样式). */
  stretch?: boolean

  /** `make` runs lazily at the next render, and only if `key` (its inputs) changed since the last call. */
  setSource(key: string, make: () => Source) {
    if (key === this.key) return
    this.key = key
    this.make = make
    this.src = undefined
  }

  _render(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this
    const scaled = this.scaleX !== 1 || this.scaleY !== 1
    if (this.original && scaled) {
      ctx.imageSmoothingEnabled = true
      ctx.drawImage(this.original, -w / 2, -h / 2, w, h)
      return
    }
    ctx.imageSmoothingEnabled = false
    const src = (this.src ??= this.make())
    if (this.stretch && scaled && src.ok) return ctx.drawImage(src.canvas, -w / 2, -h / 2, w, h)
    if (!src.ok) return hatch(ctx, w, h, src.message)
    const { canvas: c } = src
    ctx.drawImage(c, -w / 2 + Math.floor((w - c.width) / 2), -h / 2 + Math.floor((h - c.height) / 2))
  }
}

function hatch(ctx: CanvasRenderingContext2D, w: number, h: number, message: string) {
  const x0 = -w / 2
  const y0 = -h / 2
  ctx.save()
  ctx.beginPath()
  ctx.rect(x0, y0, w, h)
  ctx.clip()
  ctx.strokeStyle = '#000'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let d = 0; d < w + h; d += 6) {
    ctx.moveTo(x0 + d, y0)
    ctx.lineTo(x0 + d - h, y0 + h)
  }
  ctx.rect(x0 + 0.5, y0 + 0.5, w - 1, h - 1)
  ctx.stroke()
  if (message) {
    ctx.font = '12px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const tw = Math.ceil(ctx.measureText(message).width)
    ctx.fillStyle = '#fff'
    ctx.fillRect(-tw / 2 - 2, -8, tw + 4, 16)
    ctx.fillStyle = '#000'
    ctx.fillText(message, 0, 0)
  }
  ctx.restore()
}
