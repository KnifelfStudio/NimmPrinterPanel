import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import { computeWarnings } from '../core/warnings'
import { getImage, putImage } from '../storage/db'
import { fitSize, imageOf, importImage, loadImages, modeFor } from './images'

describe('images', () => {
  it('fits an image inside a box keeping its aspect, in whole dots', () => {
    expect(fitSize(1200, 800, 224, 80)).toEqual({ w: 120, h: 80 })
    expect(fitSize(800, 100, 224, 80)).toEqual({ w: 224, h: 28 })
    expect(fitSize(4000, 1, 224, 80)).toEqual({ w: 224, h: 1 })
    expect(fitSize(0, 0, 224, 80)).toEqual({ w: 80, h: 80 })
  })

  it('dithers photos and thresholds artwork by default', () => {
    expect([modeFor('image/jpeg'), modeFor('image/png'), modeFor('image/svg+xml')]).toEqual(['dither', 'threshold', 'threshold'])
  })

  it('refuses a file that is not a PNG, JPEG or SVG', async () => {
    await expect(importImage(new File(['x'], 'a.gif', { type: 'image/gif' }))).rejects.toThrow('PNG')
  })

  it('a blob that is gone loads once as missing, and warns', async () => {
    const e = { ...newElement('image', { x: 100, y: 50 }), blobId: 'gone' } as ReturnType<typeof newElement>
    const doc = { ...newDoc(), elements: [e] }
    expect(await loadImages(doc)).toBe(true)
    expect(imageOf('gone')).toBeNull()
    expect(await loadImages(doc)).toBe(false)
    const w = computeWarnings(doc, { headDots: 96, fontsAvailable: () => true, imageMissing: (id) => imageOf(id) === null })
    expect(w.find((x) => x.code === 'IMAGE_PLACEHOLDER')?.message).toContain('丢失')
  })
})

describe('an image the canvas may not read back (an SVG with foreignObject)', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })
  // It decodes and draws, then reading the pixels back throws.
  const taint = () => {
    vi.stubGlobal('Image', class { naturalWidth = 10; naturalHeight = 10; src = ''; async decode() {} })
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }))
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage() {}, getImageData() { throw new DOMException('tainted', 'SecurityError') },
    } as never)
  }

  it('is refused on import, with a way out', async () => {
    taint()
    await expect(importImage(new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' }))).rejects.toThrow('PNG')
  })

  it('that is already stored counts as unreadable instead of being drawn', async () => {
    taint()
    await putImage({ id: 'tainted', name: 'a.svg', type: 'image/svg+xml', w: 10, h: 10, data: new ArrayBuffer(1) })
    const e = { ...newElement('image', { x: 100, y: 50 }), blobId: 'tainted' } as ReturnType<typeof newElement>
    await loadImages({ ...newDoc(), elements: [e] })
    expect(imageOf('tainted')).toBeNull()
    expect(await getImage('tainted')).toBeDefined()
  })
})
