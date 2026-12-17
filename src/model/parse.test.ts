import { describe, expect, it } from 'vitest'
import { newDoc, newElement } from './defaults'
import { parseDoc, parseElements } from './parse'

const at = { x: 50, y: 50 }
const types = ['text', 'time', 'serial', 'qr', 'barcode', 'image', 'shape'] as const

describe('parseDoc (untrusted JSON → Doc)', () => {
  it('accepts a document with every element type unchanged', () => {
    const doc = { ...newDoc(), elements: types.map((t) => newElement(t, at)),
      data: { name: 'a.csv', columns: ['品名'], rows: [['花椒']], checked: [true], previewRow: 0, header: true } }
    expect(parseDoc(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
  })

  it('fills fields older saves lack (continueAfterPrint defaults on)', () => {
    const { continueAfterPrint, ...old } = newElement('serial', at) as Record<string, unknown> & ReturnType<typeof newElement> & { continueAfterPrint: boolean }
    const [e] = parseDoc({ ...newDoc(), elements: [old] }).elements
    expect(e).toMatchObject({ type: 'serial', continueAfterPrint: true })
  })

  it('边框样式: missing → none (older saves), unknown → none (newer saves), known kept', () => {
    const { border, ...old } = newElement('shape', at) as Extract<ReturnType<typeof newElement>, { type: 'shape' }>
    const els = parseElements([old, { ...old, id: 'b', border: 'lace-from-the-future' }, { ...old, id: 'c', border: 'scallop' }])
    expect(els.map((e) => (e as typeof old & { border: string }).border)).toEqual(['none', 'none', 'scallop'])
    expect(() => parseElements([{ ...old, border: 3 }])).not.toThrow()
  })

  // Rejecting would throw away a whole label over one number; the bound only has to keep the canvas sane.
  it('brings out-of-range numbers back into range', () => {
    const [e] = parseDoc({ ...newDoc(), elements: [{ ...newElement('image', at), w: 1e7, h: -3 }] }).elements
    expect([e.w, e.h]).toEqual([5000, 0])
  })

  it.each([
    ['not an object', 3],
    ['no label', { ...newDoc(), label: undefined }],
    ['label too big to render', { ...newDoc(), label: { ...newDoc().label, widthMm: 1e9 } }],
    ['unknown element type', { ...newDoc(), elements: [{ type: 'video' }] }],
    ['wrong field type', { ...newDoc(), elements: [{ ...newElement('text', at), text: 5 }] }],
    ['non-finite geometry', { ...newDoc(), elements: [{ ...newElement('text', at), w: 'NaN' }] }],
    ['unknown symbology', { ...newDoc(), elements: [{ ...newElement('barcode', at), symbology: 'pdf417' }] }],
    ['ragged data', { ...newDoc(), data: { name: 'x', columns: ['a'], rows: 'no', checked: [], previewRow: 0 } }],
    ['duplicate ids', { ...newDoc(), elements: [newElement('text', at), newElement('text', at)].map((e) => ({ ...e, id: 'same' })) }],
  ])('rejects %s', (_, v) => {
    expect(() => parseDoc(v)).toThrow()
  })

  it('parseElements rejects a non-array and accepts a list', () => {
    expect(() => parseElements({})).toThrow()
    expect(parseElements([newElement('qr', at)])).toHaveLength(1)
  })
})
