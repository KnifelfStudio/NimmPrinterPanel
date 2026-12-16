import type { TextStyle } from '../model/types'
import { mmToDots, ptToDots } from './units'

/** Advance width in dots of `grapheme` set at `ptToDots(style.sizePt)` px in style's font/bold/italic. */
export type Measure = (grapheme: string, style: TextStyle) => number
export type Glyph = { ch: string; x: number; y: number }
export type Line = { glyphs: Glyph[]; w: number }
export type TextLayout = { lines: Line[]; fontDots: number; overflow: boolean }

/*
 * Geometry convention (all values in dots, box-relative, rounded to whole dots on output):
 * - A glyph's x/y is the TOP-LEFT of its cell.
 *   Horizontal: the cell is advance-wide × line-height (1.2 em) tall; draw the glyph vertically centred in it.
 *   Vertical (竖排): the cell is line-height (1.2 em) wide × 1 em tall; draw the glyph horizontally centred in it.
 * - `Line.w` is the line's extent along its own flow: width for horizontal lines, height for vertical columns.
 * - A "line" in vertical mode is a column. Columns run right → left, glyphs stack top → bottom.
 * - 竖排 alignment: valign (上/中/下) aligns along each column, align 两端 justifies the column, and
 *   左/中/右 place the block of columns (两端 places it like 右, the start side of right→left columns).
 */

const MIN_PT = 4
const EPS = 1e-6 // float slack: ptToDots is fractional, 3 × 10.000000000000002 must still "fit" 30
const WORD = new Intl.Segmenter('zh', { granularity: 'word' })
const GRAPHEME = new Intl.Segmenter('zh', { granularity: 'grapheme' })
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u
const SPACE = /^[^\S\u00a0\u2007\u202f]+$/u // no-break spaces are not breakable space
const BREAK = /\r\n|[\r\n\u0085\u2028\u2029]/
const CLOSING = /^[,.!?;:%、。，．！？；：）)\]}】》〉」』”’…]+$/u

const graphemes = (s: string) => Array.from(GRAPHEME.segment(s), x => x.segment)

// Unbreakable units. Word mode keeps Latin words whole; CJK always breaks per character (UI spec 7.2).
// Closing punctuation stays with what precedes it, so a comma or 。never starts a line.
function units(para: string, wordWrap: boolean): string[][] {
  if (!wordWrap) return graphemes(para).map(g => [g])
  const out: string[][] = []
  for (const seg of Array.from(WORD.segment(para), x => x.segment)) {
    for (const u of CJK.test(seg) ? graphemes(seg).map(g => [g]) : [graphemes(seg)]) {
      const prev = out[out.length - 1]
      if (prev && CLOSING.test(u.join('')) && !SPACE.test(prev[prev.length - 1])) prev.push(...u)
      else out.push(u)
    }
  }
  return out
}

type Mode = 'start' | 'center' | 'end'
const place = (mode: Mode, extent: number, size: number) =>
  mode === 'start' ? 0 : mode === 'center' ? (extent - size) / 2 : extent - size
// The valign axis never spills upward: a block (or 竖排 column) longer than its box anchors at the top.
const vPlace = (mode: Mode, extent: number, size: number) => (size > extent + EPS ? 0 : place(mode, extent, size))
// justify only reaches H_MODE as 竖排 block placement: the right edge, where right→left columns start.
const H_MODE = { left: 'start', center: 'center', right: 'end', justify: 'end' } as const
const V_MODE = { top: 'start', middle: 'center', bottom: 'end' } as const

type G = { ch: string; a: number }
type Run = { gs: G[]; last: boolean } // last = ends its paragraph (never justified)

function pass(text: string, style: TextStyle, box: { w: number; h: number }, measure: Measure): TextLayout {
  const fontDots = ptToDots(style.sizePt)
  const v = style.vertical
  const L = Math.max(0, v ? box.h : box.w) // along a line
  const C = Math.max(0, v ? box.w : box.h) // across lines
  const letter = mmToDots(style.letterMm)
  const lineH = 1.2 * fontDots
  const gap = mmToDots(style.lineMm)
  const adv = (ch: string) => (v ? fontDots : measure(ch, style))
  const width = (gs: G[]) => gs.reduce((s, g) => s + g.a, 0) + letter * Math.max(0, gs.length - 1)
  const fits = (w: number) => w <= L + EPS

  const runs: Run[] = []
  for (const para of text.split(BREAK)) {
    let cur: G[] = []
    const first = runs.length
    const flush = (last: boolean) => {
      if (!last) while (cur.length && SPACE.test(cur[cur.length - 1].ch)) cur.pop() // no hanging spaces
      runs.push({ gs: cur, last })
      cur = []
    }
    for (const u of units(para, style.wordWrap)) {
      const gs = u.map(ch => ({ ch, a: adv(ch) }))
      // A word wider than the whole line starts on its own line and is broken between its graphemes.
      const broken = gs.length > 1 && !fits(width(gs))
      if (broken && cur.some(g => !SPACE.test(g.ch))) flush(false)
      for (const part of broken ? gs.map(g => [g]) : [gs]) {
        if (cur.length && !fits(width(cur) + letter + width(part))) flush(false)
        if (!cur.length && runs.length > first && part.every(g => SPACE.test(g.ch))) continue
        cur.push(...part)
      }
    }
    flush(true)
  }

  const mainMode = style.align === 'justify' ? 'justify' : v ? V_MODE[style.valign] : H_MODE[style.align]
  const crossMode: Mode = v ? H_MODE[style.align] : V_MODE[style.valign]
  const n = runs.length
  const block = n * lineH + (n - 1) * gap
  const crossStart = (v ? place : vPlace)(crossMode, C, block)

  let overflow = block > C + EPS
  const lines = runs.map((r, i): Line => {
    const w = width(r.gs)
    overflow ||= !fits(w)
    const stretch = mainMode === 'justify' && !r.last && r.gs.length > 1 && w < L
    const extra = stretch ? (L - w) / (r.gs.length - 1) : 0
    let m = mainMode === 'justify' ? 0 : (v ? vPlace : place)(mainMode, L, w)
    // Columns: i = 0 is the rightmost. Lines: i = 0 is the top.
    const cross = Math.round(v ? crossStart + block - lineH - i * (lineH + gap) : crossStart + i * (lineH + gap))
    const glyphs = r.gs.map(g => {
      const main = Math.round(m)
      m += g.a + letter + extra
      return v ? { ch: g.ch, x: cross, y: main } : { ch: g.ch, x: main, y: cross }
    })
    return { glyphs, w: Math.round(stretch ? L : w) }
  })
  return { lines, fontDots, overflow }
}

/**
 * Lays out text inside a box (UI spec 7.2, 16.2). Never throws; text that doesn't fit is still laid out
 * (never clipped) and flagged `overflow`. autoFit binary-searches half-point sizes down to 4 pt.
 */
export function layoutText(text: string, style: TextStyle, box: { w: number; h: number }, measure: Measure): TextLayout {
  if (text === '') return { lines: [], fontDots: ptToDots(style.sizePt), overflow: false }
  const at = (pt: number) => pass(text, { ...style, sizePt: pt }, box, measure)
  const r = at(style.sizePt)
  // An Infinity size would bisect forever (hi stays Infinity); NaN skips the loop on its own.
  if (!style.autoFit || !r.overflow || style.sizePt <= MIN_PT || style.sizePt === Infinity) return r
  // Half-points (the UI's step). Invariant: lo/2 fits, or lo is the 4 pt floor.
  let lo = MIN_PT * 2
  let hi = Math.ceil(style.sizePt * 2) - 1
  let best = at(lo / 2)
  if (best.overflow) return best
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    const t = at(mid / 2)
    if (t.overflow) hi = mid - 1
    else { lo = mid; best = t }
  }
  return best
}
