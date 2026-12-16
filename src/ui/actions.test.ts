import { beforeEach, describe, expect, it } from 'vitest'
import { labelSizeDots } from '../core/units'
import { newDoc } from '../model/defaults'
import { useStore } from '../model/store'
import type { El } from '../model/types'
import { addTile, clearAll, clearWithUndo, TILES, toggleStyle } from './actions'
import { insertToken } from './RightPanel/parts'

const s = () => useStore.getState()
const centre = (e: El) => [e.x + e.w / 2, e.y + e.h / 2]
const last = () => s().doc.elements.at(-1)!

beforeEach(() => s().load(newDoc())) // 14 × 30 mm 横向 → 240 × 112 dots

describe('添加元素 tiles', () => {
  it("add('qr') puts a qr centred on the label and selects it, in one undo step", () => {
    addTile('qr')
    const [qr] = s().doc.elements
    expect(qr.type).toBe('qr')
    expect(centre(qr)).toEqual([120, 56])
    expect(s().selectedIds).toEqual([qr.id])
    s().undo()
    expect(s().doc.elements).toEqual([])
    expect(s().canUndo).toBe(false)
  })

  it('every tile adds one selected element of its type, whole dots, inside the label', () => {
    const want: Record<string, string> = {
      text: 'text', time: 'time', serial: 'serial', barcode: 'barcode', qr: 'qr',
      image: 'image', rect: 'shape', ellipse: 'shape', line: 'shape', frame: 'shape',
    }
    expect(TILES.map((t) => t.tile).sort()).toEqual(Object.keys(want).sort())
    const { w, h } = labelSizeDots(s().doc.label)
    for (const { tile } of TILES) {
      addTile(tile)
      const e = last()
      expect(e.type, tile).toBe(want[tile])
      expect(s().selectedIds).toEqual([e.id])
      expect([e.x, e.y, e.w, e.h].every(Number.isInteger), tile).toBe(true)
      expect(e.x >= 0 && e.y >= 0 && e.x + e.w <= w && e.y + e.h <= h, `${tile} ${JSON.stringify([e.x, e.y, e.w, e.h])}`).toBe(true)
    }
    expect(s().doc.elements).toHaveLength(TILES.length)
  })

  it('tiles get the UI spec 5.1 sizes: 文本 26×5 mm 10 pt, 时间 26×3 mm 7 pt, 矩形 10×6, 椭圆 8×6, 直线 20 mm × 2 dots', () => {
    for (const t of ['text', 'time', 'rect', 'ellipse', 'line'] as const) addTile(t)
    const [t, tm, r, e, l] = s().doc.elements
    expect(t).toMatchObject({ type: 'text', w: 208, h: 40, text: '文本', style: { sizePt: 10 } })
    expect(tm).toMatchObject({ type: 'time', w: 208, h: 24, style: { sizePt: 7 } })
    expect(r).toMatchObject({ shape: 'rect', w: 80, h: 48 })
    expect(e).toMatchObject({ shape: 'ellipse', w: 64, h: 48 })
    expect(l).toMatchObject({ shape: 'line', w: 160, h: 2, strokeDots: 2 })
    for (const x of [t, tm, r, e, l]) expect(centre(x)).toEqual([120, 56])
  })

  it('二维码 is ≈10 × 10 on auto: 11 mm, so the default URL gets 3-dot modules (UI spec 7.5 example)', () => {
    addTile('qr')
    expect(last()).toMatchObject({ type: 'qr', w: 88, h: 88, module: 'auto' })
  })

  it('边框 is a 2-dot rect filling the 安全区 (0.5 mm inside the printable area)', () => {
    addTile('frame')
    // 14 mm tape on a 12 mm head: 1 mm (8 dot) band top and bottom, then 4 dots of 安全区 inset
    expect(last()).toMatchObject({ type: 'shape', shape: 'rect', x: 4, y: 12, w: 232, h: 88, strokeDots: 2, fill: false })
  })

  it('a second click on the same tile lands +1 mm (8 dots) off instead of exactly on top', () => {
    addTile('text'); addTile('text'); addTile('text')
    const [a, b, c] = s().doc.elements
    expect([b.x - a.x, b.y - a.y]).toEqual([8, 8])
    expect([c.x - a.x, c.y - a.y]).toEqual([16, 16])
    addTile('qr') // a different element at the centre is not "identical"
    expect(centre(last())).toEqual([120, 56])
  })

  it('centres on the 竖向 label too, and on a drop point when given', () => {
    s().load({ ...newDoc(), label: { ...newDoc().label, orientation: 'v' } })
    addTile('rect')
    expect(centre(last())).toEqual([56, 120])
    addTile('qr', { x: 30, y: 200 })
    expect(centre(last())).toEqual([30, 200])
  })
})

describe('清空', () => {
  it('removes every element and the selection, keeps the label settings, and is undoable', () => {
    addTile('text'); addTile('qr')
    const before = s().doc
    s().commit({ ...s().doc, label: { ...s().doc.label, material: 'white' } })
    clearAll()
    expect(s().doc.elements).toEqual([])
    expect(s().selectedIds).toEqual([])
    expect(s().doc.label.material).toBe('white')
    s().undo()
    expect(s().doc.elements.map((e) => e.id)).toEqual(before.elements.map((e) => e.id))
    s().redo()
    expect(s().doc.elements).toEqual([])
  })

  it('on an empty label it pushes no history', () => {
    clearAll()
    expect(s().canUndo).toBe(false)
  })
})

describe('清空 toast 撤销', () => {
  it('undoes the clear while nothing else has happened since', () => {
    addTile('text'); addTile('qr')
    const ids = s().doc.elements.map((e) => e.id)
    const undo = clearWithUndo()!
    expect(s().doc.elements).toEqual([])
    undo()
    expect(s().doc.elements.map((e) => e.id)).toEqual(ids)
  })
  it('does nothing once the user has moved on (added something, or undone already)', () => {
    addTile('text')
    let undo = clearWithUndo()!
    addTile('rect')
    const after = s().doc
    undo()
    expect(s().doc).toBe(after) // the rect is not undone
    undo = clearWithUndo()!
    s().undo() // ⌘Z first
    const restored = s().doc
    undo()
    expect(s().doc).toBe(restored)
  })
  it('on an empty label there is nothing to clear and no toast action', () => {
    expect(clearWithUndo()).toBeUndefined()
    expect(s().canUndo).toBe(false)
  })
})

describe('insertToken (field chip, no open 内容 field)', () => {
  const data = { name: 't', columns: ['编号'], rows: [['00421234']], checked: [true], previewRow: 0 }
  it('nothing selected: a new text element holding the token, selected, one undo step', () => {
    insertToken('编号')
    expect(last()).toMatchObject({ type: 'text', text: '{编号}' })
    expect(s().selectedIds).toEqual([last().id])
    s().undo()
    expect(s().doc.elements).toEqual([])
  })
  it('a barcode selected: appended to its content and refit to the preview row (D10)', () => {
    s().commit({ ...s().doc, data })
    addTile('barcode')
    const w = last().w
    s().update(last().id, { text: '' })
    insertToken('编号')
    expect(last()).toMatchObject({ type: 'barcode', text: '{编号}' })
    expect(last().w).not.toBe(w) // "00421234" encodes wider than the default "0042"
  })
})

describe('barcode on a narrow label', () => {
  it('is turned 90° when it is wider than the label but fits along it', () => {
    addTile('barcode')
    expect(last().angle).toBe(0)
    s().load({ ...newDoc(), label: { ...newDoc().label, orientation: 'v' } }) // 112 wide, barcode 114
    addTile('barcode')
    expect(last().angle).toBe(90)
  })
})

describe('⌘B / ⌘I / ⌘U', () => {
  const style = () => s().doc.elements.map((e) => ('style' in e ? e.style.bold : null))
  it('turns it on for every selected text unless all have it, as one step; other elements are left alone', () => {
    addTile('text')
    const a = last().id
    addTile('rect')
    const r = last().id
    addTile('time')
    const b = last().id
    s().update(a, { style: { ...(s().doc.elements[0] as Extract<El, { type: 'text' }>).style, bold: true } })
    s().select([a, r, b])
    toggleStyle('bold')
    expect(style()).toEqual([true, null, true])
    toggleStyle('bold')
    expect(style()).toEqual([false, null, false])
    s().undo()
    expect(style()).toEqual([true, null, true])
  })
})
