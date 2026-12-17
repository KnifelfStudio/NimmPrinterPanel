import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import type { Doc } from '../model/types'
import { clearAll, getImage, putImage, saveDraft } from './db'
import {
  deleteTemplate, exportAll, exportTemplate, ImportError, importAll, importTemplate, listTemplates, loadTemplate,
  purgeDeleted, purgeImages, restoreTemplate, saveTemplate,
} from './templates'

const bytes = new Uint8Array([137, 80, 78, 71, 0, 255]).buffer
const withImage = (): Doc => ({
  ...newDoc(), name: '花椒',
  elements: [{ ...newElement('image', { x: 40, y: 40 }), blobId: 'img1' } as Doc['elements'][number], newElement('text', { x: 90, y: 40 })],
})

beforeEach(async () => {
  await clearAll()
  await putImage({ id: 'img1', name: 'a.png', type: 'image/png', w: 2, h: 3, data: bytes })
})

describe('templates', () => {
  it('save → list → load round-trips a document with an image element', async () => {
    const doc = withImage()
    await saveTemplate(doc, 'data:thumb')
    expect(await listTemplates()).toEqual([expect.objectContaining({ id: doc.id, name: '花椒', thumb: 'data:thumb', widthMm: 14, lengthMm: 30 })])
    expect(await loadTemplate(doc.id)).toEqual(doc)
  })

  it('lists newest first; delete is soft until purged', async () => {
    const a = { ...newDoc(), updatedAt: 1 }
    const b = { ...newDoc(), updatedAt: 2 }
    await saveTemplate(a)
    await saveTemplate(b)
    expect((await listTemplates()).map((t) => t.id)).toEqual([b.id, a.id])
    await deleteTemplate(b.id)
    expect((await listTemplates()).map((t) => t.id)).toEqual([a.id])
    await restoreTemplate(b.id)
    expect(await listTemplates()).toHaveLength(2)
    await deleteTemplate(b.id)
    await purgeDeleted()
    await restoreTemplate(b.id)
    expect(await listTemplates()).toHaveLength(1)
  })

  it('export carries the image; import on an empty database restores both', async () => {
    const doc = withImage()
    const json = await (await exportTemplate(doc)).text()
    await clearAll()
    const back = await importTemplate(json)
    expect(back).toEqual(doc)
    expect(new Uint8Array((await getImage('img1'))!.data)).toEqual(new Uint8Array(bytes))
  })

  it.each(['', 'not json', '{}', '{"app":"n1label","version":1,"templates":[]}',
    '{"app":"n1label","version":1,"templates":[{"name":1}]}'])('importTemplate rejects %j with ImportError', async (s) => {
    await expect(importTemplate(s)).rejects.toBeInstanceOf(ImportError)
  })

  it('a bad file writes nothing', async () => {
    const json = JSON.parse(await (await exportTemplate(withImage())).text())
    json.templates.push({ name: 1 })
    await clearAll()
    await expect(importAll(JSON.stringify(json))).rejects.toBeInstanceOf(ImportError)
    expect(await listTemplates()).toEqual([])
    expect(await getImage('img1')).toBeUndefined()
  })

  it('exportAll → importAll restores the library; a changed template of the same id is kept as a copy', async () => {
    const doc = withImage()
    await saveTemplate(doc)
    const json = await (await exportAll()).text()
    expect(await importAll(json)).toEqual({ added: 0, fonts: 0 }) // identical: skipped
    await saveTemplate({ ...doc, name: '改过的' })
    expect(await importAll(json)).toEqual({ added: 1, fonts: 0 })
    expect((await listTemplates()).map((t) => t.name).sort()).toEqual(['改过的', '花椒'])
  })

  it('purgeImages deletes week-old images no template or draft uses, and keeps the rest', async () => {
    const week = 7 * 24 * 3600_000
    const old = { name: 'a.png', type: 'image/png', w: 2, h: 3, data: bytes, addedAt: 1 }
    for (const id of ['inTemplate', 'inDeleted', 'inDraft', 'unused']) await putImage({ ...old, id })
    await putImage({ ...old, id: 'recent', addedAt: 2 * week })
    const using = (id: string): Doc => ({ ...withImage(), id: crypto.randomUUID(), elements: [{ ...withImage().elements[0], blobId: id } as Doc['elements'][number]] })
    await saveTemplate(using('inTemplate'))
    const gone = using('inDeleted')
    await saveTemplate(gone)
    await deleteTemplate(gone.id) // restorable until the next start: its image stays
    await saveDraft({ doc: using('inDraft') })
    await purgeImages(2 * week + 1)
    for (const id of ['inTemplate', 'inDeleted', 'inDraft', 'recent']) expect(await getImage(id)).toBeDefined()
    expect(await getImage('unused')).toBeUndefined()
  })
})
