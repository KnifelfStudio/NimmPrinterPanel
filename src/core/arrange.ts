// Pure arrangement logic for the right panel's 对齐 tab and code sizing (UI spec 7.2 对齐, 7.5, 7.6, 7.9).
// All in dots; results are whole dots. Locked elements (锁定位置) are never moved.
import type { El } from '../model/types'
import { barcodeLayout, qrStats, rawBarcode } from './codes'
import { resolveContent } from './resolve'
import { dotsToMm, MAX_DOTS, ptToDots } from './units'

export type Box = { x: number; y: number; w: number; h: number }
export type Align = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'
type Geo = Pick<El, 'x' | 'y' | 'w' | 'h' | 'angle'>

/** On-screen bounds of an element: its box rotated about the box centre. */
export function bounds(e: Geo): Box {
  const a = (e.angle * Math.PI) / 180
  const c = Math.abs(Math.cos(a))
  const s = Math.abs(Math.sin(a))
  // Round away float noise (cos 90° ≈ 6e-17) so quarter turns give exact sizes.
  const w = Math.round((e.w * c + e.h * s) * 1e6) / 1e6
  const h = Math.round((e.w * s + e.h * c) * 1e6) / 1e6
  return { x: e.x + e.w / 2 - w / 2, y: e.y + e.h / 2 - h / 2, w, h }
}

/** The box around several boxes (a selection's bounds, 选区). */
export const union = (bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x))
  const y = Math.min(...bs.map((b) => b.y))
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }
}

// Moves `e` so its bounds start at (bx, by) on the given axes.
const moveTo = <T extends El>(e: T, bx?: number, by?: number): T => {
  if (e.locked) return e
  const b = bounds(e)
  return { ...e, x: bx === undefined ? e.x : Math.round(e.x + bx - b.x), y: by === undefined ? e.y : Math.round(e.y + by - b.y) }
}

/** Lines `e`'s bounds up with an edge or centre line of `box` (the label, or the 安全区). */
export function alignToLabel<T extends El>(e: T, box: Box, how: Align): T {
  const b = bounds(e)
  switch (how) {
    case 'left': return moveTo(e, box.x)
    case 'hcenter': return moveTo(e, box.x + (box.w - b.w) / 2)
    case 'right': return moveTo(e, box.x + box.w - b.w)
    case 'top': return moveTo(e, undefined, box.y)
    case 'vcenter': return moveTo(e, undefined, box.y + (box.h - b.h) / 2)
    case 'bottom': return moveTo(e, undefined, box.y + box.h - b.h)
  }
}

/** Aligns each element to `box`, or to the selection's bounds (选区) when there is none. */
export function alignElements(els: El[], how: Align, box?: Box): El[] {
  if (!els.length) return els
  const to = box ?? union(els.map(bounds))
  return els.map((e) => alignToLabel(e, to, how))
}

// Elements sorted along an axis by their bounds' start, as [index, start, size].
const along = (els: El[], axis: 'h' | 'v') =>
  els.map((e, i) => {
    const b = bounds(e)
    return axis === 'h' ? { i, at: b.x, len: b.w } : { i, at: b.y, len: b.h }
  }).sort((a, b) => a.at - b.at)

const place = (els: El[], axis: 'h' | 'v', starts: Map<number, number>) =>
  els.map((e, i) => (starts.has(i) ? (axis === 'h' ? moveTo(e, starts.get(i)) : moveTo(e, undefined, starts.get(i))) : e))

/** 分布: keeps the first and last element (by position) and equalises the gaps between all of them (≥ 3). */
export function distribute(els: El[], axis: 'h' | 'v'): El[] {
  if (els.length < 3) return els
  const s = along(els, axis)
  const first = s[0].at
  const span = Math.max(...s.map((o) => o.at + o.len)) - first
  const gap = (span - s.reduce((t, o) => t + o.len, 0)) / (s.length - 1)
  let used = 0
  const starts = new Map(s.map((o, k) => {
    const at = Math.round(first + used + k * gap) // cumulative, so rounding never drifts
    used += o.len
    return [o.i, at]
  }))
  return place(els, axis, starts)
}

/** 间距: puts exactly `gap` dots between neighbours, left → right (top → bottom) from the first one. */
export function space(els: El[], axis: 'h' | 'v', gap: number): El[] {
  if (els.length < 2) return els
  const s = along(els, axis)
  let at = s[0].at
  const starts = new Map(s.map((o) => {
    const r: [number, number] = [o.i, at]
    at += o.len + gap
    return r
  }))
  return place(els, axis, starts)
}

/** 微调 / arrow keys: moves the unlocked elements in `ids`; nothing is clamped to the label. */
export const nudge = (els: El[], ids: string[], dx: number, dy: number): El[] =>
  els.map((e) => (ids.includes(e.id) && !e.locked ? { ...e, x: e.x + dx, y: e.y + dy } : e))

/**
 * 水平 / 垂直镜像 as seen on screen. Fabric flips in the object's own frame after rotating, so a rotated element
 * also needs its angle negated: mirror · rotate(θ) = rotate(−θ) · mirror.
 */
export function mirror(e: Pick<El, 'angle' | 'flipX' | 'flipY'>, axis: 'h' | 'v'): Partial<El> {
  const angle = (360 - e.angle) % 360
  return axis === 'h' ? { flipX: !e.flipX, angle } : { flipY: !e.flipY, angle }
}

/** 层级 for one or more elements (array order = z-order); moved elements keep their relative order. */
export function restack(els: El[], ids: string[], to: 'top' | 'up' | 'down' | 'bottom'): El[] {
  const sel = (e: El) => ids.includes(e.id)
  if (to === 'top') return [...els.filter((e) => !sel(e)), ...els.filter(sel)]
  if (to === 'bottom') return [...els.filter(sel), ...els.filter((e) => !sel(e))]
  const out = [...els]
  const up = to === 'up'
  // Walk from the side we move towards, so a selected neighbour moves first and a block stays together.
  for (let k = 0; k < out.length; k++) {
    const i = up ? out.length - 1 - k : k
    const j = up ? i + 1 : i - 1
    if (sel(out[i]) && j >= 0 && j < out.length && !sel(out[j])) [out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** A typed number for the model: undefined unless finite ("Infinity", "1e999", NaN), else clamped to [min, max]. */
export const typed = (v: number, min: number, max: number) => (Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined)

/** 旋转 typed in degrees: a whole 0–359, or undefined when not finite. */
export const typedAngle = (v: number) => (Number.isFinite(v) ? (((Math.round(v) % 360) + 360) % 360) || 0 : undefined)

/**
 * 尺寸 typed in the 对齐 tab (dots, already clamped). The axis a code or line owns never changes: a barcode's width
 * (its modules), a line's height (its stroke), a fixed-module QR's size. 🔗 `ratio` scales the other axis only
 * when both are free; a QR on 自动 stays square.
 */
export function resize(e: El, axis: 'w' | 'h', value: number, ratio: boolean): Partial<El> {
  const cap = (n: number) => Math.min(MAX_DOTS, n)
  const v = cap(value)
  if (e.type === 'qr') return e.module === 'auto' ? { w: v, h: v } : {}
  const owned = e.type === 'barcode' ? 'w' : e.type === 'shape' && e.shape === 'line' ? 'h' : undefined
  if (axis === owned) return {}
  if (!ratio || owned || e.w <= 0 || e.h <= 0) return { [axis]: v }
  return axis === 'w' ? { w: v, h: cap(Math.max(1, Math.round((v * e.h) / e.w))) } : { h: v, w: cap(Math.max(1, Math.round((v * e.w) / e.h))) }
}

/** A number snapped to `step` and clamped to [min, max]; NaN gives `min`. No float noise (0.1 + 0.2 → 0.3). */
export function stepValue(v: number, step: number, min: number, max: number): number {
  const d = (String(step).split('.')[1] ?? '').length
  const r = +(Math.round(v / step) * step).toFixed(d)
  return Number.isNaN(r) ? min : Math.min(max, Math.max(min, r))
}

/** 字号 (UI spec 7.2): half points, 3–120 (the slider shows 3–40). */
export const snapPt = (v: number) => stepValue(v, 0.5, 3, 120)
/** The live helper under 字号, e.g. "≈ 5.3 mm · 42 点". */
export const ptHelp = (pt: number) => `≈ ${dotsToMm(ptToDots(pt)).toFixed(1)} mm · ${Math.round(ptToDots(pt))} 点`

type Bc = Extract<El, { type: 'barcode' }>
// The human-readable row under the bars (0 when hidden), as the barcode factory lays it out.
const textRow = (b: Bc) => barcodeLayout(0, 1, 1, b.showText, b.textSizePt).hDots - 1
/** Bar height of a barcode element: its box minus the text row (the canvas drops a row that doesn't fit). */
export const barsOf = (b: Bc) => (b.h > textRow(b) ? b.h - textRow(b) : b.h)
const text = (e: El, row?: Record<string, string>) => resolveContent(e, { row, now: new Date(), serialIndex: 0 }).text

/**
 * D10: codes are sized by their modules, never free-scaled. Given a patch to a QR or barcode, returns it with the
 * box that follows: a barcode is exactly modules × module dots wide (centre kept) and its bars + text row tall
 * (bars kept unless the patch sets h); a QR with a fixed module is a (n + 2·quiet) × module square about its
 * centre. Content that doesn't encode, a QR on 自动, and other types leave the box alone. `row` (the data source's
 * preview row) fills `{列名}` tokens; other rows may encode wider (warnings CODE_WIDER).
 */
export function fitCode(e: El, patch: Partial<El>, row?: Record<string, string>): Partial<El> {
  const n = { ...e, ...patch } as El
  if (e.type === 'barcode' && n.type === 'barcode') {
    const h = patch.h ?? barsOf(e) + textRow(n)
    const r = rawBarcode(n.symbology, text(n, row))
    const w = r.ok ? r.modules * n.module : e.w
    return { ...patch, w, h, x: Math.round(e.x + (e.w - w) / 2) }
  }
  if (n.type === 'qr' && n.module !== 'auto') {
    const st = qrStats(text(n, row), n.ecc)
    if (!st) return patch
    const s = (st.modules + 2 * Math.max(0, n.quiet)) * n.module
    return { ...patch, w: s, h: s, x: Math.round(e.x + (e.w - s) / 2), y: Math.round(e.y + (e.h - s) / 2) }
  }
  return patch
}
