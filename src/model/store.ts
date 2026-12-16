import { create } from 'zustand'
import { nudge, restack } from '../core/arrange'
import { mmToDots } from '../core/units'
import { newDoc } from './defaults'
import { History } from './history'
import type { Doc, El } from './types'

let history = new History()

type Store = {
  doc: Doc
  selectedIds: string[]
  canUndo: boolean
  canRedo: boolean
  load(doc: Doc): void
  commit(doc: Doc, coalesceKey?: string): void
  select(ids: string[]): void
  setPreviewRow(i: number): void
  /** New name (and id, for 另存为) on the document and its whole history: not an undo step. */
  relabel(p: { name?: string; id?: string }): void
  add(...els: El[]): void
  update(id: string, patch: Partial<El>, coalesceKey?: string): void
  updateMany(ids: string[], patch: (el: El) => Partial<El>, coalesceKey?: string, live?: boolean): void
  remove(ids: string[]): void
  nudge(ids: string[], dx: number, dy: number): void
  duplicate(ids: string[]): void
  reorder(ids: string[], to: 'top' | 'up' | 'down' | 'bottom'): void
  undo(): void
  redo(): void
}

const flags = () => ({ canUndo: history.canUndo, canRedo: history.canRedo })
// A patch value equal to what's there; objects (style, offset) compare one level deep.
const same = (a: unknown, b: unknown): boolean => a === b || (!!a && !!b && typeof a === 'object' && typeof b === 'object'
  && Object.keys(a).length === Object.keys(b).length
  && Object.entries(a).every(([k, v]) => v === (b as Record<string, unknown>)[k]))
// A live (slider) change is on screen but not yet in history: its release must push even if it changes nothing more.
let livePending = false
const keep = (doc: Doc, sel: string[]) => sel.filter((i) => doc.elements.some((e) => e.id === i))

export const useStore = create<Store>((set, get) => {
  const initial = newDoc()
  history.push(initial)
  // The single write path for edits: one set() so subscribers never see a doc with a stale selection.
  const apply = (doc: Doc, key?: string, extra?: { selectedIds: string[] }) => {
    livePending = false
    const next = { ...doc, updatedAt: Date.now() }
    history.push(next, key)
    set({ doc: next, ...extra, ...flags() })
  }
  return {
    doc: initial,
    selectedIds: [],
    canUndo: false,
    canRedo: false,

    // Replace the whole document and reset history (open / new).
    load(doc) {
      history = new History()
      livePending = false
      history.push(doc)
      set({ doc, selectedIds: [], ...flags() })
    },
    commit: (doc, key) => apply(doc, key),
    relabel(p) {
      history.amend((d) => ({ ...d, ...p }))
      set({ doc: { ...get().doc, ...p } })
    },
    select: (ids) => set({ selectedIds: ids }),
    // 预览 row (UI spec 5.3): a view of the data like the selection, so not an undo step (16.4). Clamped to the rows.
    setPreviewRow(i) {
      const { doc } = get()
      if (!doc.data) return
      const previewRow = Math.max(0, Math.min(doc.data.rows.length - 1, Math.round(i) || 0))
      if (previewRow !== doc.data.previewRow) set({ doc: { ...doc, data: { ...doc.data, previewRow } } })
    },
    add(...els) {
      const { doc } = get()
      apply({ ...doc, elements: [...doc.elements, ...els] }, undefined, { selectedIds: els.map((e) => e.id) })
    },
    // Coalesce keys are global to the history: callers must make them unique per
    // target and gesture, e.g. `nudge:${id}`, or edits to different elements merge.
    update: (id, patch, key) => get().updateMany([id], () => patch, key),
    // One step for all of `ids`; none when nothing changes (no-op align, flip, re-picked value). `live` (a slider
    // mid-drag) shows the change without a history step; the release then commits the final value as one.
    updateMany(ids, patch, key, live) {
      const { doc } = get()
      let changed = false
      const elements = doc.elements.map((e) => {
        if (!ids.includes(e.id)) return e
        const { id: _id, type: _type, ...p } = patch(e) as Record<string, unknown> // identity isn't patchable
        if (Object.entries(p).every(([k, v]) => same(v, e[k as keyof El]))) return e
        changed = true
        return { ...e, ...p } as El
      })
      if (!changed && !(livePending && !live)) return
      if (live) {
        livePending = true
        set({ doc: { ...doc, elements } })
      } else apply({ ...doc, elements }, key)
    },
    remove(ids) {
      const { doc, selectedIds } = get()
      const next = { ...doc, elements: doc.elements.filter((e) => !ids.includes(e.id)) }
      if (next.elements.length === doc.elements.length) return
      apply(next, undefined, { selectedIds: keep(next, selectedIds) })
    },
    // Arrow keys: moves the unlocked ones; repeats within the history window merge per selection.
    nudge(ids, dx, dy) {
      const { doc } = get()
      if (!doc.elements.some((e) => ids.includes(e.id) && !e.locked)) return
      apply({ ...doc, elements: nudge(doc.elements, ids, dx, dy) }, `nudge:${ids.join(',')}`)
    },
    // 创建副本: offset +1 mm, on top, selected (UI spec 11).
    duplicate(ids) {
      const d = mmToDots(1)
      const els = get().doc.elements.filter((e) => ids.includes(e.id))
      if (els.length) get().add(...els.map((e) => ({ ...structuredClone(e), id: crypto.randomUUID(), x: e.x + d, y: e.y + d })))
    },
    // array order = z-order, so 'up' means towards the end; no step when nothing moves
    reorder(ids, to) {
      const { doc } = get()
      const els = restack(doc.elements, ids, to)
      if (els.some((e, i) => e !== doc.elements[i])) get().commit({ ...doc, elements: els })
    },
    undo() {
      const doc = history.undo()
      if (doc) set({ doc, selectedIds: keep(doc, get().selectedIds), ...flags() })
    },
    redo() {
      const doc = history.redo()
      if (doc) set({ doc, selectedIds: keep(doc, get().selectedIds), ...flags() })
    },
  }
})
