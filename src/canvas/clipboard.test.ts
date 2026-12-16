import { describe, expect, it } from 'vitest'
import { newElement } from '../model/defaults'
import type { El } from '../model/types'
import { CLIP_MIME, parseClipboard, writeClipboard } from './clipboard'

const at = { x: 50, y: 50 }
// A DataTransfer stand-in: jsdom has none.
const data = (items: Record<string, string> = {}, files: File[] = []) => ({
  items,
  getData: (t: string) => items[t] ?? '',
  setData: (t: string, v: string) => { items[t] = v },
  files: files as unknown as FileList,
})
const png = new File([new Uint8Array([1])], 'a.png', { type: 'image/png' })

describe('clipboard (UI spec 16.5)', () => {
  it('copy writes our MIME and the text content as text/plain', () => {
    const d = data()
    writeClipboard(d, [newElement('text', at), newElement('shape', at)])
    expect(JSON.parse(d.items[CLIP_MIME])).toHaveLength(2)
    expect(d.items['text/plain']).toBe('文本')
  })

  it('paste prefers our MIME over an image and text', () => {
    const els: El[] = [newElement('qr', at)]
    const d = data({ [CLIP_MIME]: JSON.stringify(els), 'text/plain': 'x' }, [png])
    expect(parseClipboard({ clipboardData: d })).toEqual({ els })
  })

  it('then an image file, then plain text', () => {
    expect(parseClipboard({ clipboardData: data({ 'text/plain': 'x' }, [png]) })).toEqual({ image: png })
    expect(parseClipboard({ clipboardData: data({ 'text/plain': ' 花椒\r\n八角 ' }) })).toEqual({ text: '花椒\n八角' })
    expect(parseClipboard({ clipboardData: data() })).toEqual({})
    expect(parseClipboard({ clipboardData: null })).toEqual({})
  })

  it('malformed data under our MIME falls back to the text', () => {
    const d = data({ [CLIP_MIME]: '[{"type":"nope"}]', 'text/plain': 'x' })
    expect(parseClipboard({ clipboardData: d })).toEqual({ text: 'x' })
  })
})
