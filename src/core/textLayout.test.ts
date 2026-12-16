import { describe, expect, it } from 'vitest'
import { layoutText, type Measure } from './textLayout'
import { dotsToPt, mmToDots, ptToDots } from './units'
import type { TextStyle } from '../model/types'

// Fake monospaced font: every grapheme is exactly 1 em (= fontDots) wide.
const mono: Measure = (_g, s) => ptToDots(s.sizePt)

// 10-dot font => 1.2 em line height = 12 dots.
const style = (o: Partial<TextStyle> = {}): TextStyle => ({
  font: 'Test', sizePt: dotsToPt(10), autoFit: false,
  bold: false, italic: false, underline: false, strike: false, vertical: false,
  color: 'black', align: 'left', valign: 'top', letterMm: 0, lineMm: 0, wordWrap: true, ...o,
})

const text = (r: ReturnType<typeof layoutText>) => r.lines.map(l => l.glyphs.map(g => g.ch).join(''))
const xs = (r: ReturnType<typeof layoutText>, i = 0) => r.lines[i].glyphs.map(g => g.x)

describe('layoutText: wrapping', () => {
  it('wraps "ABCDEF" in a box 3 glyphs wide into 2 lines (both wrap modes)', () => {
    for (const wordWrap of [true, false]) {
      const r = layoutText('ABCDEF', style({ wordWrap }), { w: 30, h: 100 }, mono)
      expect(text(r)).toEqual(['ABC', 'DEF'])
      expect(r.lines[0].w).toBe(30)
      expect(xs(r)).toEqual([0, 10, 20])
      expect(r.lines.map(l => l.glyphs[0].y)).toEqual([0, 12])
      expect(r.overflow).toBe(false)
    }
  })

  it('按单词换行 on keeps Latin words whole; off breaks at any grapheme', () => {
    const on = layoutText('AB CDE', style({ wordWrap: true }), { w: 40, h: 100 }, mono)
    expect(text(on)).toEqual(['AB', 'CDE'])                     // space at the break is dropped
    const off = layoutText('AB CDE', style({ wordWrap: false }), { w: 40, h: 100 }, mono)
    expect(text(off)).toEqual(['AB C', 'DE'])
  })

  it('Chinese always breaks per character, even with 按单词换行 on', () => {
    const r = layoutText('花椒粉末', style({ wordWrap: true }), { w: 30, h: 100 }, mono)
    expect(text(r)).toEqual(['花椒粉', '末'])
  })

  it('hard newlines start new lines; empty paragraphs keep their line', () => {
    const r = layoutText('A\n\nB', style(), { w: 100, h: 100 }, mono)
    expect(text(r)).toEqual(['A', '', 'B'])
    expect(r.lines[2].glyphs[0].y).toBe(24)
  })

  it('treats a multi-codepoint emoji as one grapheme', () => {
    const r = layoutText('👍🏽A', style({ wordWrap: false }), { w: 10, h: 100 }, mono)
    expect(text(r)).toEqual(['👍🏽', 'A'])
  })
})

describe('layoutText: spacing and alignment', () => {
  it('letterMm adds mmToDots(letterMm) between glyphs, not after the last', () => {
    const r = layoutText('ABC', style({ letterMm: 0.5 }), { w: 100, h: 100 }, mono)
    expect(mmToDots(0.5)).toBe(4)
    expect(xs(r)).toEqual([0, 14, 28])
    expect(r.lines[0].w).toBe(38)
  })

  it('lineMm adds mmToDots(lineMm) between lines on top of 1.2 em', () => {
    const r = layoutText('A\nB', style({ lineMm: 1 }), { w: 100, h: 100 }, mono)
    expect(r.lines[1].glyphs[0].y).toBe(12 + 8)
  })

  it('center / right alignment offsets each line inside the box', () => {
    const c = layoutText('AB', style({ align: 'center' }), { w: 40, h: 100 }, mono)
    expect(xs(c)).toEqual([(40 - c.lines[0].w) / 2, 20])
    const r = layoutText('AB', style({ align: 'right' }), { w: 40, h: 100 }, mono)
    expect(xs(r)).toEqual([20, 30])
  })

  it('justify spreads the slack across glyph gaps on every line but the last', () => {
    const r = layoutText('ABCDE', style({ align: 'justify', wordWrap: false }), { w: 46, h: 100 }, mono)
    expect(text(r)).toEqual(['ABCD', 'E'])
    expect(xs(r, 0)).toEqual([0, 12, 24, 36])
    expect(r.lines[0].w).toBe(46)
    expect(xs(r, 1)).toEqual([0])
    expect(r.lines[1].w).toBe(10)
  })

  it('justify does not stretch the last line of a paragraph (before a hard break)', () => {
    const r = layoutText('AB\nCD', style({ align: 'justify' }), { w: 46, h: 100 }, mono)
    expect(xs(r, 0)).toEqual([0, 10])
  })

  it('valign places the block top / middle / bottom', () => {
    const y = (valign: TextStyle['valign']) =>
      layoutText('A', style({ valign }), { w: 100, h: 40 }, mono).lines[0].glyphs[0].y
    expect(y('top')).toBe(0)
    expect(y('middle')).toBe(14)           // (40 - 12) / 2
    expect(y('bottom')).toBe(28)
  })

  it('a block taller than its box anchors at the top for 中/下 (never spills upward)', () => {
    for (const valign of ['top', 'middle', 'bottom'] as const) {
      const r = layoutText('A\nB\nC', style({ valign }), { w: 100, h: 20 }, mono)
      expect(r.overflow).toBe(true)
      expect(r.lines.map(l => l.glyphs[0].y)).toEqual([0, 12, 24])
    }
  })
})

describe('layoutText: vertical (竖排)', () => {
  it('stacks the 2nd char below the 1st in the same column', () => {
    const r = layoutText('AB', style({ vertical: true }), { w: 40, h: 40 }, mono)
    const [a, b] = r.lines[0].glyphs
    expect(b.x).toBe(a.x)
    expect(b.y).toBe(a.y + 10)
  })

  it('runs columns right -> left; 左/中/右 place the block of columns', () => {
    const r = layoutText('ABCDE', style({ vertical: true, align: 'right' }), { w: 40, h: 30 }, mono)
    expect(text(r)).toEqual(['ABC', 'DE'])
    expect(r.lines[0].glyphs[0].x).toBe(28)  // 40 - 12
    expect(r.lines[1].glyphs[0].x).toBe(16)
    expect(r.lines[0].w).toBe(30)            // extent along the column
    const l = layoutText('ABCDE', style({ vertical: true, align: 'left' }), { w: 40, h: 30 }, mono)
    expect(l.lines.map(c => c.glyphs[0].x)).toEqual([12, 0])
  })

  it('两端 justifies along the column; the block sits at the right edge', () => {
    const r = layoutText('ABCDE', style({ vertical: true, align: 'justify', wordWrap: false }), { w: 40, h: 46 }, mono)
    expect(r.lines[0].glyphs.map(g => g.y)).toEqual([0, 12, 24, 36])
    expect(r.lines.map(c => c.glyphs[0].x)).toEqual([28, 16])
  })

  it('上/中/下 align along each column', () => {
    const r = layoutText('AB', style({ vertical: true, valign: 'middle' }), { w: 40, h: 40 }, mono)
    expect(r.lines[0].glyphs.map(g => g.y)).toEqual([10, 20])
  })

  it('a glyph taller than the column anchors at the top for 中/下', () => {
    for (const valign of ['middle', 'bottom'] as const) {
      const r = layoutText('A', style({ vertical: true, valign }), { w: 40, h: 6 }, mono)
      expect(r.overflow).toBe(true)
      expect(r.lines[0].glyphs[0].y).toBe(0)
    }
  })
})

describe('layoutText: autoFit', () => {
  const box = { w: 120, h: 70 }

  it('shrinks to the largest half-point size that fits', () => {
    const big = layoutText('ABCDEF', style({ sizePt: 20 }), box, mono)
    expect(big.overflow).toBe(true)
    const r = layoutText('ABCDEF', style({ sizePt: 20, autoFit: true }), box, mono)
    expect(r.overflow).toBe(false)
    expect(r.fontDots).toBeLessThan(ptToDots(20))
    expect(r.fontDots).toBeGreaterThanOrEqual(ptToDots(4))
    const pt = dotsToPt(r.fontDots)
    expect(pt * 2).toBeCloseTo(Math.round(pt * 2), 9)
    expect(layoutText('ABCDEF', style({ sizePt: pt + 0.5 }), box, mono).overflow).toBe(true)
  })

  it('keeps the set size when it already fits', () => {
    const r = layoutText('AB', style({ sizePt: 20, autoFit: true }), box, mono)
    expect(r.fontDots).toBe(ptToDots(20))
  })

  it('never goes below 4 pt and reports overflow when even that does not fit', () => {
    const r = layoutText('ABCDEF', style({ sizePt: 20, autoFit: true }), { w: 5, h: 5 }, mono)
    expect(r.fontDots).toBe(ptToDots(4))
    expect(r.overflow).toBe(true)
  })
})

describe('layoutText: degenerate input', () => {
  it('empty text -> no lines, no overflow', () => {
    const r = layoutText('', style(), { w: 100, h: 100 }, mono)
    expect(r.lines).toEqual([])
    expect(r.overflow).toBe(false)
    expect(r.fontDots).toBe(ptToDots(dotsToPt(10)))
  })

  it('zero or negative box -> overflow, no throw (also with autoFit and vertical)', () => {
    for (const box of [{ w: 0, h: 0 }, { w: -5, h: -5 }, { w: 0, h: 100 }])
      for (const o of [{}, { autoFit: true }, { vertical: true }, { align: 'justify' as const }]) {
        const r = layoutText('AB', style(o), box, mono)
        expect(r.overflow).toBe(true)
        expect(text(r).join('')).toBe('AB')   // still laid out, never silently dropped
      }
  })

  it('an Infinity or NaN size with autoFit returns (no endless search)', () => {
    for (const sizePt of [Infinity, NaN]) {
      expect(() => layoutText('AB', style({ sizePt, autoFit: true }), { w: 100, h: 100 }, mono)).not.toThrow()
    }
  })
})
