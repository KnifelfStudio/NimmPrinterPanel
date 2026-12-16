import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { allFonts, clearAll, putFont } from './db'
import { fontsAvailable, fontVersion, hasFont, loadUserFonts, PIXEL_FONT, registerFont, resetFontCache } from './fonts'

// jsdom has neither FontFace nor document.fonts: a face "loads" unless its bytes start with 0.
const added: string[] = []
vi.stubGlobal('FontFace', class {
  constructor(public family: string, private buf: ArrayBuffer) {}
  async load() {
    if (!new Uint8Array(this.buf)[0]) throw new Error('not a font')
    return this
  }
})
Object.defineProperty(document, 'fonts', { value: { add: (f: { family: string }) => added.push(f.family) } })
const file = (name: string, first = 1) => new File([new Uint8Array([first, 2, 3])], name)

beforeEach(async () => {
  await clearAll()
  added.length = 0
  resetFontCache()
})

describe('fonts', () => {
  it('lists the bundled pixel font first, always available', () => {
    expect(fontsAvailable()[0].family).toBe(PIXEL_FONT)
    expect(hasFont(PIXEL_FONT)).toBe(true)
  })

  it('registerFont adds the face, persists it and lists it as 已上传', async () => {
    const before = fontVersion()
    expect(await registerFont(file('My Font".ttf'))).toBe('My Font')
    expect(added).toEqual(['My Font'])
    expect((await allFonts()).map((f) => f.family)).toEqual(['My Font'])
    expect(fontsAvailable()).toContainEqual(expect.objectContaining({ family: 'My Font', uploaded: true }))
    expect(fontVersion()).toBeGreaterThan(before)
  })

  it('rejects a file that is not a font, storing nothing', async () => {
    await expect(registerFont(file('bad.woff2', 0))).rejects.toThrow()
    expect(await allFonts()).toEqual([])
    expect(added).toEqual([])
  })

  it('loadUserFonts registers what was stored', async () => {
    await putFont({ family: 'b', name: 'b', data: new Uint8Array([1]).buffer })
    await loadUserFonts()
    expect(added).toEqual(['b'])
  })
})
