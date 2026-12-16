// Clipboard (UI spec 16.5): the `copy` / `cut` / `paste` events only, so no permission prompt.
import { parseElements } from '../model/parse'
import type { El } from '../model/types'

export const CLIP_MIME = 'application/x-n1label+json'

type Data = Pick<DataTransfer, 'getData' | 'setData' | 'files'>

export function writeClipboard(data: Pick<DataTransfer, 'setData'>, els: El[]) {
  data.setData(CLIP_MIME, JSON.stringify(els))
  data.setData('text/plain', els.flatMap((e) => ('text' in e ? [e.text] : [])).join('\n'))
}

/** What to paste, by priority: our elements, then an image file, then plain text. */
export function parseClipboard(e: { clipboardData: Pick<Data, 'getData' | 'files'> | null }): { els?: El[]; image?: File; text?: string } {
  const d = e.clipboardData
  if (!d) return {}
  const ours = d.getData(CLIP_MIME)
  if (ours) {
    try {
      return { els: parseElements(JSON.parse(ours)) }
    } catch {
      // not ours after all: the other forms still paste
    }
  }
  const image = Array.from(d.files).find((f) => f.type.startsWith('image/'))
  if (image) return { image }
  const text = d.getData('text/plain').replace(/\r\n?/g, '\n').trim()
  return text ? { text } : {}
}
