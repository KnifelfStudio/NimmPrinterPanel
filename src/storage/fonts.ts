import { create } from 'zustand'
import { allFonts, putFont } from './db'

/** The bundled pixel font (OFL 1.1, public/fonts/; declared by @font-face in ui/app.css). */
export const PIXEL_FONT = 'Fusion Pixel 12px'

/** A label font the 字体 tab offers (UI spec 7.2 字体). `cjk`: has Chinese glyphs. */
export type FontInfo = { family: string; name: string; cjk: boolean; uploaded?: boolean }

// Curated macOS + Windows families (UI spec 7.2 "Where fonts come from"), CJK first.
const CURATED: FontInfo[] = [
  ['PingFang SC', '苹方-简'], ['Hiragino Sans GB', '冬青黑体'], ['Songti SC', '宋体-简'], ['Kaiti SC', '楷体-简'],
  ['Heiti SC', '黑体-简'], ['Yuanti SC', '圆体-简'], ['Microsoft YaHei', '微软雅黑'], ['DengXian', '等线'],
  ['SimSun', '宋体'], ['SimHei', '黑体'], ['KaiTi', '楷体'], ['FangSong', '仿宋'], ['Noto Sans CJK SC', '思源黑体'],
].map(([family, name]): FontInfo => ({ family, name, cjk: true })).concat(
  ['Helvetica Neue', 'Helvetica', 'Arial', 'Verdana', 'Georgia', 'Times New Roman', 'Menlo', 'Courier New', 'Consolas']
    .map((family) => ({ family, name: family, cjk: false })),
)

let cache: FontInfo[] | undefined
let width: ((font: string) => number) | null | undefined
const installed = new Map<string, boolean>()
const uploaded = new Map<string, FontInfo>()
let system: FontInfo[] = [] // 显示全部系统字体, this session only

/** Bumped by `resetFontCache`: anything derived from font availability keys its cache on this (or subscribes). */
export const useFonts = create(() => ({ version: 0 }))
export const fontVersion = () => useFonts.getState().version

/** Forget what's installed (call after a font is added or loaded); `hasFont` measures again. */
export function resetFontCache() {
  installed.clear()
  cache = undefined
  width = undefined
  useFonts.setState((s) => ({ version: s.version + 1 }))
}

/**
 * Whether `family` renders: a sample measured in it, with a generic fallback behind, differs from the fallback alone
 * (monospace or serif). True without a 2D canvas (tests).
 * Cached until `resetFontCache` (an upload, a face finishing to load).
 */
export function hasFont(family: string): boolean {
  if (width === undefined) {
    const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
    width = ctx && ((font) => {
      ctx.font = `32px ${font}`
      return ctx.measureText('mmmmmmmmmmlli 花椒 Abc 123').width
    })
  }
  if (!width) return true
  const f = family.replace(/["\\]/g, '')
  // Ours to load: never "missing", also not in the moment before the face has loaded.
  if (f === PIXEL_FONT || uploaded.has(f)) return true
  let ok = installed.get(f)
  if (ok === undefined) installed.set(f, (ok = ['monospace', 'serif'].some((g) => width!(`"${f}", ${g}`) !== width!(g))))
  return ok
}

/**
 * The fonts to offer: the bundled pixel font, the uploaded ones, the curated families that are installed
 * (`hasFont`; without a 2D canvas, in tests, all of them) and, once asked for, every system family.
 */
export function fontsAvailable(): FontInfo[] {
  if (cache) return cache
  const list = [{ family: PIXEL_FONT, name: '缝合像素 12px', cjk: true }, ...uploaded.values(),
    ...CURATED.filter((f) => hasFont(f.family)), ...system]
  return (cache = list.filter((f, i) => list.findIndex((o) => o.family === f.family) === i))
}

async function addFace(family: string, data: ArrayBuffer) {
  const face = new FontFace(family, data.slice(0))
  await face.load() // rejects for anything that isn't a font
  document.fonts.add(face)
  // ponytail: an uploaded font is taken to have Chinese glyphs; only the 中文 filter and 不含中文 tag depend on it.
  uploaded.set(family, { family, name: family, cjk: true, uploaded: true })
}

const sameBytes = (a: ArrayBuffer, b: ArrayBuffer) => {
  const [x, y] = [new Uint8Array(a), new Uint8Array(b)]
  return x.length === y.length && x.every((v, i) => v === y[i])
}

/**
 * 上传字体 (UI spec 7.2): registers the face and keeps it in IndexedDB. Returns the family name: the file's, with
 * " (2)" etc. when another font already has it (templates using that one keep it).
 */
export async function registerFont(file: File): Promise<string> {
  const base = file.name.replace(/\.[^.]*$/, '').replace(/["\\]/g, '').trim() || '自定义字体'
  const data = await file.arrayBuffer()
  const stored = await allFonts()
  let family = base
  let same
  for (let n = 2; (same = stored.find((f) => f.family === family)) && !sameBytes(same.data, data); n++) family = `${base} (${n})`
  await addFace(family, data)
  await putFont({ family, name: family, data })
  resetFontCache()
  return family
}

/** Registers the stored uploads (at start and after an import). */
export async function loadUserFonts() {
  for (const f of await allFonts()) if (!uploaded.has(f.family)) await addFace(f.family, f.data).catch(() => {})
  resetFontCache()
}

type LocalFont = { family: string }
export const canQuerySystemFonts = () => typeof window !== 'undefined' && 'queryLocalFonts' in window
/** 显示全部系统字体 (queryLocalFonts; Chrome asks for permission). Returns how many families there are. */
export async function loadSystemFonts(): Promise<number> {
  const all = await (window as unknown as { queryLocalFonts(): Promise<LocalFont[]> }).queryLocalFonts()
  system = [...new Set(all.map((f) => f.family))].map((family) => ({ family, name: family, cjk: true }))
  resetFontCache()
  return system.length
}

const FAV = 'n1.fonts.fav'
const RECENT = 'n1.fonts.recent'
const read = (key: string): string[] => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
const write = (key: string, list: string[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    // storage full or blocked: favourites are a convenience
  }
}

/** 收藏 and 最近 (families, newest first), kept in localStorage. */
export const favFonts = () => read(FAV)
export const toggleFav = (family: string) => {
  const l = favFonts()
  write(FAV, l.includes(family) ? l.filter((f) => f !== family) : [family, ...l])
}
export const recentFonts = () => read(RECENT)
export const pushRecentFont = (family: string) => write(RECENT, [family, ...recentFonts().filter((f) => f !== family)].slice(0, 8))
