import { controlsUtils, type Canvas, type FabricObject } from 'fabric'
import type { ResolveCtx } from '../core/resolve'
import type { Doc, El } from '../model/types'
import { createObject, sameKind, updateObject } from './objects/factory'

declare module 'fabric' {
  interface FabricObject { id?: string }
}

export const ACCENT = '#D93636'

/** Selection look (UI spec 6.3): 1.5 px accent box, 8 px white square handles bordered in accent. */
export const LOOK = {
  borderColor: ACCENT, borderScaleFactor: 1.5, cornerColor: '#fff', cornerStrokeColor: ACCENT, cornerSize: 8,
  transparentCorners: false, lockSkewingX: true, lockSkewingY: true,
} as const

/** Diffs model elements against canvas objects by id: same id and kind → update, otherwise create / remove. */
export function diffById<E extends { id: string }, O extends { id?: string }>(els: E[], objs: O[], same: (o: O, e: E) => boolean) {
  const byId = new Map(objs.map((o) => [o.id, o]))
  const update: [O, E][] = []
  const create: E[] = []
  for (const e of els) {
    const o = byId.get(e.id)
    if (o && same(o, e)) update.push([o, e])
    else create.push(e)
  }
  const kept = new Set(update.map(([o]) => o))
  return { update, create, remove: objs.filter((o) => !kept.has(o)) }
}

const ALL = ['tl', 'tr', 'bl', 'br', 'ml', 'mr', 'mt', 'mb', 'mtr']

// Handles per type (UI spec 6.4). Codes never free-scale or free-rotate (D10): QR size comes from its module
// setting and both turn in 90° steps from the panel, so QR gets no handles and a barcode only its bar height.
function handles(o: FabricObject, el: El) {
  const on = el.type === 'qr' ? [] : el.type === 'barcode' ? ['mt', 'mb']
    : el.type === 'shape' && el.shape === 'line' ? ['ml', 'mr', 'mtr'] : ALL
  o.set({ ...LOOK, hasControls: !el.locked && on.length > 0, lockMovementX: el.locked, lockMovementY: el.locked })
  o.setControlsVisibility(Object.fromEntries(ALL.map((k) => [k, on.includes(k)])))
  // Rotation handle: a 10 px circle 24 px above the box.
  Object.assign(o.controls.mtr, { offsetY: -24, sizeX: 10, sizeY: 10, render: controlsUtils.renderCircleControl })
}

/**
 * Makes the canvas objects match `doc.elements` (UI spec 16.1): diff by id, update in place, recreate on a kind
 * change, remove the rest, then restack in array (z) order. Objects must not be inside an ActiveSelection.
 */
export function sync(canvas: Canvas, doc: Doc, ctx: ResolveCtx): void {
  const { update, create, remove } = diffById(doc.elements, canvas.getObjects(), sameKind)
  canvas.remove(...remove)
  for (const o of remove) o.dispose()
  for (const [o, el] of update) updateObject(o, el, ctx)
  const made = create.map((el) => Object.assign(createObject(el, ctx), { id: el.id }))
  if (made.length) canvas.add(...made)
  const byId = new Map(canvas.getObjects().map((o) => [o.id, o]))
  doc.elements.forEach((el, i) => {
    const o = byId.get(el.id)!
    handles(o, el)
    canvas.moveObjectTo(o, i)
  })
}
