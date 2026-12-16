import { labelSizeDots } from '../core/units'
import { isStock, MATERIALS, type Size, type Stock } from '../model/stock'
import { useStore } from '../model/store'
import type { Doc } from '../model/types'

export { isStock, LIMITS, MATERIALS, validSize, type Stock } from '../model/stock'

type Label = Doc['label']

/** 常用尺寸 (UI spec 4.1). The list lives in code: edit it here. */
export const PRESETS = [
  [12, 30], [12, 40], [14, 30], [14, 40], [14, 50], [15, 30], [15, 50],
].map(([widthMm, lengthMm]) => ({ widthMm, lengthMm }))

export const RECENT_KEY = 'n1.stock.recent'
export const MINE_KEY = 'n1.stock.mine'

const n = (v: number) => String(+v.toFixed(2))
export const sizeText = (s: Size) => `${n(s.widthMm)} × ${n(s.lengthMm)} mm`
export const stockText = (s: Stock) => `${sizeText(s)} · ${MATERIALS[s.material]}`
export const sameSize = (a: Size, b: Size) => a.widthMm === b.widthMm && a.lengthMm === b.lengthMm
export const sameStock = (a: Stock, b: Stock) => sameSize(a, b) && a.material === b.material
const bare = ({ widthMm, lengthMm, material }: Stock): Stock => ({ widthMm, lengthMm, material })

/**
 * The doc with its label patched (stock, material, 横竖). Elements keep their position relative to the label
 * centre (UI spec 4 f); whatever ends up outside is flagged by the warnings, not moved. Same doc if nothing changes.
 */
export function withLabel(doc: Doc, patch: Partial<Label>): Doc {
  const label = { ...doc.label, ...patch }
  if ((Object.keys(label) as (keyof Label)[]).every((k) => label[k] === doc.label[k])) return doc
  const a = labelSizeDots(doc.label)
  const b = labelSizeDots(label)
  // trunc, not round: an odd difference then moves back by the same amount (横竖 twice = where it started)
  const dx = Math.trunc((b.w - a.w) / 2)
  const dy = Math.trunc((b.h - a.h) / 2)
  const elements = dx || dy ? doc.elements.map((e) => ({ ...e, x: e.x + dx, y: e.y + dy })) : doc.elements
  return { ...doc, label, elements }
}

/** 最近使用: newest first, one entry per size + material, 3 at most. */
export const pushRecent = (list: Stock[], s: Stock) => [bare(s), ...list.filter((x) => !sameStock(x, s))].slice(0, 3)

/** Stock lists in localStorage (UI spec 2: last-used values); anything missing or malformed reads as nothing. */
export function readStocks(key: string): Stock[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(v) ? v.filter(isStock) : []
  } catch {
    return []
  }
}

export function writeStocks(key: string, list: Stock[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // storage full or blocked: the lists are a convenience
  }
}

/**
 * Applies a label patch (stock, 横竖, 材质, 浓度, 镜像) as one undoable step — none if nothing changes; `key`
 * coalesces (the density slider) — and remembers the stock as recent.
 */
export function applyLabel(patch: Partial<Label>, key?: string) {
  const s = useStore.getState()
  const next = withLabel(s.doc, patch)
  if (next !== s.doc) s.commit(next, key)
  writeStocks(RECENT_KEY, pushRecent(readStocks(RECENT_KEY), next.label))
}
