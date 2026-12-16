// Putting a picture on the label (UI spec 5.1 图片, 7.7): from the picker, a drop or a paste.
import { fitSize, importImage, modeFor } from '../canvas/images'
import { safeArea } from '../canvas/snap'
import { mmToDots } from '../core/units'
import { newElement } from '../model/defaults'
import { useStore } from '../model/store'
import type { El } from '../model/types'
import { toast } from './Toast'

const ACCEPT = 'image/png,image/jpeg,image/svg+xml'
type ImageEl = Extract<El, { type: 'image' }>

export function pickFile(accept: string, then: (f: File) => void) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept })
  input.onchange = () => input.files?.[0] && then(input.files[0])
  input.click()
}

const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e))

/** Adds the file as an image element fitted inside 10 mm of height, centred in the 安全区 or on `at` (dots). */
export async function addImage(file: File, at?: { x: number; y: number }) {
  try {
    const img = await importImage(file)
    const { doc, add } = useStore.getState()
    const safe = safeArea(doc.label)
    const c = at ?? { x: safe.x + safe.w / 2, y: safe.y + safe.h / 2 }
    const { w, h } = fitSize(img.w, img.h, safe.w, Math.min(mmToDots(10), safe.h))
    const el = newElement('image', c) as ImageEl
    add({ ...el, w, h, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), blobId: img.id, mode: modeFor(img.type) })
    window.dispatchEvent(new CustomEvent('n1:content', { detail: { focus: false } }))
  } catch (e) {
    fail(e)
  }
}

export const pickImage = (at?: { x: number; y: number }) => pickFile(ACCEPT, (f) => void addImage(f, at))

/** 替换图片: the new picture inside the old box, same centre. */
export const replaceImage = (el: ImageEl) => pickFile(ACCEPT, (f) => void importImage(f).then((img) => {
  const { w, h } = fitSize(img.w, img.h, el.w, el.h)
  useStore.getState().update(el.id, {
    blobId: img.id, mode: modeFor(img.type), w, h, x: Math.round(el.x + (el.w - w) / 2), y: Math.round(el.y + (el.h - h) / 2),
  })
}).catch(fail))
