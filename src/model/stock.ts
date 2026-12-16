import type { Doc } from './types'

type Label = Doc['label']
export type Size = Pick<Label, 'widthMm' | 'lengthMm'>
/** A label stock as written on the roll: 宽 (tape) × 长 (along the feed), plus material. */
export type Stock = Pick<Label, 'widthMm' | 'lengthMm' | 'material'> & { name?: string }

export const MATERIALS = { clear: '透明', white: '白色' } as const
/** 自定义尺寸 limits in mm: [min, max] for 宽 (tape) and 长 (along the feed). */
export const LIMITS = { widthMm: [5, 50], lengthMm: [5, 300] } as const
const within = (v: unknown, [lo, hi]: readonly [number, number]) => typeof v === 'number' && v >= lo && v <= hi
/** A size the custom-stock dialog accepts. */
export const validSize = (s: Size) => within(s.widthMm, LIMITS.widthMm) && within(s.lengthMm, LIMITS.lengthMm)

/** A well-formed stock (stored lists, roll mappings). */
export const isStock = (s: unknown): s is Stock => {
  const o = s as Stock
  return !!o && validSize(o) && o.material in MATERIALS && (o.name === undefined || typeof o.name === 'string')
}
