// The trust boundary for documents that come from outside the running app: imported files, pasted elements, and
// records saved by an older build. Every field is checked against `newElement`'s shape for that type; a missing
// field takes its default (that is the whole migration story, e.g. serial.continueAfterPrint), a wrong one rejects.
import { BORDER_IDS } from '../core/borders'
import { uniqueNames } from '../core/csv'
import { MAX_DOTS } from '../core/units'
import { newDoc, newElement } from './defaults'
import { validSize } from './stock'
import type { Doc, El } from './types'

const ENUMS: Record<string, readonly unknown[]> = {
  type: ['text', 'time', 'serial', 'qr', 'barcode', 'image', 'shape'],
  material: ['clear', 'white'], orientation: ['h', 'v'],
  source: ['print', 'fixed'], unit: ['d', 'm', 'y'],
  color: ['black', 'white', 'invert'], align: ['left', 'center', 'right', 'justify'], valign: ['top', 'middle', 'bottom'],
  ecc: ['L', 'M', 'Q', 'H'], symbology: ['code128', 'ean13', 'ean8', 'upca', 'code39', 'itf14'],
  mode: ['dither', 'threshold'], shape: ['rect', 'round', 'ellipse', 'line'],
}
// Numbers that size a canvas or a loop: [min, max]. Out of range is brought back in, not rejected: one bad number
// must not cost the whole label.
const RANGE: Record<string, [number, number]> = {
  x: [-1e5, 1e5], y: [-1e5, 1e5], w: [0, MAX_DOTS], h: [0, MAX_DOTS], strokeDots: [0, 200], quiet: [0, 20],
  sizePt: [1, 400], textSizePt: [1, 100], letterMm: [-10, 50], lineMm: [-10, 50], digits: [0, 20],
}
// Far past anything the editor is used for: these only stop a hostile file.
const MAX_ELEMENTS = 5000
const MAX_ROWS = 1_000_000

const fail = (what: string): never => { throw new Error(`invalid document: ${what}`) }
const obj = (v: unknown, what: string) =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : fail(what)

// `raw` read as the shape of `like`: each of like's keys must have like's type, or is defaulted when absent.
function shaped<T extends object>(raw: unknown, like: T): T {
  const o = obj(raw, 'not an object')
  return Object.fromEntries(Object.entries(like).map(([k, d]) => [k, o[k] === undefined ? d : field(k, o[k], d)])) as T
}
function field(k: string, v: unknown, d: unknown): unknown {
  // QR module is 'auto' | 1–6, barcode module 1–4
  if (k === 'module') return v === 'auto' || [1, 2, 3, 4, 5, 6].includes(v as number) ? v : fail(k)
  // A 边框样式 this build doesn't know (a newer file) prints as a plain frame rather than costing the label.
  if (k === 'border') return typeof v === 'string' && BORDER_IDS.includes(v) ? v : 'none'
  if (d && typeof d === 'object') return shaped(v, d)
  if (typeof v !== typeof d) fail(k)
  if (ENUMS[k] && !ENUMS[k].includes(v)) fail(k)
  if (typeof v !== 'number') return v
  if (Number.isNaN(v)) fail(k)
  const [lo, hi] = RANGE[k] ?? [-1e15, 1e15]
  return Math.min(hi, Math.max(lo, v))
}

function element(raw: unknown): El {
  const type = obj(raw, 'element').type
  if (!ENUMS.type.includes(type)) fail('element type')
  const like = newElement(type as El['type'], { x: 0, y: 0 })
  const e = shaped(raw, like)
  const fixed = (raw as { fixed?: unknown }).fixed
  if (e.type === 'time' && fixed !== undefined) e.fixed = typeof fixed === 'string' ? fixed : fail('fixed')
  return e
}

export function parseElements(raw: unknown): El[] {
  if (!Array.isArray(raw) || raw.length > MAX_ELEMENTS) fail('elements')
  const els = (raw as unknown[]).map(element)
  if (new Set(els.map((e) => e.id)).size !== els.length) fail('duplicate element ids')
  return els
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : fail('data')

function data(raw: unknown): NonNullable<Doc['data']> {
  const o = obj(raw, 'data')
  if (typeof o.name !== 'string' || !Array.isArray(o.rows) || o.rows.length > MAX_ROWS || !Array.isArray(o.checked)) fail('data')
  const rows = (o.rows as unknown[]).map(strings)
  const previewRow = Number.isInteger(o.previewRow) ? (o.previewRow as number) : 0
  return {
    name: o.name as string, columns: uniqueNames(strings(o.columns)), rows,
    checked: (o.checked as unknown[]).map((c) => c !== false),
    previewRow: Math.max(0, Math.min(rows.length - 1, previewRow)),
    ...(typeof o.header === 'boolean' && { header: o.header }),
  }
}

export function parseDoc(raw: unknown): Doc {
  const o = obj(raw, 'document')
  if (!o.label || !o.elements) fail('label and elements are required')
  const like = newDoc()
  const { id, name, updatedAt, label } = shaped(o, { id: like.id, name: like.name, updatedAt: like.updatedAt, label: like.label })
  if (!validSize(label)) fail('label size')
  const speed = (o.label as { speed?: unknown }).speed
  return {
    id, name, updatedAt,
    label: { ...label, ...(typeof speed === 'number' && { speed }) },
    elements: parseElements(o.elements),
    ...(o.data !== undefined && { data: data(o.data) }),
  }
}

const sorted = (_: string, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v

/**
 * What makes two documents "the same label": everything but when it was saved and which row is previewed
 * (and, with `data: false`, the data source). Key order doesn't matter.
 */
export const fingerprint = (doc: Doc, opts: { data?: boolean; id?: boolean } = {}) => JSON.stringify({
  ...doc,
  updatedAt: 0,
  ...(opts.id === false && { id: '' }),
  data: opts.data === false || !doc.data ? undefined : { ...doc.data, previewRow: 0 },
}, sorted)
