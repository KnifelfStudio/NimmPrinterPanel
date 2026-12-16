import { imageOf, useImages } from '../canvas/images'
import { fontCss } from '../canvas/objects/LabelText'
import type { Measure } from '../core/textLayout'
import { HEAD_DOTS, ptToDots } from '../core/units'
import { rowRecord } from '../core/resolve'
import { computeWarnings, lintRows, lintRowsWithin, type Level, type RowWarning, type WarnCtx, type Warning } from '../core/warnings'
import { useStore } from '../model/store'
import type { Doc } from '../model/types'
import { fontVersion, hasFont, useFonts } from '../storage/fonts'

let ctx2d: CanvasRenderingContext2D | null | undefined
// As LabelText measures when it draws.
const measure: Measure = (g, st) => {
  ctx2d!.font = fontCss(st, ptToDots(st.sizePt))
  return ctx2d!.measureText(g).width
}

let last: { doc: Doc; assets: string; list: Warning[] } | undefined

const ctxOf = (doc: Doc): WarnCtx => {
  ctx2d ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  return { headDots: HEAD_DOTS, fontsAvailable: hasFont, imageMissing: (id) => imageOf(id) === null, columns: doc.data?.columns, measure: ctx2d ? measure : undefined }
}

/**
 * The document's warnings (UI spec 8) in the app's context: the N1 head, installed fonts, the data source's columns
 * and preview row (as the canvas shows it) and the canvas's text measure. Memoised on the document, which carries
 * the data, and on the fonts and images loaded.
 */
export function warningsOf(doc: Doc): Warning[] {
  const assets = `${fontVersion()}:${useImages.getState().version}`
  if (last?.doc !== doc || last.assets !== assets) {
    const list = computeWarnings(doc, { ...ctxOf(doc), row: rowRecord(doc, doc.data?.previewRow) })
    last = { doc, assets, list }
  }
  return last.list
}

/** `warningsOf` the current document; re-renders when it, the fonts or the images change. */
export function useWarnings() {
  useFonts((s) => s.version)
  useImages((s) => s.version)
  return warningsOf(useStore((s) => s.doc))
}

/** The most serious level among `ws`; undefined when there are none. */
export const worst = (ws: Warning[]): Level | undefined =>
  ws.some((w) => w.level === 'error') ? 'error' : ws.some((w) => w.level === 'warn') ? 'warn' : ws.length ? 'info' : undefined

/** Per-row warnings (core lintRows) of `rows` (default all) in the same context as `warningsOf`. */
export const rowWarningsOf = (doc: Doc, rows?: number[]): RowWarning[] => lintRows(doc, ctxOf(doc), rows)
/** `rowWarningsOf` with a time budget (core lintRowsWithin): what fits in `ms`, and how many rows that was. */
export const rowWarningsWithin = (doc: Doc, rows: number[], ms: number) => lintRowsWithin(doc, ctxOf(doc), rows, ms)
