import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { History } from './history'
import { newDoc } from './defaults'
import type { Doc } from './types'

const d = (name: string): Doc => ({ ...newDoc(), name })

describe('History', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0) })
  afterEach(() => vi.useRealTimers())

  it('starts empty', () => {
    const h = new History()
    expect(h.canUndo).toBe(false)
    expect(h.canRedo).toBe(false)
    expect(h.undo()).toBeUndefined()
    expect(h.redo()).toBeUndefined()
  })
  it('3 pushes: undo twice returns the first doc, redo walks forward', () => {
    const h = new History()
    h.push(d('a')); h.push(d('b')); h.push(d('c'))
    expect(h.undo()?.name).toBe('b')
    expect(h.undo()?.name).toBe('a')
    expect(h.canUndo).toBe(false)
    expect(h.canRedo).toBe(true)
    expect(h.redo()?.name).toBe('b')
    expect(h.redo()?.name).toBe('c')
    expect(h.canRedo).toBe(false)
  })
  it('same key within the window coalesces into one entry', () => {
    const h = new History()
    h.push(d('pre'))
    h.push(d('x1'), 'k'); vi.advanceTimersByTime(100)
    h.push(d('x2'), 'k'); vi.advanceTimersByTime(100)
    h.push(d('x3'), 'k')
    expect(h.undo()?.name).toBe('pre')
    expect(h.canUndo).toBe(false)
    expect(h.redo()?.name).toBe('x3')
  })
  it('does not coalesce after the window, with a different key, or without a key', () => {
    const h = new History()
    h.push(d('pre'))
    h.push(d('a'), 'k'); vi.advanceTimersByTime(601)
    h.push(d('b'), 'k')
    h.push(d('c'), 'other')
    h.push(d('e')); h.push(d('f'))
    expect(h.undo()?.name).toBe('e')
    expect(h.undo()?.name).toBe('c')
    expect(h.undo()?.name).toBe('b')
    expect(h.undo()?.name).toBe('a')
    expect(h.undo()?.name).toBe('pre')
  })
  it('caps at 100 entries', () => {
    const h = new History()
    for (let i = 0; i < 101; i++) h.push(d(String(i)))
    let n = 0
    let last: Doc | undefined
    for (let u = h.undo(); u; u = h.undo()) { n++; last = u }
    expect(n).toBe(99)
    expect(last?.name).toBe('1')
  })
  it('a push after undo clears redo', () => {
    const h = new History()
    h.push(d('a')); h.push(d('b'))
    h.undo()
    h.push(d('c'))
    expect(h.canRedo).toBe(false)
    expect(h.undo()?.name).toBe('a')
  })
  it('does not alias pushed or returned docs', () => {
    const h = new History()
    const a = d('a')
    h.push(a); h.push(d('b'))
    a.name = 'mutated'
    const got = h.undo()!
    expect(got.name).toBe('a')
    got.name = 'mutated2'
    h.redo()
    expect(h.undo()?.name).toBe('a')
  })

  it('an unchanged data table is carried across steps (shared, not re-cloned) and never aliased to callers', () => {
    const h = new History()
    const data = { name: 't', columns: ['品名'], rows: [['花椒']], checked: [true], previewRow: 0 }
    const a = { ...d('a'), data }
    h.push(a); h.push({ ...a, name: 'b' }); h.push({ ...a, name: 'c', data: { ...data, rows: [['八角']] } })
    const b = h.undo()!
    expect(b).toMatchObject({ name: 'b', data: { rows: [['花椒']] } })
    expect(() => { b.data!.rows[0][0] = 'mutated' }).toThrow(TypeError) // frozen like a pushed table (dev and tests)
    expect(h.undo()!.data!.rows).toEqual([['花椒']])
    expect(h.redo()!.data).not.toBe(h.undo()!.data)
  })

  it('after undo, or a 预览 row change, the next push shares the table instead of cloning it again', () => {
    const h = new History()
    const data = { name: 't', columns: ['品名'], rows: [['花椒']], checked: [true], previewRow: 0 }
    h.push({ ...d('a'), data }); h.push({ ...d('b'), data })
    const back = h.undo()!
    h.push({ ...back, name: 'c' })
    const moved = { ...back.data!, previewRow: 1 }
    h.push({ ...back, name: 'e', data: moved })
    // The entries hand out clones, so look at what they hold through their (frozen, shared) row arrays.
    const entries = (h as unknown as { entries: Doc[] }).entries
    expect(entries.map((e) => e.name)).toEqual(['a', 'c', 'e'])
    expect(entries[1].data!.rows).toBe(entries[0].data!.rows)
    expect(entries[2].data!.rows).toBe(entries[0].data!.rows)
    expect(entries[2].data!.previewRow).toBe(1)
    expect(entries[1].data!.previewRow).toBe(0)
  })

  it('a pushed data table is frozen (dev and tests): mutating it in place would corrupt the shared history', () => {
    const data = { name: 't', columns: ['品名'], rows: [['花椒']], checked: [true], previewRow: 0 }
    new History().push({ ...d('a'), data })
    expect(() => { data.rows[0][0] = 'x' }).toThrow(TypeError)
    expect(() => { data.checked.push(false) }).toThrow(TypeError)
  })
})
