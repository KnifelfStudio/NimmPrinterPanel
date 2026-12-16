import { beforeEach, describe, expect, it } from 'vitest'
import { useStore } from './store'
import { newDoc, newElement } from './defaults'

const s = () => useStore.getState()
const c = { x: 100, y: 50 }
const ids = () => s().doc.elements.map((e) => e.id)

beforeEach(() => s().load(newDoc()))

describe('store', () => {
  it('add appends, selects, and is undoable', () => {
    const e = newElement('text', c)
    s().add(e)
    expect(ids()).toEqual([e.id])
    expect(s().selectedIds).toEqual([e.id])
    expect(s().canUndo).toBe(true)
    s().undo()
    expect(ids()).toEqual([])
    expect(s().selectedIds).toEqual([])
    s().redo()
    expect(ids()).toEqual([e.id])
  })
  it('update patches one element', () => {
    const a = newElement('text', c), b = newElement('text', c)
    s().add(a); s().add(b)
    s().update(a.id, { x: 7 })
    expect(s().doc.elements[0].x).toBe(7)
    expect(s().doc.elements[1].x).toBe(b.x)
    s().undo()
    expect(s().doc.elements[0].x).toBe(a.x)
  })
  it('update with the same key coalesces into one undo step', () => {
    const a = newElement('text', c)
    s().add(a)
    s().update(a.id, { x: 1 }, 'nudge')
    s().update(a.id, { x: 2 }, 'nudge')
    s().update(a.id, { x: 3 }, 'nudge')
    expect(s().doc.elements[0].x).toBe(3)
    s().undo()
    expect(s().doc.elements[0].x).toBe(a.x)
  })
  it('remove deletes elements and drops them from the selection', () => {
    const a = newElement('text', c), b = newElement('qr', c), d = newElement('shape', c)
    s().add(a); s().add(b); s().add(d)
    s().select([a.id, b.id])
    s().remove([a.id, b.id])
    expect(ids()).toEqual([d.id])
    expect(s().selectedIds).toEqual([])
    s().undo()
    expect(ids()).toEqual([a.id, b.id, d.id])
  })
  it('reorder moves in z-order and ignores no-ops', () => {
    const a = newElement('text', c), b = newElement('text', c), d = newElement('text', c)
    s().add(a); s().add(b); s().add(d)
    s().reorder([a.id], 'top');    expect(ids()).toEqual([b.id, d.id, a.id])
    s().reorder([a.id], 'down');   expect(ids()).toEqual([b.id, a.id, d.id])
    s().reorder([a.id], 'up');     expect(ids()).toEqual([b.id, d.id, a.id])
    s().reorder([a.id], 'bottom'); expect(ids()).toEqual([a.id, b.id, d.id])
    s().reorder([a.id], 'down');   expect(ids()).toEqual([a.id, b.id, d.id])
    s().undo()                   // no-op pushed nothing: undoes 'bottom'
    expect(ids()).toEqual([b.id, d.id, a.id])
  })
  it('reorder moves several elements at once, in one step', () => {
    const a = newElement('text', c), b = newElement('text', c), d = newElement('text', c)
    s().add(a, b, d)
    s().reorder([a.id, b.id], 'top')
    expect(ids()).toEqual([d.id, a.id, b.id])
    s().undo()
    expect(ids()).toEqual([a.id, b.id, d.id])
  })
  it('updateMany patches several elements in one undo step', () => {
    const a = newElement('text', c), b = newElement('qr', c)
    s().add(a, b)
    s().updateMany([a.id, b.id], (e) => ({ x: e.x + 5 }))
    expect(s().doc.elements.map((e) => e.x)).toEqual([a.x + 5, b.x + 5])
    s().undo()
    expect(s().doc.elements.map((e) => e.x)).toEqual([a.x, b.x])
  })
  it('a live updateMany (slider drag) shows the change without a step; the release commits one', () => {
    const a = newElement('text', c)
    s().add(a)
    s().load(s().doc)
    for (const x of [1, 2, 3]) s().updateMany([a.id], () => ({ x }), 'slider', true)
    expect(s().doc.elements[0].x).toBe(3)
    expect(s().canUndo).toBe(false)
    s().updateMany([a.id], () => ({ x: 4 }), 'slider')
    s().undo()
    expect(s().doc.elements[0].x).toBe(a.x)
  })
  it('updateMany that changes nothing (style compared field by field) pushes no step and notifies no one', () => {
    const a = newElement('text', c)
    s().add(a)
    s().load(s().doc)
    const before = s().doc
    let calls = 0
    const off = useStore.subscribe(() => calls++)
    s().updateMany([a.id], (e) => ({ x: e.x, style: { ...(e as Extract<typeof e, { type: 'text' }>).style } }))
    s().updateMany([a.id], () => ({}))
    off()
    expect([calls, s().doc === before, s().canUndo]).toEqual([0, true, false])
  })
  it('a slider released on its last live value still commits the drag as one step', () => {
    const a = newElement('text', c)
    s().add(a)
    s().load(s().doc)
    s().updateMany([a.id], () => ({ x: 9 }), 'slider', true)
    s().updateMany([a.id], () => ({ x: 9 }), 'slider')
    expect(s().canUndo).toBe(true)
    s().undo()
    expect(s().doc.elements[0].x).toBe(a.x)
  })
  it('select replaces the selection and is not part of history', () => {
    const a = newElement('text', c), b = newElement('text', c)
    s().add(a); s().add(b)
    s().select([a.id]); expect(s().selectedIds).toEqual([a.id])
    s().select([]); expect(s().selectedIds).toEqual([])
    expect(s().canRedo).toBe(false)
  })
  it('undo/redo with nothing to do is a no-op', () => {
    const before = s().doc
    s().undo(); s().redo()
    expect(s().doc).toBe(before)
  })
  it('commit replaces the doc', () => {
    const d = { ...newDoc(), name: 'x' }
    s().commit(d)
    expect(s().doc.name).toBe('x')
    s().undo()
    expect(s().doc.name).not.toBe('x')
  })
  it('add and remove notify subscribers once, never with a stale selection', () => {
    const a = newElement('text', c), b = newElement('text', c)
    s().add(a)
    const seen: { ids: string[]; sel: string[] }[] = []
    const off = useStore.subscribe((st) => seen.push({ ids: st.doc.elements.map((e) => e.id), sel: st.selectedIds }))
    s().add(b)
    expect(seen).toEqual([{ ids: [a.id, b.id], sel: [b.id] }])
    seen.length = 0
    s().remove([b.id])
    expect(seen).toEqual([{ ids: [a.id], sel: [] }])
    off()
  })
  it('update with an unknown id does nothing and pushes no history', () => {
    const a = newElement('text', c)
    s().add(a)
    s().load(s().doc) // fresh history: nothing to undo
    const before = s().doc
    let calls = 0
    const off = useStore.subscribe(() => calls++)
    s().update('nope', { x: 1 })
    off()
    expect(calls).toBe(0)
    expect(s().doc).toBe(before)
    expect(s().canUndo).toBe(false)
  })
  it('add takes several elements: one set(), one undo step, all selected', () => {
    const a = newElement('text', c), b = newElement('qr', c)
    let calls = 0
    const off = useStore.subscribe(() => calls++)
    s().add(a, b)
    off()
    expect(calls).toBe(1)
    expect(ids()).toEqual([a.id, b.id])
    expect(s().selectedIds).toEqual([a.id, b.id])
    s().undo()
    expect(ids()).toEqual([])
  })
  it('nudge moves unlocked elements by whole dots; repeats coalesce per selection', () => {
    const a = newElement('text', c), b = { ...newElement('text', c), locked: true }, d = newElement('text', c)
    s().add(a, b, d)
    s().nudge([a.id, b.id], 1, 0)
    s().nudge([a.id, b.id], 0, 8)
    s().nudge([a.id, b.id], 1, 0)
    const [na, nb, nd] = s().doc.elements
    expect([na.x - a.x, na.y - a.y]).toEqual([2, 8])
    expect([nb.x, nb.y]).toEqual([b.x, b.y]) // locked
    expect([nd.x, nd.y]).toEqual([d.x, d.y]) // not selected
    s().undo()
    expect(s().doc.elements[0].x).toBe(a.x)
    expect(s().doc.elements[0].y).toBe(a.y)
  })
  it('nudge with nothing movable pushes no history', () => {
    const b = { ...newElement('text', c), locked: true }
    s().add(b)
    s().load(s().doc)
    s().nudge([b.id], 1, 0)
    s().nudge([], 1, 0)
    expect(s().canUndo).toBe(false)
  })
  it('duplicate copies with new ids, offset +1 mm (8 dots), on top and selected, in one step', () => {
    const a = newElement('text', c), b = newElement('qr', c)
    s().add(a, b)
    s().duplicate([a.id, b.id])
    const els = s().doc.elements
    expect(els).toHaveLength(4)
    const [ca, cb] = els.slice(2)
    expect(ca).toEqual({ ...a, id: ca.id, x: a.x + 8, y: a.y + 8 })
    expect(cb).toEqual({ ...b, id: cb.id, x: b.x + 8, y: b.y + 8 })
    expect(new Set([a.id, b.id, ca.id, cb.id]).size).toBe(4)
    expect(s().selectedIds).toEqual([ca.id, cb.id])
    s().undo()
    expect(ids()).toEqual([a.id, b.id])
  })
  it('commit bumps doc.updatedAt', () => {
    const d = { ...newDoc(), updatedAt: 1 }
    s().commit(d)
    expect(s().doc.updatedAt).toBeGreaterThan(1)
    const a = newElement('text', c)
    s().load({ ...newDoc(), updatedAt: 1 })
    s().add(a)
    expect(s().doc.updatedAt).toBeGreaterThan(1)
  })

  it('setPreviewRow: clamped to the rows, no undo step; data edits through commit are undoable', () => {
    const data = { name: 't', columns: ['品名'], rows: [['花椒'], ['八角'], ['孜然']], checked: [true, true, true], previewRow: 0 }
    s().setPreviewRow(1) // no data: nothing
    expect(s().doc.data).toBeUndefined()
    s().commit({ ...s().doc, data })
    s().setPreviewRow(2)
    expect(s().doc.data?.previewRow).toBe(2)
    s().setPreviewRow(9)
    expect(s().doc.data?.previewRow).toBe(2)
    s().setPreviewRow(-3)
    expect(s().doc.data?.previewRow).toBe(0)
    s().undo() // the commit, not the preview steps
    expect(s().doc.data).toBeUndefined()
  })
})
