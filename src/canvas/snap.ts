import { HEAD_DOTS, labelSizeDots, mmToDots } from '../core/units'
import type { Doc } from '../model/types'

export type Box = { x: number; y: number; w: number; h: number }
/** A smart guide: a vertical line at x = at ('x') or a horizontal one at y = at ('y'), in dots. */
export type Guide = { axis: 'x' | 'y'; at: number }

/** Zoom steps, 1 = 100% = 1 dot per CSS px (UI spec 6.1). */
export const ZOOMS = [1, 2, 3, 4, 6, 8, 12, 16]
/** Space kept around the label when it fits (UI spec 6.1 适应窗口), per side, CSS px. */
export const PAD = 48

/** 适应窗口: the largest zoom step at which the label plus PAD on every side fits the viewport (at least 1). */
export function fitZoom(view: { w: number; h: number }, label: { w: number; h: number }): number {
  const max = Math.min((view.w - 2 * PAD) / label.w, (view.h - 2 * PAD) / label.h)
  return ZOOMS.filter((z) => z <= max).pop() ?? ZOOMS[0]
}

/** The next zoom step up (+1) or down (−1) from `z`, clamped to the ends. */
export const stepZoom = (z: number, dir: 1 | -1) =>
  (dir > 0 ? ZOOMS.find((s) => s > z) : ZOOMS.filter((s) => s < z).pop()) ?? z

/**
 * Ctrl+wheel / pinch (UI spec 6.1): deltas add up until they pass ±40, then zoom one step (up = in) and start
 * over. A change of direction or a pause longer than 300 ms (`idleMs` since the previous event) drops the rest.
 */
export function wheelZoom(acc: number, dy: number, idleMs: number): { acc: number; step: 0 | 1 | -1 } {
  const a = (idleMs > 300 || Math.sign(dy) !== Math.sign(acc) ? 0 : acc) + dy
  if (Math.abs(a) < 40) return { acc: a, step: 0 }
  return { acc: 0, step: a < 0 ? 1 : -1 }
}

/**
 * Pan offset along one axis for content `len` px long in a viewport `view` px long: centred (whole px) when it
 * fits with PAD either side, otherwise `t` clamped so the content can't scroll more than PAD past its ends.
 */
export function place(t: number, len: number, view: number): number {
  if (len + 2 * PAD <= view) return Math.round((view - len) / 2)
  return Math.round(Math.min(PAD, Math.max(view - len - PAD, t)))
}

/**
 * The part of the label under the printhead: tape wider than the head loses a band on each long edge
 * ((tape − head)/2, the odd dot on the far edge, as fitToHead crops). Assumes a centred head (unverified).
 */
export function printArea(label: Doc['label'], head = HEAD_DOTS): Box {
  const { w, h } = labelSizeDots(label)
  const cut = Math.max(0, mmToDots(label.widthMm) - head)
  const a = Math.floor(cut / 2)
  return label.orientation === 'h' ? { x: 0, y: a, w, h: h - cut } : { x: a, y: 0, w: w - cut, h }
}

/** 安全区 (UI spec 1, 6.3): 0.5 mm inside the printable area, for the feed tolerance. */
export function safeArea(label: Doc['label'], head = HEAD_DOTS): Box {
  const p = printArea(label, head)
  const s = mmToDots(0.5)
  return { x: p.x + s, y: p.y + s, w: p.w - 2 * s, h: p.h - 2 * s }
}

// Snap one axis: the start, centre or end of [pos, pos+len] to the nearest target within t.
function snapAxis(pos: number, len: number, targets: number[], t: number) {
  const marks = [0, len / 2, len]
  let best: number | undefined
  for (const at of targets)
    for (const m of marks) {
      const d = at - (pos + m)
      if (Math.abs(d) <= t && (best === undefined || Math.abs(d) < Math.abs(best))) best = d
    }
  const p = Math.round(pos + (best ?? 0))
  // Every target the snapped box lines up with (within the half dot an odd-sized centre can be off by).
  const hits = best === undefined ? [] : targets.filter((at) => marks.some((m) => Math.abs(p + m - at) <= 0.5))
  return { p, hits: [...new Set(hits)] }
}

/**
 * Smart snap for a moving box (UI spec 6.5): its edges and centre snap to the label's edges and centre lines and
 * to `others`' edges and centres, within 6 screen px (6/zoom dots). Always rounds to whole dots; `off` (Alt, or
 * 吸附 off) skips the smart part.
 */
export function snapMove(rect: Box, others: Box[], label: Box, zoom: number, off = false): { x: number; y: number; guides: Guide[] } {
  if (off) return { x: Math.round(rect.x), y: Math.round(rect.y), guides: [] }
  const boxes = [label, ...others]
  const t = 6 / zoom
  const sx = snapAxis(rect.x, rect.w, boxes.flatMap((b) => [b.x, b.x + b.w / 2, b.x + b.w]), t)
  const sy = snapAxis(rect.y, rect.h, boxes.flatMap((b) => [b.y, b.y + b.h / 2, b.y + b.h]), t)
  return {
    x: sx.p, y: sy.p,
    guides: [...sx.hits.map((at): Guide => ({ axis: 'x', at })), ...sy.hits.map((at): Guide => ({ axis: 'y', at }))],
  }
}

/** Which edge of a box a resize handle drags on one axis: its start (left / top) or its end (right / bottom). */
export type Edge = 'start' | 'end'

/**
 * Which edge of [a, b] a resize is dragging, given the span [a0, b0] when the gesture began: Fabric pins one edge
 * where it started, so the other is the dragged one. Dragging past the pinned edge flips the box, and the pinned
 * edge then shows up as the far end. Undefined when that axis hasn't changed (or nothing is pinned).
 */
export function draggedEdge(a: number, b: number, a0: number, b0: number): Edge | undefined {
  const pinned = (v: number) => Math.abs(v - a0) <= 1e-3 || Math.abs(v - b0) <= 1e-3
  if (pinned(a) && !pinned(b)) return 'end'
  if (pinned(b) && !pinned(a)) return 'start'
  return undefined
}

/**
 * Smart snap for a box being resized (UI spec 6.5): the dragged edge on each axis (`x`, `y`) snaps to the same
 * targets snapMove uses (label edges and centre lines, `others`' edges and centres) within 6 screen px; the other
 * edge stays put. `keepAspect` (an image's corner) snaps whichever dragged edge is closer and scales the other
 * axis to keep the box's proportions. Returns the box unchanged and no guides when nothing is in reach, when `off`
 * (Alt, 吸附 off or 缩放吸附 off), or when a snap would shrink the box below 1 dot.
 */
export function snapResize(
  rect: Box, edges: { x?: Edge; y?: Edge }, others: Box[], label: Box, zoom: number, off = false, keepAspect = false,
): { box: Box; guides: Guide[] } {
  const none = { box: rect, guides: [] }
  if (off || (!edges.x && !edges.y)) return none
  const boxes = [label, ...others]
  const t = 6 / zoom
  const xs = boxes.flatMap((b) => [b.x, b.x + b.w / 2, b.x + b.w])
  const ys = boxes.flatMap((b) => [b.y, b.y + b.h / 2, b.y + b.h])
  // Nearest target for one dragged edge: its distance, or undefined when none is within t.
  const near = (at: number, targets: number[]) => {
    let best: number | undefined
    for (const g of targets) {
      const d = g - at
      if (Math.abs(d) <= t && (best === undefined || Math.abs(d) < Math.abs(best))) best = d
    }
    return best
  }
  // A box with one axis's dragged edge moved by d (its fixed edge kept), or undefined below 1 dot.
  const grow = (b: Box, axis: 'x' | 'y', edge: Edge, d: number): Box | undefined => {
    const [p, l] = axis === 'x' ? (['x', 'w'] as const) : (['y', 'h'] as const)
    const len = b[l] + (edge === 'end' ? d : -d)
    if (len < 1) return undefined
    return { ...b, [p]: edge === 'end' ? b[p] : b[p] + d, [l]: len }
  }
  const edgeAt = (b: Box, axis: 'x' | 'y', edge: Edge) =>
    axis === 'x' ? (edge === 'end' ? b.x + b.w : b.x) : (edge === 'end' ? b.y + b.h : b.y)

  const dx = edges.x && near(edgeAt(rect, 'x', edges.x), xs)
  const dy = edges.y && near(edgeAt(rect, 'y', edges.y), ys)
  let out: Box | undefined = rect
  if (keepAspect && edges.x && edges.y) {
    // Snap the closer axis; the other follows the aspect ratio, growing from its own fixed edge.
    const useX = dx !== undefined && (dy === undefined || Math.abs(dx) <= Math.abs(dy))
    if (!useX && dy === undefined) return none
    out = useX ? grow(rect, 'x', edges.x, dx!) : grow(rect, 'y', edges.y, dy!)
    if (!out) return none
    out = useX
      ? grow(out, 'y', edges.y, (out.w / rect.w) * rect.h - rect.h)
      : grow(out, 'x', edges.x, (out.h / rect.h) * rect.w - rect.w)
    if (!out) return none
  } else {
    if (edges.x && dx !== undefined) out = grow(out, 'x', edges.x, dx) ?? out
    if (edges.y && dy !== undefined) out = grow(out, 'y', edges.y, dy) ?? out
  }
  if (out === rect) return none
  const guides: Guide[] = []
  for (const axis of ['x', 'y'] as const) {
    const edge = edges[axis]
    if (!edge) continue
    const at = edgeAt(out, axis, edge)
    const hit = (axis === 'x' ? xs : ys).find((g) => Math.abs(g - at) <= 0.5)
    if (hit !== undefined) guides.push({ axis, at: hit })
  }
  return { box: out, guides }
}

export type Tick = { at: number; major: boolean; label?: number }

/**
 * Ruler ticks (UI spec 6.2) across [0, length] screen px, with the label's edge (0 mm) at `origin`: one per mm
 * (half mm from 800%), a number every 5 mm.
 */
export function ticks(origin: number, zoom: number, length: number): Tick[] {
  const step = zoom >= 8 ? 0.5 : 1
  const px = step * 8 * zoom // 8 dots a mm
  const out: Tick[] = []
  for (let k = Math.ceil(-origin / px); origin + k * px <= length; k++) {
    const mm = k * step || 0
    const major = mm % 5 === 0
    out.push({ at: origin + k * px, major, ...(major && { label: mm }) })
  }
  return out
}

/** Tab / Shift+Tab: the next element in z-order; undefined past either end, so focus can leave the canvas. */
export function cycle(ids: string[], selected: string[], dir: 1 | -1): string | undefined {
  const i = ids.indexOf(selected[selected.length - 1])
  return i < 0 ? ids.at(dir === 1 ? 0 : -1) : ids[i + dir]
}
