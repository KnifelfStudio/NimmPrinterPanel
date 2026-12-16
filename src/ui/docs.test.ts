import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newDoc } from '../model/defaults'
import type { Doc } from '../model/types'
import { useStore } from '../model/store'
import { clearAll, loadDraft, loadRejectedDraft, saveDraft } from '../storage/db'
import { listTemplates, loadTemplate } from '../storage/templates'
import { addTile } from './actions'
import {
  claimDraft, duplicateTemplate, flushDraft, keepInTemplate, startAutosave, guard, isDirty, newLabel, openTemplate, removeTemplate, rename, restore, save, saveAs,
  requestSave, suggestName, useSession,
} from './docs'

const s = () => useStore.getState()
const session = () => useSession.getState()
const dirty = () => isDirty(s().doc, session().saved)

beforeEach(async () => {
  await clearAll()
  useSession.setState({ saved: undefined, popover: undefined, pending: undefined, secondary: false })
  s().load(newDoc())
})

describe('saving (UI spec 9.9)', () => {
  it('a blank new label is clean; adding an element makes it dirty', () => {
    expect(dirty()).toBe(false)
    addTile('text')
    expect(dirty()).toBe(true)
  })

  it('the first Ctrl+S asks for a name, later ones save silently', async () => {
    addTile('text')
    requestSave()
    expect(session().popover).toBe('save')
    await saveAs('花椒', true)
    expect(session().popover).toBeUndefined()
    expect(dirty()).toBe(false)
    expect(s().doc.name).toBe('花椒')
    addTile('qr')
    expect(dirty()).toBe(true)
    requestSave()
    expect(session().popover).toBeUndefined()
    await vi.waitFor(() => expect(dirty()).toBe(false))
    expect(await listTemplates()).toHaveLength(1)
    expect((await loadTemplate(session().saved!.id)).elements).toHaveLength(2)
  })

  it('undo back to the saved state is clean again, and keeps the saved name', async () => {
    addTile('text')
    await saveAs('花椒', true)
    addTile('qr')
    s().undo()
    expect(dirty()).toBe(false)
    s().undo()
    expect(s().doc.name).toBe('花椒')
  })

  it('另存为 makes a second template and leaves the first', async () => {
    addTile('text')
    await saveAs('甲', true)
    addTile('qr')
    await saveAs('乙', true)
    expect((await listTemplates()).map((t) => t.name).sort()).toEqual(['乙', '甲'].sort())
  })

  it('without 同时保存数据 the template has no rows and the label is still clean', async () => {
    addTile('text')
    s().commit({ ...s().doc, data: { name: 'd', columns: ['a'], rows: [['1']], checked: [true], previewRow: 0 } })
    await saveAs('甲', false)
    expect(dirty()).toBe(false)
    expect((await loadTemplate(session().saved!.id)).data).toBeUndefined()
  })

  it('suggests the first text element as the name', () => {
    expect(suggestName(s().doc)).toBe('')
    addTile('text', undefined, '八角\n2026')
    expect(suggestName(s().doc)).toBe('八角')
  })
})

describe('leaving a document', () => {
  it('guard runs at once when clean, and holds the action while dirty', () => {
    const run = vi.fn()
    guard(run)
    expect(run).toHaveBeenCalledTimes(1)
    addTile('text')
    guard(run)
    expect(run).toHaveBeenCalledTimes(1)
    expect(session().pending).toBe(run)
  })

  it('a save started from the 未保存 dialog continues the held action', async () => {
    addTile('text')
    guard(newLabel)
    await saveAs('甲', true)
    expect(session().pending).toBeUndefined()
    expect(s().doc.elements).toEqual([])
    expect(session().saved).toBeUndefined()
  })

  it('新建 keeps the stock; opening a template restores its content and resets history', async () => {
    s().commit({ ...s().doc, label: { ...s().doc.label, lengthMm: 40 } })
    addTile('text')
    await saveAs('甲', true)
    const id = session().saved!.id
    newLabel()
    expect(s().doc.label.lengthMm).toBe(40)
    expect(s().doc.elements).toEqual([])
    await openTemplate(id)
    expect(s().doc.elements).toHaveLength(1)
    expect(s().canUndo).toBe(false)
    expect(dirty()).toBe(false)
  })

  it('rename renames the template too; 创建副本 and 删除 work on the library', async () => {
    addTile('text')
    await saveAs('甲', true)
    const id = session().saved!.id
    await rename('丙')
    expect((await loadTemplate(id)).name).toBe('丙')
    expect(dirty()).toBe(false)
    await duplicateTemplate(id)
    expect((await listTemplates()).map((t) => t.name).sort()).toEqual(['丙', '丙 副本'])
    await removeTemplate(id)
    expect((await listTemplates()).map((t) => t.name)).toEqual(['丙 副本'])
    expect(session().saved).toBeUndefined()
  })
})

describe('draft (autosave)', () => {
  it('restores the working document and what it was saved as', async () => {
    addTile('text')
    await saveAs('甲', true)
    addTile('qr')
    await flushDraft()
    const { doc } = s()
    s().load(newDoc())
    useSession.setState({ saved: undefined })
    await restore()
    expect(s().doc).toEqual(doc)
    expect(dirty()).toBe(true)
  })

  it('ignores a corrupt draft', async () => {
    await saveDraft({ doc: { nonsense: 1 } as never })
    await restore()
    expect(s().doc.elements).toEqual([])
    // kept aside: the next autosave writes over the draft itself
    expect((await loadRejectedDraft())?.doc).toEqual({ nonsense: 1 })
  })
})

describe('打印后接着编号 and the print dialog settings reach the template (UI spec 7.4, 9.7)', () => {
  const start = (n: number) => (d: Doc): Doc => ({ ...d, elements: d.elements.map((e) => (e.type === 'serial' ? { ...e, start: n } : e)) })
  const serial = () => s().doc.elements.find((e) => e.type === 'serial') as { id: string; start: number }

  it('a clean label stays clean and its template has the next number', async () => {
    addTile('serial')
    await saveAs('甲', true)
    s().updateMany([serial().id], () => ({ start: 11 }))
    await keepInTemplate(start(11))
    expect(dirty()).toBe(false)
    expect((await loadTemplate(session().saved!.id)).elements[0]).toMatchObject({ start: 11 })
  })

  it('other unsaved edits are not saved along with it', async () => {
    addTile('serial')
    await saveAs('甲', true)
    addTile('qr')
    await keepInTemplate(start(11))
    expect(dirty()).toBe(true)
    const stored = await loadTemplate(session().saved!.id)
    expect(stored.elements).toHaveLength(1)
    expect(stored.elements[0]).toMatchObject({ start: 11 })
  })
})

describe('a second tab', () => {
  afterEach(() => vi.unstubAllGlobals())
  // Web Locks as far as claimDraft uses them: the first holder keeps it, the next one gives up with its signal.
  const locks = () => {
    let held = false
    vi.stubGlobal('navigator', { locks: {
      request: (_: string, o: { signal: AbortSignal }, run: () => Promise<void>) => {
        if (!held) { held = true; return run() }
        return new Promise((_, no) => o.signal.addEventListener('abort', () => no(new DOMException('', 'AbortError'))))
      },
    } })
  }

  it('leaves the draft to the first and warns before closing with anything unsaved', async () => {
    locks()
    expect(await claimDraft()).toBe(true)
    expect(await claimDraft()).toBe(false)
    expect(session().secondary).toBe(true)
    addTile('text')
    await saveAs('甲', true)
    addTile('qr')
    await flushDraft()
    expect(await loadDraft()).toBeUndefined()
    const stop = startAutosave()
    const e = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(e)
    stop()
    expect(e.defaultPrevented).toBe(true)
  })
})
