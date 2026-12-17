// IndexedDB (UI spec 2): templates, image and font bytes, the working draft. Binary data is kept as ArrayBuffer +
// mime type rather than Blob, which not every structured clone (tests, older engines) carries.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Doc } from '../model/types'

export type TemplateRecord = {
  id: string; name: string; updatedAt: number; widthMm: number; lengthMm: number; material: Doc['label']['material']
  thumb: string; doc: Doc; deleted?: boolean
  /** false: saved with 同时保存数据 unticked, so the data source is not part of this template. */
  withData?: boolean
}
/** `addedAt`: when it was stored here (absent on images stored before it was recorded); see purgeImages. */
export type ImageRecord = { id: string; name: string; type: string; w: number; h: number; data: ArrayBuffer; addedAt?: number }
export type FontRecord = { family: string; name: string; data: ArrayBuffer }
/** The working document and, when it came from or went to the library, the template it is compared against. */
export type DraftRecord = { doc: Doc; saved?: { id: string; snapshot: string; withData: boolean } }

interface Schema extends DBSchema {
  templates: { key: string; value: TemplateRecord }
  images: { key: string; value: ImageRecord }
  fonts: { key: string; value: FontRecord }
  draft: { key: string; value: DraftRecord }
}

let db: Promise<IDBPDatabase<Schema>> | undefined
export const open = () => (db ??= openDB<Schema>('n1-label', 1, {
  upgrade(d) {
    d.createObjectStore('templates', { keyPath: 'id' })
    d.createObjectStore('images', { keyPath: 'id' })
    d.createObjectStore('fonts', { keyPath: 'family' })
    d.createObjectStore('draft')
  },
}).catch((e) => {
  db = undefined // blocked or unavailable: the next call tries again
  throw e
}))

export const putImage = async (r: ImageRecord) => void (await (await open()).put('images', { ...r, addedAt: r.addedAt ?? Date.now() }))
export const getImage = async (id: string) => (await open()).get('images', id)
export const putFont = async (r: FontRecord) => void (await (await open()).put('fonts', r))
export const allFonts = async () => (await open()).getAll('fonts')
export const saveDraft = async (r: DraftRecord) => void (await (await open()).put('draft', r, 'current'))
export const loadDraft = async () => (await open()).get('draft', 'current')
/** A draft this build couldn't read is set aside before the next autosave writes over it. */
export const saveRejectedDraft = async (r: DraftRecord) => void (await (await open()).put('draft', r, 'rejected'))
export const loadRejectedDraft = async () => (await open()).get('draft', 'rejected')

/** 清除全部数据. */
export async function clearAll() {
  const d = await open()
  await Promise.all((['templates', 'images', 'fonts', 'draft'] as const).map((s) => d.clear(s)))
}
