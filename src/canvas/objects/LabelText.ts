import { FabricObject } from 'fabric'
import { layoutText, type Measure } from '../../core/textLayout'
import { ptToDots } from '../../core/units'
import type { El, TextStyle } from '../../model/types'

export type TextEl = Extract<El, { type: 'text' | 'time' | 'serial' }>

// System CJK fallbacks (macOS, Windows, Linux) behind the element's own family.
const FALLBACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'

/** CSS font shorthand for `ctx.font` and `document.fonts.load`. */
export const fontCss = (s: TextStyle, px: number) =>
  `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${px}px "${s.font.replace(/["\\]/g, '')}", ${FALLBACK}`

/**
 * Text, time and serial elements (UI spec 7.2, 16.2): our own layout (`layoutText`), not Fabric's Textbox.
 * `el` and the resolved `text` are set by `updateObject`. Draws in box coordinates centred on the origin;
 * -w/2 is always a whole canvas dot (left = x + w/2), so every offset from it is rounded on its own.
 */
export class LabelText extends FabricObject {
  static type = 'LabelText'
  declare el: TextEl
  declare text: string

  _render(ctx: CanvasRenderingContext2D) {
    const s = this.el.style
    const { width: w, height: h } = this
    const measure: Measure = (g, st) => {
      ctx.font = fontCss(st, ptToDots(st.sizePt))
      return ctx.measureText(g).width
    }
    const { lines, fontDots: em } = layoutText(this.text, s, { w, h }, measure)
    const x0 = -w / 2
    const y0 = -h / 2
    if (s.color === 'invert') {
      // 反白 knocks out its own box only: overflowing white text would just erase other elements' ink.
      // (Fabric restores the context after _render, which drops the clip.)
      ctx.beginPath()
      ctx.rect(x0, y0, w, h)
      ctx.clip()
      ctx.fillStyle = '#000'
      ctx.fillRect(x0, y0, w, h)
    }
    ctx.fillStyle = s.color === 'black' ? '#000' : '#fff'
    ctx.font = fontCss(s, em)
    ctx.textBaseline = 'middle'
    ctx.textAlign = s.vertical ? 'center' : 'left'
    const half = 0.6 * em // half a 1.2 em line: the cell's centre line
    const t = Math.max(1, Math.round(em / 16)) // decorations: ≥ 1 dot so they survive the threshold
    for (const line of lines) {
      for (const g of line.glyphs) {
        if (s.vertical) ctx.fillText(g.ch, x0 + g.x + half, y0 + g.y + em / 2)
        else ctx.fillText(g.ch, x0 + g.x, y0 + g.y + half)
      }
      if (!line.glyphs.length) continue
      const { x, y } = line.glyphs[0]
      // off = distance from the cell's centre line: underline below the glyphs (right of a 竖排 column), strike through.
      const deco = (off: number) => {
        const c = Math.round(half + off - t / 2)
        if (s.vertical) ctx.fillRect(x0 + x + c, y0 + y, t, line.w)
        else ctx.fillRect(x0 + x, y0 + y + c, line.w, t)
      }
      if (s.underline) deco(0.52 * em)
      if (s.strike) deco(0)
    }
  }
}
