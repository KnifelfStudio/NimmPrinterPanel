import { safeArea } from '../canvas/snap'
import { labelSizeDots, mmToDots } from '../core/units'
import { newElement } from '../model/defaults'
import { useStore } from '../model/store'
import type { El } from '../model/types'

/** The shortcut modifier as shown in tooltips: ⌘ on Apple platforms, else Ctrl+. */
export const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'

/** 添加元素 palette (UI spec 5.1): tile id, element type, label. 矩形/椭圆/直线/边框 are all `shape`s. */
export const TILES = [
  { tile: 'text', type: 'text', label: '文本' },
  { tile: 'time', type: 'time', label: '时间' },
  { tile: 'serial', type: 'serial', label: '序列号' },
  { tile: 'barcode', type: 'barcode', label: '条形码' },
  { tile: 'qr', type: 'qr', label: '二维码' },
  // The palette opens a file picker for this one (ui/images); addTile gives the empty placeholder.
  { tile: 'image', type: 'image', label: '图片' },
  { tile: 'rect', type: 'shape', label: '矩形' },
  { tile: 'ellipse', type: 'shape', label: '椭圆' },
  { tile: 'line', type: 'shape', label: '直线' },
  { tile: 'frame', type: 'shape', label: '边框' },
] as const satisfies readonly { tile: string; type: El['type']; label: string }[]

export type Tile = (typeof TILES)[number]['tile']
/** dataTransfer type for dragging a tile onto the canvas. */
export const TILE_MIME = 'application/x-n1-tile'
export const isTile = (v: string): v is Tile => TILES.some((t) => t.tile === v)
/** dataTransfer type for dragging a `{列名}` field chip onto the canvas (UI spec 5.3): the column name. */
export const FIELD_MIME = 'application/x-n1-field'

// UI spec 5.1 default sizes on a 14 × 30 label, in dots (the model's newElement defaults are generic).
const SIZES: Partial<Record<Tile, { w: number; h: number; pt?: number; shape?: 'rect' | 'ellipse' | 'line' }>> = {
  text: { w: mmToDots(26), h: mmToDots(5), pt: 10 },
  time: { w: mmToDots(26), h: mmToDots(3), pt: 7 },
  // ≈10 × 10 auto (5.1): 11 mm, so the default URL's 29 modules get 3 dots each ("29 模块 × 3 点 ≈ 10.9 mm", 7.5)
  qr: { w: 88, h: 88 },
  rect: { w: mmToDots(10), h: mmToDots(6), shape: 'rect' },
  ellipse: { w: mmToDots(8), h: mmToDots(6), shape: 'ellipse' },
  line: { w: mmToDots(20), h: 2, shape: 'line' }, // a line's box is as tall as its 2-dot stroke
}

/**
 * Adds a tile's element, selected: centred in the 安全区 (or on a drop point, in dots). 边框 is a 2-dot rect
 * filling the 安全区. If an identical element already sits exactly there, the new one goes +1 mm off. `text` replaces a
 * text element's default content (a field chip's `{列名}`); 内容 then opens without taking focus.
 */
export function addTile(tile: Tile, at?: { x: number; y: number }, text?: string) {
  const { doc, add } = useStore.getState()
  const safe = safeArea(doc.label)
  const c = at ?? { x: safe.x + safe.w / 2, y: safe.y + safe.h / 2 }
  let el = newElement(TILES.find((t) => t.tile === tile)!.type, c)
  const s = SIZES[tile]
  if (s) el = { ...el, w: s.w, h: s.h, x: Math.round(c.x - s.w / 2), y: Math.round(c.y - s.h / 2) }
  if (s?.pt && 'style' in el) el = { ...el, style: { ...el.style, sizePt: s.pt } }
  if (el.type === 'shape' && s?.shape) el = { ...el, shape: s.shape }
  if (el.type === 'shape' && tile === 'frame') el = { ...el, ...safe, strokeDots: 2 }
  if (el.type === 'text' && text !== undefined) el = { ...el, text }
  // A barcode longer than the label is wide (竖向) goes along it instead.
  const label = labelSizeDots(doc.label)
  if (el.type === 'barcode' && el.w > label.w && el.w <= label.h) el = { ...el, angle: 90 }
  const d = mmToDots(1)
  const taken = (e: El) => doc.elements.some((o) => o.type === e.type && o.x === e.x && o.y === e.y && o.w === e.w && o.h === e.h)
  while (taken(el)) el = { ...el, x: el.x + d, y: el.y + d }
  add(el)
  // The right panel opens on the most useful tab; text and time get immediate typing (UI spec 5.1).
  window.dispatchEvent(new CustomEvent('n1:content', { detail: { focus: text === undefined && (tile === 'text' || tile === 'time') } }))
}

/** 清空: removes every element, keeps the label settings; undoable. */
export function clearAll() {
  const { doc, remove } = useStore.getState()
  if (doc.elements.length) remove(doc.elements.map((e) => e.id))
}

/**
 * 清空 for the top bar (UI spec 4 e): clears and returns the toast's 撤销, which undoes the clear only while the doc
 * is still the cleared one — after any other edit, undo or redo it does nothing. Undefined on an empty label.
 */
export function clearWithUndo(): (() => void) | undefined {
  if (!useStore.getState().doc.elements.length) return undefined
  clearAll()
  const after = useStore.getState().doc
  return () => {
    if (useStore.getState().doc === after) useStore.getState().undo()
  }
}

/** ⌘B / ⌘I / ⌘U on the selected text elements: on for all, unless every one already has it. One step. */
export function toggleStyle(key: 'bold' | 'italic' | 'underline') {
  const { doc, selectedIds, updateMany } = useStore.getState()
  const texts = doc.elements.flatMap((e) => (selectedIds.includes(e.id) && 'style' in e ? [e] : []))
  if (!texts.length) return
  const on = !texts.every((e) => e.style[key])
  updateMany(texts.map((e) => e.id), (e) => ('style' in e ? { style: { ...e.style, [key]: on } } : {}))
}
