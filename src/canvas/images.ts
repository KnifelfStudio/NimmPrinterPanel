// Image elements (UI spec 7.7, 16.2): the original stays in IndexedDB; what is drawn and printed is that original
// resampled to the element's dots and only then turned 1-bit.
import { create } from 'zustand'
import { monochrome, type Bitmap1 } from '../core/bitmap'
import type { Doc } from '../model/types'
import { getImage, putImage, type ImageRecord } from '../storage/db'

const TYPES = ['image/png', 'image/jpeg', 'image/svg+xml']
const MAX_BYTES = 20 * 1024 * 1024

/** Bumped when a load finishes, so what depends on it (warnings) is computed again. */
export const useImages = create(() => ({ version: 0 }))

const cache = new Map<string, HTMLImageElement | null>()
const pending = new Map<string, Promise<void>>()

/** The decoded original; null: gone or unreadable; undefined: not loaded yet. */
export const imageOf = (id: string) => cache.get(id)

async function decode(data: ArrayBuffer, type: string): Promise<HTMLImageElement> {
  // An <img> decodes all three, and never runs scripts in an SVG.
  const url = URL.createObjectURL(new Blob([data], { type }))
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

// Throws when the pixels can't be read back: an SVG with <foreignObject> decodes and draws, but taints the canvas,
// and every later render of it would throw.
const readable = (img: CanvasImageSource) => void processImage(img, 1, 1, 'threshold', 128, false)

const load = (id: string) => {
  let p = pending.get(id)
  if (!p) {
    pending.set(id, (p = (async () => {
      const r = await getImage(id)
      const img = r ? await decode(r.data, r.type) : null
      if (img) readable(img)
      cache.set(id, img)
    })().catch(() => void cache.set(id, null)).finally(() => {
      pending.delete(id)
      useImages.setState((s) => ({ version: s.version + 1 }))
    })))
  }
  return p
}

/** Loads every image the document shows; true if any of them wasn't ready before (so it must be drawn again). */
export async function loadImages(doc: Doc): Promise<boolean> {
  const ids = doc.elements.flatMap((e) => (e.type === 'image' && e.blobId && !cache.has(e.blobId) ? [e.blobId] : []))
  await Promise.all(ids.map(load))
  return ids.length > 0
}

/** The largest size with `w:h`'s aspect inside the box, in whole dots (at least 1). Unknown size: a square. */
export function fitSize(w: number, h: number, maxW: number, maxH: number) {
  if (!(w > 0 && h > 0)) w = h = 1
  const k = Math.min(maxW / w, maxH / h)
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

export const modeFor = (type: string) => (type === 'image/jpeg' ? 'dither' as const : 'threshold' as const)

/** Checks, decodes and stores a picked, dropped or pasted file. */
export async function importImage(file: File): Promise<ImageRecord> {
  if (!TYPES.includes(file.type)) throw new Error('只支持 PNG、JPEG 和 SVG 图片')
  if (file.size > MAX_BYTES) throw new Error('图片超过 20 MB')
  const data = await file.arrayBuffer()
  const img = await decode(data, file.type).catch(() => { throw new Error('这张图片打不开') })
  try {
    readable(img)
  } catch {
    throw new Error('这张图里有浏览器无法打印的内容，请另存为 PNG 再添加')
  }
  // An SVG without a size of its own reports 0 × 0.
  const record = { id: crypto.randomUUID(), name: file.name || '图片', type: file.type, w: img.naturalWidth || 256, h: img.naturalHeight || 256, data }
  await putImage(record)
  cache.set(record.id, img)
  return record
}

/** Resample to the target dots, then 1-bit (UI spec 16.2). */
export function processImage(
  img: CanvasImageSource, wDots: number, hDots: number, mode: 'dither' | 'threshold', threshold: number, invert: boolean,
): Bitmap1 {
  const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, wDots), height: Math.max(1, hDots) })
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return monochrome(ctx.getImageData(0, 0, c.width, c.height), mode, threshold, invert)
}

/** A 1-bit bitmap as a canvas, 1 dot per pixel; `paper: false` leaves white dots transparent. */
export function bitmapCanvas(b: Bitmap1, paper = true): HTMLCanvasElement {
  const c = Object.assign(document.createElement('canvas'), { width: b.w, height: b.h })
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(b.w, b.h)
  for (let i = 0; i < b.data.length; i++) {
    if (b.data[i]) img.data.set([0, 0, 0, 255], i * 4)
    else if (paper) img.data.set([255, 255, 255, 255], i * 4)
  }
  ctx.putImageData(img, 0, 0)
  return c
}
