/// <reference types="vite/client" />
import { ActiveSelection, Canvas, type FabricObject, type TBBox, type TPointerEvent } from 'fabric'
import { useEffect, useRef } from 'react'
import { create } from 'zustand'
import { rowRecord, type ResolveCtx } from '../core/resolve'
import { dotsToMm, fmtMm as mm, HEAD_DOTS, labelSizeDots, mmToDots } from '../core/units'
import { useStore } from '../model/store'
import { useFonts } from '../storage/fonts'
import { loadSettings } from '../storage/settings'
import { toggleStyle } from '../ui/actions'
import { bitmapCanvas, loadImages } from './images'
import { LabelBitmap } from './objects/LabelBitmap'
import type { Doc } from '../model/types'
import { warningsOf, worst } from '../ui/useWarnings'
import { bakeGeometry } from './objects/factory'
import { LabelText } from './objects/LabelText'
import { loadFonts, renderBitmap } from './render'
import { cycle, fitZoom, place, printArea, safeArea, snapMove, snapResize, stepZoom, ticks, wheelZoom, type Box, type Edge, type Guide } from './snap'
import { ACCENT, LOOK, sync } from './sync'

/**
 * View state, not part of the document or history (UI spec 16.4): zoom step, 适应窗口 mode, 吸附 toggle (and
 * 缩放时吸附, which only counts while 吸附 is on).
 * Setting `fit` to true from outside (status bar) refits; setting `zoom` zooms around the viewport centre.
 */
export const useView = create(() => ({
  zoom: 1, fit: true, snap: loadSettings().snap, snapResize: loadSettings().snapResize, preview: false, help: false,
  grid: loadSettings().pixelGrid, nudge: loadSettings().nudgeDots,
}))

/** The open right-click menu: where (client px) and whether it is an element's. */
export const useMenu = create<{ at?: { x: number; y: number; onElement: boolean } }>(() => ({}))

const WORKSPACE = '#ECEEF1' // --canvas
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
const CORNER = 6 // label corner radius in dots (die-cut stock, UI spec 6.3)
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

const num = (v: number) => String(+v.toFixed(1))
const box = (r: TBBox): Box => ({ x: r.left, y: r.top, w: r.width, h: r.height })
const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))
/**
 * UI spec 11: no shortcut while typing in a field, while composing with an IME (`isComposing`, or keyCode 229,
 * which some IMEs report on the composition's first keydown), while a dialog or popover is open, or for a key a
 * control already handled (`preventDefault`, e.g. arrow keys in a tab list).
 */
export const ignoreShortcut = (e: KeyboardEvent) => e.defaultPrevented || e.isComposing || e.keyCode === 229
  || (e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)))
  || document.querySelector('dialog[open], [role=dialog], [role=menu]') !== null

/** Something dropped on the canvas (a palette tile, later files), with the drop point in dots. */
export type DropHandler = (e: DragEvent, at: { x: number; y: number }) => void

/** The label canvas (UI spec 6, 16.1): one Fabric canvas, React owns the document, Fabric is imperative. */
export function CanvasView({ onDrop }: { onDrop?: DropHandler }) {
  const host = useRef<HTMLDivElement>(null)
  const drop = useRef(onDrop)
  drop.current = onDrop
  const count = useStore((s) => s.doc.elements.length)
  useEffect(() => mount(host.current!, drop), [])
  return (
    <div ref={host} tabIndex={0} role="application" aria-label={`标签画布，${count} 个元素`}
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', outline: 'none', background: WORKSPACE }} />
  )
}

function mount(host: HTMLDivElement, drop: { current?: DropHandler }) {
  const el = document.createElement('canvas')
  host.append(el)
  const canvas = new Canvas(el, {
    width: host.clientWidth, height: host.clientHeight,
    enableRetinaScaling: true, preserveObjectStacking: true, imageSmoothingEnabled: false, uniformScaling: false,
    selectionColor: 'rgba(217,54,54,.06)', selectionBorderColor: ACCENT, selectionLineWidth: 1,
    centeredKey: null, // Alt only bypasses smart snap (UI spec 11), not Fabric's centred scaling
  })
  Object.assign(canvas, { skipControlsDrawing: true }) // (protected) drawn in after:render, above the overflow mask
  if (import.meta.env.DEV) Object.assign(window, { __canvas: canvas })

  let tx = 0 // label top-left on screen, CSS px
  let ty = 0
  let muted = false // programmatic selection changes: don't echo them back to the store
  let guides: Guide[] = []
  let startRect: Box | undefined // the transformed object's bounding box when the gesture began
  let transforming = false // drag / resize / rotate in progress: show the size badge
  let hovered: FabricObject | undefined
  let anchor: { x: number; y: number } | undefined // screen point the next zoom change keeps fixed
  let wheel = 0 // Ctrl+wheel accumulator
  let wheelAt = 0 // its last event's timeStamp
  let space = false
  let panFrom: { x: number; y: number } | undefined
  let badges: { id: string; x: number; y: number; tip: string }[] = [] // drawn warning badges: centres, screen px

  const doc = () => useStore.getState().doc
  const size = () => labelSizeDots(doc().label)
  // The data source's preview row fills `{列名}` (UI spec 5.3).
  const resolveCtx = (): ResolveCtx => ({ row: rowRecord(doc(), doc().data?.previewRow), now: new Date(), serialIndex: 0 })

  // ---- zoom and pan (UI spec 6.1) ----
  const layout = () => {
    const z = useView.getState().zoom
    const { w, h } = size()
    tx = place(tx, w * z, canvas.width)
    ty = place(ty, h * z, canvas.height)
    canvas.setViewportTransform([z, 0, 0, z, tx, ty])
  }
  const fit = () => useView.setState({ fit: true, zoom: fitZoom({ w: canvas.width, h: canvas.height }, size()) })
  const zoomTo = (zoom: number, at?: { x: number; y: number }) => {
    anchor = at
    useView.setState({ zoom, fit: false })
  }
  const offView = useView.subscribe((v, p) => {
    if (v.fit && !p.fit) return fit()
    if (v.zoom !== p.zoom) {
      const a = anchor ?? { x: canvas.width / 2, y: canvas.height / 2 }
      tx = a.x - ((a.x - tx) * v.zoom) / p.zoom
      ty = a.y - ((a.y - ty) * v.zoom) / p.zoom
    }
    anchor = undefined
    layout()
    if (v.preview !== p.preview) refresh()
    else if (v.grid !== p.grid) canvas.requestRenderAll()
  })

  // ---- store ↔ canvas ----
  const multi = (a: FabricObject) => a.set({ ...LOOK, hasControls: false }) // multi-select only moves (6.6)
  const select = (ids: string[]) => {
    if (sameIds(ids, canvas.getActiveObjects().map((o) => o.id!))) return
    muted = true
    canvas.discardActiveObject()
    const objs = ids.map((id) => canvas.getObjects().find((o) => o.id === id)).filter((o) => o !== undefined)
    if (objs.length > 1) canvas.setActiveObject(multi(new ActiveSelection(objs, { canvas })))
    else if (objs.length) canvas.setActiveObject(objs[0])
    muted = false
    canvas.requestRenderAll()
  }
  let disposed = false
  // 像素预览: the print bitmap, drawn over the vector objects. Stale renders are dropped by sequence.
  let bitmap: HTMLCanvasElement | undefined
  let renders = 0
  const refresh = () => {
    const seq = ++renders
    if (!useView.getState().preview) {
      bitmap = undefined
      return canvas.requestRenderAll()
    }
    const { row, now } = resolveCtx()
    void renderBitmap(doc(), { row, now }).then((b) => {
      if (seq !== renders || disposed || !b.w || !b.h) return
      bitmap = bitmapCanvas(b)
      canvas.requestRenderAll()
    }).catch(() => {})
  }
  const apply = () => {
    const { doc: d, selectedIds } = useStore.getState()
    const ctx = resolveCtx()
    muted = true
    canvas.discardActiveObject() // members of an ActiveSelection hold selection-relative coordinates
    sync(canvas, d, ctx)
    muted = false
    select(selectedIds)
    canvas.requestRenderAll()
    void loadFonts(d, ctx).then(() => canvas.requestRenderAll())
    // An image just decoded: draw again, from the store as it now is.
    void loadImages(d).then((loaded) => { if (loaded && !disposed) apply() })
    refresh()
  }
  const offStore = useStore.subscribe((s, p) => {
    if (s.doc !== p.doc) {
      apply()
      const a = labelSizeDots(s.doc.label)
      const b = labelSizeDots(p.doc.label)
      if (a.w !== b.w || a.h !== b.h) fit() // new stock or orientation: back to 适应窗口
    } else if (s.selectedIds !== p.selectedIds) select(s.selectedIds)
  })
  const offFonts = useFonts.subscribe(() => apply()) // a font arrived: lay the text out again
  const fromCanvas = () => {
    const a = canvas.getActiveObject()
    if (a instanceof ActiveSelection) multi(a)
    if (muted) return
    const ids = canvas.getActiveObjects().map((o) => o.id!)
    if (!sameIds(ids, useStore.getState().selectedIds)) useStore.getState().select(ids)
  }
  canvas.on('selection:created', fromCanvas)
  canvas.on('selection:updated', fromCanvas)
  canvas.on('selection:cleared', fromCanvas)

  // ---- gestures ----
  // An image's corners keep its aspect (Shift frees it); everything else resizes freely (UI spec 6.4).
  canvas.on('before:transform', ({ transform }) => {
    canvas.uniformScaling = transform.target instanceof LabelBitmap && !!transform.target.original
    transform.target.setCoords()
    startRect = box(transform.target.getBoundingRect())
  })
  canvas.on('mouse:down:before', () => host.focus({ preventScroll: true })) // Fabric prevents the default focus move
  // Snap targets besides the label: every unselected element, the printable area and the 安全区.
  const snapTargets = () => {
    const sel = canvas.getActiveObjects()
    const others = canvas.getObjects().filter((o) => !sel.includes(o)).map((o) => box(o.getBoundingRect()))
    others.push(printArea(doc().label), safeArea(doc().label))
    return others
  }
  canvas.on('object:moving', ({ target, e }) => {
    transforming = true
    const others = snapTargets()
    target.setCoords() // Fabric fires 'moving' before it refreshes the coords
    const r = target.getBoundingRect()
    const { zoom, snap } = useView.getState()
    const s = snapMove(box(r), others, { x: 0, y: 0, ...size() }, zoom, e.altKey || !snap)
    target.set({ left: target.left + s.x - r.left, top: target.top + s.y - r.top })
    target.setCoords()
    guides = s.guides
  })
  canvas.on('object:scaling', ({ target, e }) => {
    transforming = true
    guides = snapScaling(target, e)
    // Text resizes its box, never its glyphs (UI spec 6.4): fold the scale into the box as the drag goes.
    if (target instanceof LabelText) {
      target.set({ width: target.width * target.scaleX, height: target.height * target.scaleY, scaleX: 1, scaleY: 1 })
    }
  })
  // Resize snap (UI spec 6.5): the dragged edges snap like a move does. Only for boxes square to the label
  // (0/90/180/270°), where the bounding box is the element's own outline.
  const snapScaling = (target: FabricObject, e: TPointerEvent): Guide[] => {
    const { zoom, snap, snapResize: on } = useView.getState()
    const quarter = Math.round(target.angle / 90)
    if (!startRect || Math.abs(target.angle - quarter * 90) > 0.01) return []
    target.setCoords() // Fabric fires 'scaling' before it refreshes the coords
    const r = box(target.getBoundingRect())
    // The dragged edges are the ones that left their place at the start of the gesture; Fabric pins the other.
    const moved = (a: number, b: number, a0: number, b0: number): Edge | undefined =>
      Math.abs(b - b0) > 1e-3 ? 'end' : Math.abs(a - a0) > 1e-3 ? 'start' : undefined
    const edges = {
      x: moved(r.x, r.x + r.w, startRect.x, startRect.x + startRect.w),
      y: moved(r.y, r.y + r.h, startRect.y, startRect.y + startRect.h),
    }
    const keep = canvas.uniformScaling !== !!(e as MouseEvent).shiftKey // Shift inverts uniform scaling
    const s = snapResize(r, edges, snapTargets(), { x: 0, y: 0, ...size() }, zoom, (e as MouseEvent).altKey || !snap || !on, keep)
    if (s.box === r) return []
    // At a quarter turn the screen width comes from the object's height, so its scaleY.
    const [sw, sh] = quarter % 2 ? (['scaleY', 'scaleX'] as const) : (['scaleX', 'scaleY'] as const)
    fitScale(target, sw, (b) => b.w, s.box.w, r.w)
    fitScale(target, sh, (b) => b.h, s.box.h, r.h)
    const n = box(target.getBoundingRect())
    target.set({ left: target.left + s.box.x - n.x, top: target.top + s.box.y - n.y })
    target.setCoords()
    return s.guides
  }
  canvas.on('object:rotating', ({ target, e }) => {
    transforming = true
    if (e.shiftKey) target.rotate(Math.round(target.angle / 15) * 15)
  })
  canvas.on('object:modified', ({ target, transform }) => {
    const d = doc()
    let els: Doc['elements']
    if (target instanceof ActiveSelection) {
      // A multi-selection only moves: shift its unlocked members by the selection's whole-dot travel.
      const ids = target.getObjects().map((o) => o.id)
      const dx = Math.round(target.left - (transform?.original.left ?? target.left))
      const dy = Math.round(target.top - (transform?.original.top ?? target.top))
      els = d.elements.map((e) => (ids.includes(e.id) && !e.locked ? { ...e, x: e.x + dx, y: e.y + dy } : e))
    } else {
      els = d.elements.map((e) => (e.id === target.id ? { ...e, ...bakeGeometry(target, e) } : e))
    }
    // Deferred: a commit re-syncs the canvas, which must not run inside Fabric's mouse-up handling.
    queueMicrotask(() => {
      if (doc() === d && JSON.stringify(els) !== JSON.stringify(d.elements)) useStore.getState().commit({ ...d, elements: els })
      else apply() // less than a whole dot: put the object back on the model
    })
  })
  // Enter / double-click (UI spec 11): the right panel opens 内容 and focuses it.
  const toContent = () => window.dispatchEvent(new Event('n1:content'))
  canvas.on('mouse:dblclick', ({ target }) => target && !(target instanceof ActiveSelection) && toContent())
  canvas.on('mouse:over', ({ target }) => {
    hovered = target
    canvas.requestRenderAll()
  })
  canvas.on('mouse:out', () => {
    hovered = undefined
    canvas.requestRenderAll()
  })
  canvas.on('mouse:down', ({ e }) => {
    if (space) panFrom = canvas.getViewportPoint(e)
  })
  canvas.on('mouse:move', ({ e }) => {
    if (!panFrom) return
    const p = canvas.getViewportPoint(e)
    tx += p.x - panFrom.x
    ty += p.y - panFrom.y
    panFrom = p
    layout()
  })
  // Warning badges (UI spec 6.3): hovering one shows its messages, clicking it selects its element.
  const badgeAt = (p: { x: number; y: number }) => badges.find((b) => (p.x - b.x) ** 2 + (p.y - b.y) ** 2 <= BADGE_R ** 2)
  canvas.on('mouse:move', ({ viewportPoint }) => {
    const tip = badgeAt(viewportPoint)?.tip ?? ''
    if (host.title !== tip) host.title = tip
  })
  canvas.on('mouse:up', ({ viewportPoint, isClick }) => {
    const b = isClick ? badgeAt(viewportPoint) : undefined
    if (b) useStore.getState().select([b.id])
  })
  canvas.on('mouse:up', () => {
    panFrom = undefined
    transforming = false
    startRect = undefined
    guides = []
    canvas.requestRenderAll()
  })

  const onWheel = (e: WheelEvent) => {
    e.preventDefault() // passive:false, so Ctrl+wheel doesn't zoom the page
    if (e.ctrlKey || e.metaKey) {
      // Wheel notches and pinch deltas both accumulate until they cross one step.
      const w = wheelZoom(wheel, e.deltaY, e.timeStamp - wheelAt)
      wheel = w.acc
      wheelAt = e.timeStamp
      if (!w.step) return
      const r = host.getBoundingClientRect()
      zoomTo(stepZoom(useView.getState().zoom, w.step), { x: e.clientX - r.left, y: e.clientY - r.top })
    } else {
      tx -= e.shiftKey ? e.deltaY : e.deltaX
      ty -= e.shiftKey ? 0 : e.deltaY
      layout()
    }
  }
  const panMode = (on: boolean) => {
    space = on
    canvas.selection = !on
    canvas.skipTargetFind = on
    canvas.defaultCursor = on ? 'grab' : 'default'
    canvas.setCursor(canvas.defaultCursor)
  }

  // ---- right click (UI spec 6.8) ----
  const onMenu = (e: MouseEvent) => {
    e.preventDefault()
    const target = canvas.findTarget(e)
    const st = useStore.getState()
    const active = canvas.getActiveObjects()
    // A click inside the selection keeps it; another element takes over; empty canvas keeps the selection.
    if (target && target !== canvas.getActiveObject() && !active.includes(target)) st.select([target.id!])
    useMenu.setState({ at: { x: e.clientX, y: e.clientY, onElement: !!target } })
  }

  // ---- keyboard (UI spec 11) ----
  const onKey = (e: KeyboardEvent) => {
    if (ignoreShortcut(e)) return
    const st = useStore.getState()
    const ids = st.selectedIds
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key
    const zoom = useView.getState().zoom
    if (e.ctrlKey || e.metaKey) {
      // By physical key: with Shift these type { and }.
      if (e.code === 'BracketRight') st.reorder(ids, e.shiftKey ? 'top' : 'up')
      else if (e.code === 'BracketLeft') st.reorder(ids, e.shiftKey ? 'bottom' : 'down')
      else if (k === 'b') toggleStyle('bold')
      else if (k === 'i') toggleStyle('italic')
      else if (k === 'u') toggleStyle('underline')
      else if (k === 'z') e.shiftKey ? st.redo() : st.undo()
      else if (k === 'y') st.redo()
      else if (k === 'd') st.duplicate(ids)
      else if (k === 'a') st.select(st.doc.elements.map((x) => x.id))
      else if (k === '0') fit()
      else if (k === '1') zoomTo(1)
      else if (k === '=' || k === '+') zoomTo(stepZoom(zoom, 1))
      else if (k === '-') zoomTo(stepZoom(zoom, -1))
      else return
    } else if (k === ' ' && (e.target === host || e.target === document.body)) {
      if (!e.repeat) panMode(true)
    } else if (k === 'Delete' || k === 'Backspace') {
      if (ids.length) st.remove(ids)
    } else if (k === 'Escape') st.select([])
    else if (k === '?') useView.setState({ help: true })
    else if (k === 'p' && !e.altKey) useView.setState({ preview: !useView.getState().preview })
    else if (k === 'Tab') {
      if (e.target !== host) return
      const next = cycle(st.doc.elements.map((x) => x.id), ids, e.shiftKey ? -1 : 1)
      st.select(next ? [next] : [])
      if (!next) return // past the end: focus moves on
    }
    else if (k === 'Enter' && ids.length === 1 && (e.target === host || e.target === document.body)) toContent()
    else if (ARROWS[k]) {
      const n = e.shiftKey ? mmToDots(1) : useView.getState().nudge
      st.nudge(ids, ARROWS[k][0] * n, ARROWS[k][1] * n)
    } else return
    e.preventDefault()
  }
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ' && space) panMode(false)
  }

  // ---- drawing (UI spec 6.3, 16.1) ----
  canvas.on('before:render', ({ ctx }) => {
    if (ctx === canvas.getContext()) paper(ctx, canvas.width, canvas.height, doc(), useView.getState().zoom, tx, ty)
  })
  canvas.on('after:render', ({ ctx }) => {
    if (ctx !== canvas.getContext()) return // renderTop fires after:render for the top context too
    const z = useView.getState().zoom
    const { w, h } = size()
    const scr = (r: TBBox) => ({ x: tx + r.left * z, y: ty + r.top * z, w: r.width * z, h: r.height * z })
    ctx.save()
    // Overflow: whatever lies off the label shows at 35% — a workspace-coloured wash over the off-label part of
    // each overflowing object's box (not the whole workspace, which would also wash out the label's shadow).
    const out = canvas.getObjects().map((o) => o.getBoundingRect())
      .filter((r) => r.left < -0.01 || r.top < -0.01 || r.left + r.width > w + 0.01 || r.top + r.height > h + 0.01)
    if (out.length) {
      ctx.beginPath()
      for (const s of out.map(scr)) ctx.rect(s.x - 1, s.y - 1, s.w + 2, s.h + 2)
      ctx.clip()
      ctx.beginPath()
      ctx.rect(0, 0, canvas.width, canvas.height)
      ctx.roundRect(tx, ty, w * z, h * z, CORNER * z)
      ctx.fillStyle = 'rgba(236,238,241,.65)'
      ctx.fill('evenodd')
    }
    ctx.restore()
    // Under the selection handles and badges; hidden while dragging, so the moving object shows.
    if (bitmap && !transforming) preview(ctx, bitmap, doc(), z, tx, ty)
    ctx.save()
    ctx.lineWidth = 1
    const active = canvas.getActiveObjects()
    if (hovered?.canvas && !active.includes(hovered) && hovered !== canvas.getActiveObject()) {
      const s = scr(hovered.getBoundingRect())
      ctx.strokeStyle = 'rgba(217,54,54,.4)'
      ctx.strokeRect(Math.round(s.x) - 0.5, Math.round(s.y) - 0.5, Math.round(s.w) + 1, Math.round(s.h) + 1)
    }
    ctx.strokeStyle = '#0EA5E9' // --guide
    ctx.beginPath()
    for (const g of guides) {
      const v = Math.round((g.axis === 'x' ? tx : ty) + g.at * z) + 0.5
      if (g.axis === 'x') ctx.moveTo(v, 0), ctx.lineTo(v, canvas.height)
      else ctx.moveTo(0, v), ctx.lineTo(canvas.width, v)
    }
    ctx.stroke()
    ctx.restore()
    canvas.drawControls(ctx)
    // Warning badges at each element's top-right corner, just outside it (clear of the corner handle). Only those
    // inside the viewport are drawn and hit-tested.
    const ws = warningsOf(doc())
    badges = []
    for (const o of canvas.getObjects()) {
      const mine = ws.filter((w) => w.elementId === o.id)
      const level = worst(mine)
      const s = scr(o.getBoundingRect())
      const at = { id: o.id!, x: Math.round(s.x + s.w) + 9, y: Math.round(s.y) - 9, tip: mine.map((w) => w.message).join('\n') }
      const seen = at.x > -BADGE_R && at.x < canvas.width + BADGE_R && at.y > -BADGE_R && at.y < canvas.height + BADGE_R // false for NaN
      if (!level || !seen) continue
      badge(ctx, at.x, at.y, level === 'error')
      badges.push(at)
    }
    const a = canvas.getActiveObject()
    if (transforming && a) sizeBadge(ctx, a, scr(a.getBoundingRect()))
    rulers(ctx, canvas.width, canvas.height, z, tx, ty, a && scr(a.getBoundingRect()))
  })
  const sizeBadge = (ctx: CanvasRenderingContext2D, a: FabricObject, s: { x: number; y: number; w: number; h: number }) => {
    // UI spec 6.2: "16.0 × 5.5 mm" under the selection while dragging or resizing.
    const el = doc().elements.find((e) => e.id === a.id)
    const g = el ? bakeGeometry(a, el) : { w: Math.round(a.getBoundingRect().width), h: Math.round(a.getBoundingRect().height) }
    const text = `${mm(g.w)} × ${mm(g.h)} mm`
    ctx.save()
    ctx.font = `500 11px ${FONT}`
    const bw = Math.ceil(ctx.measureText(text).width) + 16
    const x = Math.round(s.x + s.w / 2 - bw / 2)
    const y = Math.round(s.y + s.h + 12)
    ctx.beginPath()
    ctx.roundRect(x, y, bw, 20, 10)
    ctx.fillStyle = ACCENT
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, x + bw / 2, y + 10.5)
    ctx.restore()
  }

  // HTML5 drop (UI spec 5.1: drag a tile onto the canvas); the handler decides what the data is.
  const onDragOver = (e: DragEvent) => {
    if (!drop.current) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  const onDrop = (e: DragEvent) => {
    if (!drop.current) return
    e.preventDefault()
    const p = canvas.getScenePoint(e)
    drop.current(e, { x: Math.round(p.x), y: Math.round(p.y) })
    host.focus({ preventScroll: true })
  }

  host.addEventListener('wheel', onWheel, { passive: false })
  host.addEventListener('dragover', onDragOver)
  host.addEventListener('drop', onDrop)
  host.addEventListener('contextmenu', onMenu)
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKeyUp)
  const ro = new ResizeObserver(() => {
    canvas.setDimensions({ width: host.clientWidth, height: host.clientHeight })
    if (useView.getState().fit) fit()
    else layout()
  })
  ro.observe(host)
  apply()
  fit()

  return () => {
    disposed = true
    offFonts()
    offStore()
    offView()
    ro.disconnect()
    host.removeEventListener('wheel', onWheel)
    host.removeEventListener('dragover', onDragOver)
    host.removeEventListener('drop', onDrop)
    host.removeEventListener('contextmenu', onMenu)
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('keyup', onKeyUp)
    void canvas.dispose()
    host.replaceChildren()
  }
}

/**
 * Sets `key` (scaleX or scaleY) so that `measure(bounding box)` becomes `want`. The bounding size is linear in the
 * scale (scaled size plus a fixed stroke), so one probe at the proportional guess and one secant step land on it.
 */
function fitScale(o: FabricObject, key: 'scaleX' | 'scaleY', measure: (b: Box) => number, want: number, have: number) {
  if (Math.abs(want - have) < 1e-6 || have <= 0) return
  const s0 = o[key]
  const s1 = (s0 * want) / have
  o.set({ [key]: s1 })
  o.setCoords()
  const got = measure(box(o.getBoundingRect()))
  if (Math.abs(got - want) > 1e-6 && Math.abs(got - have) > 1e-9) {
    o.set({ [key]: s0 + ((want - have) * (s1 - s0)) / (got - have) })
    o.setCoords()
  }
}

const BADGE_R = 8 // 16 px badge (UI spec 6.3, 13.4)

/** A warning badge: amber "!" (提示, 警告) or red "×" (错误, the ⓧ of UI spec 13.5) — never colour alone. */
function badge(ctx: CanvasRenderingContext2D, x: number, y: number, error: boolean) {
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, BADGE_R, 0, 2 * Math.PI)
  ctx.fillStyle = error ? '#C92A2A' : '#D97706' // --danger / --warn
  ctx.fill()
  ctx.lineWidth = 1.5
  ctx.strokeStyle = '#fff' // keeps it apart from black ink
  ctx.stroke()
  ctx.fillStyle = '#fff'
  if (error) {
    ctx.beginPath()
    ctx.moveTo(x - 3, y - 3), ctx.lineTo(x + 3, y + 3)
    ctx.moveTo(x + 3, y - 3), ctx.lineTo(x - 3, y + 3)
    ctx.lineWidth = 1.75
    ctx.lineCap = 'round'
    ctx.stroke()
  } else {
    ctx.fillRect(x - 1, y - 5, 2, 6) // "!"
    ctx.fillRect(x - 1, y + 3, 2, 2)
  }
  ctx.restore()
}

let tile: HTMLCanvasElement | undefined // 透明 stock checker, 16 px

/**
 * Workspace, label, stock, 不可打印 bands, 安全区, pixel grid, caption — screen space, under the objects.
 * Never part of renderBitmap, so never printed.
 */
function paper(ctx: CanvasRenderingContext2D, cw: number, ch: number, d: Doc, z: number, tx: number, ty: number) {
  const { w, h } = labelSizeDots(d.label)
  const W = w * z
  const H = h * z
  const shape = new Path2D()
  shape.roundRect(tx, ty, W, H, CORNER * z)
  const scr = (b: Box) => ({ x: tx + b.x * z, y: ty + b.y * z, w: b.w * z, h: b.h * z })
  ctx.save()
  ctx.fillStyle = WORKSPACE
  ctx.fillRect(0, 0, cw, ch)
  ctx.save()
  ctx.shadowColor = 'rgba(16,24,40,.10)' // --shadow-2
  ctx.shadowBlur = 12
  ctx.shadowOffsetY = 4
  ctx.fillStyle = '#fff'
  ctx.fill(shape)
  ctx.restore()

  ctx.save()
  ctx.clip(shape)
  if (d.label.material === 'clear') {
    // 透明: a faint 8 px checker so "clear" reads at a glance.
    if (!tile) {
      tile = Object.assign(document.createElement('canvas'), { width: 16, height: 16 })
      const g = tile.getContext('2d')!
      g.fillStyle = '#fff'
      g.fillRect(0, 0, 16, 16)
      g.fillStyle = '#F3F4F6'
      g.fillRect(0, 0, 8, 8)
      g.fillRect(8, 8, 8, 8)
    }
    const checker = ctx.createPattern(tile, 'repeat')
    if (checker) {
      checker.setTransform(new DOMMatrix([1, 0, 0, 1, tx, ty]))
      ctx.fillStyle = checker
      ctx.fillRect(tx, ty, W, H)
    }
  }
  if (z >= 8 && useView.getState().grid) {
    // 1-dot pixel grid at ≥ 800% (UI spec 6.1).
    ctx.beginPath()
    for (let i = 1; i < w; i++) ctx.moveTo(tx + i * z + 0.5, ty), ctx.lineTo(tx + i * z + 0.5, ty + H)
    for (let i = 1; i < h; i++) ctx.moveTo(tx, ty + i * z + 0.5), ctx.lineTo(tx + W, ty + i * z + 0.5)
    ctx.strokeStyle = 'rgba(0,0,0,.06)'
    ctx.lineWidth = 1
    ctx.stroke()
  }
  const p = printArea(d.label)
  const horiz = d.label.orientation === 'h'
  const bands = horiz
    ? [{ x: 0, y: 0, w, h: p.y }, { x: 0, y: p.y + p.h, w, h: h - p.y - p.h }]
    : [{ x: 0, y: 0, w: p.x, h }, { x: p.x + p.w, y: 0, w: w - p.x - p.w, h }]
  for (const b of bands.filter((b) => b.w > 0 && b.h > 0)) {
    const s = scr(b)
    ctx.save()
    ctx.beginPath()
    ctx.rect(s.x, s.y, s.w, s.h)
    ctx.clip()
    ctx.fillStyle = 'rgba(226,229,234,.55)'
    ctx.fill()
    ctx.beginPath()
    for (let k = 0; k < s.w + s.h; k += 7) ctx.moveTo(s.x + k - s.h, s.y + s.h), ctx.lineTo(s.x + k, s.y)
    ctx.strokeStyle = 'rgba(78,89,105,.14)'
    ctx.lineWidth = 1.5
    ctx.stroke()
    if (z >= 3) {
      // Micro-label at the far end of the band, reading along it.
      const text = `不可打印 ${num(dotsToMm(horiz ? b.h : b.w))} mm`
      ctx.translate(horiz ? s.x + s.w - 20 : s.x + s.w / 2, horiz ? s.y + s.h / 2 : s.y + s.h - 20)
      if (!horiz) ctx.rotate(-Math.PI / 2)
      ctx.font = `10px ${FONT}`
      const tw = Math.ceil(ctx.measureText(text).width)
      ctx.fillStyle = 'rgba(255,255,255,.85)'
      ctx.beginPath()
      ctx.roundRect(-tw - 5, -8, tw + 10, 16, 3)
      ctx.fill()
      ctx.fillStyle = '#86909C' // --text-3
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, 0, 0.5)
    }
    ctx.restore()
  }
  const sz = scr(safeArea(d.label))
  ctx.setLineDash([4, 3])
  ctx.strokeStyle = '#C9CDD4' // --border-strong
  ctx.lineWidth = 1
  ctx.strokeRect(sz.x + 0.5, sz.y + 0.5, sz.w - 1, sz.h - 1)
  ctx.setLineDash([])
  if (!d.elements.length) {
    ctx.font = `13px ${FONT}`
    ctx.fillStyle = '#86909C'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('从左侧添加元素', tx + W / 2, ty + H / 2)
  }
  ctx.restore()

  ctx.strokeStyle = 'rgba(16,24,40,.12)' // hairline edge
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.roundRect(tx + 0.5, ty + 0.5, W - 1, H - 1, CORNER * z)
  ctx.stroke()
  // Caption under the label (UI spec 3 ④): 宽 × 长 as on the roll, plus the printable width when the head is narrower.
  const { widthMm, lengthMm, material } = d.label
  const printable = Math.min(mmToDots(widthMm), HEAD_DOTS)
  ctx.font = `12px ${FONT}`
  ctx.fillStyle = '#4E5969' // --text-2
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  ctx.fillText(`${material === 'clear' ? '透明' : '白色'} · ${num(widthMm)} × ${num(lengthMm)} mm`
    + (printable < mmToDots(widthMm) ? ` · 可打印区域 ${num(dotsToMm(printable))} × ${num(lengthMm)} mm` : '')
    + (useView.getState().preview ? ' · 像素预览' : ''), tx + W / 2, ty + H + 16)
  ctx.restore()
}

/** 像素预览 (UI spec 6.7): the print bitmap, nearest-neighbour; the 不可打印 bands stay shaded over it. */
function preview(ctx: CanvasRenderingContext2D, bitmap: HTMLCanvasElement, d: Doc, z: number, tx: number, ty: number) {
  const { w, h } = labelSizeDots(d.label)
  const p = printArea(d.label)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(tx, ty, w * z, h * z, CORNER * z)
  ctx.clip()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(bitmap, tx, ty, w * z, h * z)
  ctx.beginPath()
  ctx.rect(tx, ty, w * z, h * z)
  ctx.rect(tx + p.x * z, ty + p.y * z, p.w * z, p.h * z)
  ctx.fillStyle = 'rgba(226,229,234,.8)' // cut off by the head
  ctx.fill('evenodd')
  ctx.restore()
}

const RULER = 20

/** Top and left rulers in mm, 0 at the label's corner; `sel` (screen px) shows as a band (UI spec 6.2). */
function rulers(ctx: CanvasRenderingContext2D, cw: number, ch: number, z: number, tx: number, ty: number, sel?: Box) {
  ctx.save()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cw, RULER)
  ctx.fillRect(0, 0, RULER, ch)
  if (sel) {
    ctx.fillStyle = '#FDECEC' // --accent-soft
    ctx.fillRect(Math.max(RULER, sel.x), 0, Math.max(0, sel.x + sel.w - Math.max(RULER, sel.x)), RULER)
    ctx.fillRect(0, Math.max(RULER, sel.y), RULER, Math.max(0, sel.y + sel.h - Math.max(RULER, sel.y)))
  }
  ctx.font = `10px ${FONT}`
  ctx.fillStyle = '#86909C' // --text-3
  ctx.strokeStyle = '#C9CDD4' // --border-strong
  ctx.lineWidth = 1
  ctx.textBaseline = 'top'
  ctx.beginPath()
  for (const t of ticks(tx, z, cw)) {
    const x = Math.round(t.at) + 0.5
    if (x < RULER) continue
    ctx.moveTo(x, RULER)
    ctx.lineTo(x, RULER - (t.major ? 8 : 4))
    if (t.label !== undefined) ctx.fillText(String(t.label), x + 2, 2)
  }
  for (const t of ticks(ty, z, ch)) {
    const y = Math.round(t.at) + 0.5
    if (y < RULER) continue
    ctx.moveTo(RULER, y)
    ctx.lineTo(RULER - (t.major ? 8 : 4), y)
    if (t.label === undefined) continue
    ctx.save()
    ctx.translate(2, y - 2)
    ctx.rotate(-Math.PI / 2)
    ctx.fillText(String(t.label), 0, 0)
    ctx.restore()
  }
  ctx.moveTo(RULER, RULER + 0.5), ctx.lineTo(cw, RULER + 0.5)
  ctx.moveTo(RULER + 0.5, RULER), ctx.lineTo(RULER + 0.5, ch)
  ctx.stroke()
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, RULER, RULER)
  ctx.restore()
}
