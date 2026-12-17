// The template library and its file format (UI spec 5.2, 9.9): one JSON file carrying documents, images and
// uploaded fonts — the only backup path.
import { fingerprint, parseDoc } from '../model/parse'
import type { Doc } from '../model/types'
import { allFonts, getImage, open, type FontRecord, type ImageRecord, type TemplateRecord } from './db'

export class ImportError extends Error {
  name = 'ImportError'
}

export async function saveTemplate(doc: Doc, thumb = '', withData = true): Promise<void> {
  const { widthMm, lengthMm, material } = doc.label
  const stored = withData ? doc : { ...doc, data: undefined }
  await (await open()).put('templates', {
    id: doc.id, name: doc.name, updatedAt: doc.updatedAt, widthMm, lengthMm, material, thumb, doc: stored,
    ...(!withData && { withData }),
  })
}

export type TemplateInfo = Omit<TemplateRecord, 'doc' | 'deleted'>

/** The library without the deleted ones, newest first. */
export async function listTemplates(): Promise<TemplateInfo[]> {
  const all = await (await open()).getAll('templates')
  return all.filter((r) => !r.deleted).sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ doc: _doc, deleted: _deleted, ...info }) => info)
}

export const getTemplate = async (id: string) => (await open()).get('templates', id)
const record = async (id: string) => {
  const r = await getTemplate(id)
  if (!r) throw new Error('模板不存在')
  return r
}
export const loadTemplate = async (id: string): Promise<Doc> => parseDoc((await record(id)).doc)

const patch = async (id: string, p: Partial<TemplateRecord>) => {
  const db = await open()
  const r = await db.get('templates', id)
  if (r) await db.put('templates', { ...r, ...p })
}
/** Soft delete: restorable until the next start (`purgeDeleted`). */
export const deleteTemplate = (id: string) => patch(id, { deleted: true })
export const restoreTemplate = (id: string) => patch(id, { deleted: false })
export const setThumb = (id: string, thumb: string) => patch(id, { thumb })

export async function purgeDeleted() {
  const db = await open()
  for (const r of await db.getAll('templates')) if (r.deleted) await db.delete('templates', r.id)
}

/** A week: an unused image is kept this long, since another open tab may hold it in a document not saved yet. */
const IMAGE_GRACE_MS = 7 * 24 * 3600_000

/**
 * Deletes the image bytes no template (deleted ones included, they can still be restored) and no draft refers to,
 * once they're older than IMAGE_GRACE_MS. Without it, removed and replaced images (≤ 20 MB each) stayed for good.
 * Run at start, after purgeDeleted, in the tab that holds the draft.
 */
export async function purgeImages(now = Date.now()) {
  const db = await open()
  const docs = [...(await db.getAll('templates')).map((r) => r.doc), ...(await db.getAll('draft')).map((r) => r.doc)]
  // A draft that couldn't be parsed is kept as stored: read its elements defensively.
  const used = new Set(docs.flatMap((d) => (Array.isArray(d?.elements) ? d.elements : [])
    .flatMap((e) => (e?.type === 'image' && typeof e.blobId === 'string' ? [e.blobId] : []))))
  // Keys first: only the unused images are read (their bytes can be large).
  for (const id of await db.getAllKeys('images')) {
    if (used.has(id)) continue
    const r = await db.get('images', id)
    if (r && now - (r.addedAt ?? 0) > IMAGE_GRACE_MS) await db.delete('images', id)
  }
}

// ---- the file ----

const APP = 'n1label'
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/svg+xml']
type Packed<T> = Omit<T, 'data'> & { data: string }
type FileJson = { app: typeof APP; version: 1; templates: Doc[]; images: Packed<ImageRecord>[]; fonts: Packed<FontRecord>[] }

function toBase64(data: ArrayBuffer): string {
  const bytes = new Uint8Array(data)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromBase64 = (s: string): ArrayBuffer => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer

async function file(docs: Doc[], fonts: (f: FontRecord) => boolean): Promise<Blob> {
  const ids = new Set(docs.flatMap((d) => d.elements.flatMap((e) => (e.type === 'image' && e.blobId ? [e.blobId] : []))))
  const images = (await Promise.all([...ids].map(getImage))).filter((i) => i !== undefined)
  const json: FileJson = {
    app: APP, version: 1, templates: docs,
    images: images.map((i) => ({ ...i, data: toBase64(i.data) })),
    fonts: (await allFonts()).filter(fonts).map((f) => ({ ...f, data: toBase64(f.data) })),
  }
  return new Blob([JSON.stringify(json)], { type: 'application/json' })
}

/** One document, with its images and the uploaded fonts it uses. */
export function exportTemplate(doc: Doc): Promise<Blob> {
  const used = new Set(doc.elements.flatMap((e) => ('style' in e ? [e.style.font] : [])))
  return file([doc], (f) => used.has(f.family))
}
/** 导出全部: the whole library with its images and every uploaded font. */
export async function exportAll(): Promise<Blob> {
  const all = await (await open()).getAll('templates')
  return file(all.filter((r) => !r.deleted).map((r) => r.doc), () => true)
}

// Everything is checked and decoded before anything is written, so a bad file changes nothing.
function read(json: string) {
  try {
    const v = JSON.parse(json) as FileJson
    if (v?.app !== APP || v.version !== 1) throw new Error('not a label file')
    const docs = v.templates.map(parseDoc)
    const images = (v.images ?? []).map((i): ImageRecord => {
      if (![i.id, i.name, i.data].every((s) => typeof s === 'string') || !IMAGE_TYPES.includes(i.type)) throw new Error('image')
      return { id: i.id, name: i.name, type: i.type, w: Number(i.w) || 0, h: Number(i.h) || 0, data: fromBase64(i.data) }
    })
    const fonts = (v.fonts ?? []).map((f): FontRecord => {
      if (![f.family, f.name, f.data].every((s) => typeof s === 'string')) throw new Error('font')
      return { family: f.family, name: f.name, data: fromBase64(f.data) }
    })
    if (!docs.length && !fonts.length) throw new Error('empty')
    return { docs, images, fonts }
  } catch (e) {
    throw new ImportError(`这不是 N1 标签文件，或文件已损坏（${e instanceof Error ? e.message : String(e)}）`)
  }
}

// Images and fonts keep what's already there: an id or family that exists is the same thing.
async function putAssets({ images, fonts }: { images: ImageRecord[]; fonts: FontRecord[] }) {
  const db = await open()
  for (const i of images) if (!(await db.get('images', i.id))) await db.put('images', { ...i, addedAt: Date.now() })
  let added = 0
  for (const f of fonts) if (!(await db.get('fonts', f.family))) await db.put('fonts', f), added++
  return added
}

/** 从文件导入: the file's first document (to open), its images and fonts stored. The library is not touched. */
export async function importTemplate(json: string): Promise<Doc> {
  const f = read(json)
  if (!f.docs.length) throw new ImportError('文件里没有模板')
  await putAssets(f)
  return f.docs[0]
}

/**
 * 导入: adds the file's templates to the library. One already there (same content) is skipped; a different one
 * under an id in use is added as a copy, so nothing is ever overwritten.
 */
export async function importAll(json: string): Promise<{ added: number; fonts: number }> {
  const f = read(json)
  const fonts = await putAssets(f)
  const db = await open()
  const have = (await db.getAll('templates')).filter((r) => !r.deleted)
  const seen = new Set(have.map((r) => fingerprint(r.doc, { id: false })))
  let added = 0
  for (const doc of f.docs) {
    const print = fingerprint(doc, { id: false })
    if (seen.has(print)) continue
    seen.add(print)
    const used = await db.get('templates', doc.id)
    await saveTemplate(used ? { ...doc, id: crypto.randomUUID() } : doc)
    added++
  }
  return { added, fonts }
}
