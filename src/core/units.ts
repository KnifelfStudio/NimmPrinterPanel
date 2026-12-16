import type { Doc } from '../model/types'

export const DOTS_PER_MM = 8
/** N1 printhead width in dots (12 mm). The printer can't report it (n1-protocol-facts.md b). */
export const HEAD_DOTS = 96
/** N1 print density range (n1-protocol-facts.md; default 2 in newDoc). */
export const DENSITY = { min: 1, max: 3 }
export const mmToDots = (mm: number) => Math.round(mm * DOTS_PER_MM)
export const dotsToMm = (d: number) => d / DOTS_PER_MM
/** Dots as mm with 1 decimal, the UI's readout format: 100 → "12.5". */
export const fmtMm = (d: number) => dotsToMm(d).toFixed(1)
export const ptToDots = (pt: number) => (pt * 203) / 72
export const dotsToPt = (d: number) => (d * 72) / 203
export const snapDot = (v: number) => Math.round(v)

// 'h' shows the length along x (30 wide x 14 tall); 'v' shows width along x.
export const labelSizeDots = (l: Doc['label']) => {
  const w = mmToDots(l.widthMm)
  const len = mmToDots(l.lengthMm)
  return l.orientation === 'h' ? { w: len, h: w } : { w, h: len }
}

/** The most dots an element's side may have (twice the longest label): bounds the canvases an element can ask for. */
export const MAX_DOTS = 5000
