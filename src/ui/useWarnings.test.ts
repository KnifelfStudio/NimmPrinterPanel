import { afterAll, expect, it, vi } from 'vitest'
import { newDoc, newElement } from '../model/defaults'
import type { Doc, El } from '../model/types'
import { resetFontCache } from '../storage/fonts'
import { warningsOf } from './useWarnings'

// jsdom has no 2D canvas: a fake whose text is wider in an "installed" family than in the generic fallbacks.
const installed = new Set<string>()
const spy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
  let font = ''
  return {
    get font() { return font },
    set font(f: string) { font = f },
    measureText: (t: string) => ({ width: t.length * ([...installed].some((f) => font.includes(`"${f}"`)) ? 2 : 1) }),
  } as never
})
afterAll(() => spy.mockRestore())

it('resetFontCache: a font that became available clears FONT_MISSING, without a document change', () => {
  const text = newElement('text', { x: 120, y: 56 }) as Extract<El, { type: 'text' }>
  const doc: Doc = { ...newDoc(), elements: [{ ...text, style: { ...text.style, font: '后来装的字体' } }] }
  const missing = () => warningsOf(doc).some((w) => w.code === 'FONT_MISSING')
  expect(missing()).toBe(true)
  installed.add('后来装的字体')
  expect(missing()).toBe(true) // cached: same doc, fonts not reset
  resetFontCache()
  expect(missing()).toBe(false)
})
