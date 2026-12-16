import { describe, expect, it } from 'vitest'
import { diffById } from './sync'

describe('diffById', () => {
  it('splits into update / create / remove by id, recreating objects of the wrong kind', () => {
    const objs = [{ id: 'a', kind: 'text' }, { id: 'b', kind: 'text' }, { id: 'c', kind: 'rect' }, {}]
    const els = [{ id: 'c', kind: 'ellipse' }, { id: 'a', kind: 'text' }, { id: 'd', kind: 'qr' }]
    const r = diffById(els, objs, (o, e) => o.kind === e.kind)
    expect(r.update).toEqual([[objs[0], els[1]]])
    expect(r.create).toEqual([els[0], els[2]])
    expect(r.remove).toEqual([objs[1], objs[2], objs[3]])
  })
  it('is a no-op diff when everything matches', () => {
    const objs = [{ id: 'a' }, { id: 'b' }]
    const r = diffById([{ id: 'b' }, { id: 'a' }], objs, () => true)
    expect(r).toEqual({ update: [[objs[1], { id: 'b' }], [objs[0], { id: 'a' }]], create: [], remove: [] })
  })
})
