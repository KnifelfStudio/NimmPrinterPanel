// Edge cases found in review: the document's life and uploaded fonts.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newDoc } from '../model/defaults'
import { useStore } from '../model/store'
import * as db from '../storage/db'
import { fontsAvailable, loadUserFonts, registerFont } from '../storage/fonts'
import { getTemplate, restoreTemplate } from '../storage/templates'
import { addTile } from './actions'
import { newLabel, openTemplate, removeTemplate, restore, saveAs, startAutosave, useSession, wipeAll } from './docs'
import { toast } from './Toast'

vi.mock('./Toast', () => ({ toast: vi.fn() }))
vi.mock('../storage/db', async (original) => {
  const real = await original<typeof db>()
  return { ...real, clearAll: vi.fn(real.clearAll), saveDraft: vi.fn(real.saveDraft) }
})
const faces: string[] = []
vi.stubGlobal('FontFace', class {
  constructor(public family: string) {}
  async load() { return this }
})
Object.defineProperty(document, 'fonts', { value: { add: (f: { family: string }) => faces.push(f.family) } })

const s = () => useStore.getState()
const session = () => useSession.getState()

beforeEach(async () => {
  await db.clearAll()
  vi.mocked(toast).mockClear()
  useSession.setState({ saved: undefined, popover: undefined, pending: undefined, secondary: false })
  s().load(newDoc())
})

afterEach(() => vi.useRealTimers())

describe('library', () => {
  it('a second tab starting up does not purge a template still offered for 撤销', async () => {
    addTile('text')
    await saveAs('甲', true)
    const { id } = session().saved!
    await removeTemplate(id)
    useSession.setState({ secondary: true })
    await restore()
    await restoreTemplate(id)
    expect((await getTemplate(id))?.deleted).toBe(false)
  })

  it('opening the template that is already open and unchanged keeps the undo history', async () => {
    addTile('text')
    await saveAs('甲', true)
    addTile('qr')
    s().undo()
    await openTemplate(session().saved!.id)
    expect(s().canRedo).toBe(true)
    s().redo()
    await openTemplate(session().saved!.id) // changed: reloads the saved one
    expect(s().doc.elements).toHaveLength(1)
  })

  it('a document replaced while saving does not take over the saved template’s id', async () => {
    addTile('text')
    const saving = saveAs('甲', true)
    newLabel()
    const fresh = s().doc.id
    await saving
    expect(s().doc.id).toBe(fresh)
    expect(session().saved).toBeUndefined()
  })
})

describe('failures are said out loud', () => {
  it('an autosave that fails toasts once until one succeeds', async () => {
    vi.useFakeTimers()
    const stop = startAutosave()
    vi.mocked(db.saveDraft).mockRejectedValueOnce(new Error('quota')).mockRejectedValueOnce(new Error('quota'))
    addTile('text')
    await vi.advanceTimersByTimeAsync(1100)
    addTile('qr')
    await vi.advanceTimersByTimeAsync(1100)
    expect(toast).toHaveBeenCalledTimes(1)
    expect(vi.mocked(toast).mock.calls[0][0]).toMatch(/草稿没能自动保存/)
    stop()
  })

  it('a failed 清除全部数据 says so and autosave carries on', async () => {
    addTile('text')
    vi.mocked(db.clearAll).mockRejectedValueOnce(new Error('blocked'))
    await wipeAll()
    expect(vi.mocked(toast).mock.calls[0][0]).toBe('清除失败：blocked')
    await vi.waitFor(async () => expect((await db.loadDraft())?.doc.elements).toHaveLength(1))
  })
})

describe('uploaded fonts', () => {
  const file = (bytes: number[]) => new File([new Uint8Array(bytes)], 'brand.ttf')

  it('a different font under the same file name is kept beside the first', async () => {
    expect(await registerFont(file([1]))).toBe('brand')
    expect(await registerFont(file([2]))).toBe('brand (2)')
    expect(await registerFont(file([1]))).toBe('brand')
    expect((await db.allFonts()).map((f) => [f.family, new Uint8Array(f.data)[0]])).toEqual([['brand', 1], ['brand (2)', 2]])
    expect(fontsAvailable().filter((f) => f.uploaded).map((f) => f.family)).toEqual(['brand', 'brand (2)'])
  })

  it('loading stored fonts again does not add their faces twice', async () => {
    await db.putFont({ family: 'other', name: 'other', data: new Uint8Array([1]).buffer })
    faces.length = 0
    await loadUserFonts()
    await loadUserFonts()
    expect(faces).toEqual(['other'])
  })
})
