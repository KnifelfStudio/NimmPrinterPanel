import { safeArea } from '../canvas/snap'
import { fitToHead, rotate, shiftRows, type Bitmap1 } from '../core/bitmap'
import { labelSizeDots, mmToDots } from '../core/units'
import type { Doc } from '../model/types'
import type { PrintError } from './client'

export type PrintGeometry = { headDots: number; offsetXDots: number; offsetYDots: number }

/**
 * Displayed bitmap (renderBitmap output) → print bitmap: `headDots` wide (cross-feed), one row per feed dot,
 * ready for `toPacked` (n1-protocol-facts.md §3).
 * The calibration offset is in DISPLAYED coordinates (设置 › 打印偏移 水平/垂直: +x right, +y down):
 * - 竖向 'v': P = D, so x stays x and y is the feed (rows).
 * - 横向 'h': P = rotate(D, 90) clockwise, P(x', y') = D(y', H-1-x'): displayed +x is a later feed row and
 *   displayed +y is −x on the print bitmap.
 */
export function prepareForPrint(b: Bitmap1, orientation: Doc['label']['orientation'], o: PrintGeometry): Bitmap1 {
  const dx = Number.isFinite(o.offsetXDots) ? o.offsetXDots : 0
  const dy = Number.isFinite(o.offsetYDots) ? o.offsetYDots : 0
  return orientation === 'h'
    ? shiftRows(fitToHead(rotate(b, 90), o.headDots, -dy), dx)
    : shiftRows(fitToHead(b, o.headDots, dx), dy)
}

export type Job = { rowIndex?: number; serialIndex: number }

/**
 * One entry per physical label, in print order (UI spec 9.7/9.8). Copies of a row are consecutive and share its
 * serial (A-001, A-001, A-002, A-002); the serial advances once per printed row. Rows print when `rows[i] === true`
 * (范围 override), else when not unticked in `doc.data.checked` (missing = ticked).
 * No data rows: `quantity` (数量, default 1) distinct labels, serial 0..quantity-1, each `copies` times (UI spec 9.7
 * "数量 × 份数 with a serial", 7.4). `now` is accepted for the plan's signature; time content is resolved at render time.
 */
export function expandJobs(doc: Doc, o: { copies: number; quantity?: number; now?: Date; rows?: boolean[] }): Job[] {
  const count = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
  const copies = count(o.copies)
  const data = doc.data
  if (!data?.rows.length) {
    return Array.from({ length: count(o.quantity ?? 1) }, (_, serialIndex) => Array.from({ length: copies }, () => ({ serialIndex }))).flat()
  }
  const out: Job[] = []
  let serialIndex = 0
  data.rows.forEach((_, rowIndex) => {
    if (!(o.rows ? o.rows[rowIndex] === true : data.checked[rowIndex] !== false)) return
    for (let c = 0; c < copies; c++) out.push({ rowIndex, serialIndex })
    serialIndex++
  })
  return out
}

export type ResumeOption = { start: number; label: string; primary?: true; reconnect?: true }

/**
 * Choices after a job ends early (UI spec 9.7 Failed), as 0-based job indexes. `printed` = labels the printer
 * confirmed from the start of the job. The interrupted label (`printed`) may be half printed, so the default
 * (primary) reprints it; the other choice skips it. A lost link (disconnected, or a timeout from a hung write)
 * reconnects first. After 停止 the current label finished, so the job just continues.
 */
export function resumeOptions(total: number, printed: number, code: PrintError['code']): ResumeOption[] {
  if (printed >= total) return []
  if (code === 'aborted') return [{ start: printed, label: `从第 ${printed + 1} 张继续`, primary: true }]
  const re = code === 'disconnected' || code === 'timeout' ? { reconnect: true as const } : {}
  const skip: ResumeOption[] = printed + 1 < total ? [{ start: printed + 1, label: `从第 ${printed + 2} 张继续`, ...re }] : []
  return [...skip, { start: printed, label: re.reconnect ? '重新连接并继续' : `从第 ${printed + 1} 张重新打印`, primary: true, ...re }]
}

/**
 * 打印后接着编号 (UI spec 7.4): the next start of each serial with `continueAfterPrint`, after the first `printed`
 * of `jobs` (from `doc`). Counts the serial values that printed, not copies; a partial job writes back only those.
 */
export function serialWriteBack(doc: Doc, jobs: Job[], printed: number): Record<string, number> {
  const done = jobs.slice(0, Math.max(0, printed))
  if (!done.length) return {}
  const used = Math.max(...done.map(j => j.serialIndex)) + 1
  return Object.fromEntries(doc.elements.flatMap(e => (e.type === 'serial' && e.continueAfterPrint ? [[e.id, e.start + used * e.step]] : [])))
}

/** 打印校准标签 (UI spec 10): the 安全区 outline (1 dot) plus a centre cross with 3 mm arms, displayed size. */
export function calibrationBitmap(label: Doc['label']): Bitmap1 {
  const { w, h } = labelSizeDots(label)
  const b: Bitmap1 = { w, h, data: new Uint8Array(w * h) }
  const dot = (x: number, y: number) => { if (x >= 0 && x < w && y >= 0 && y < h) b.data[y * w + x] = 1 }
  const s = safeArea(label)
  for (let x = s.x; x < s.x + s.w; x++) { dot(x, s.y); dot(x, s.y + s.h - 1) }
  for (let y = s.y; y < s.y + s.h; y++) { dot(s.x, y); dot(s.x + s.w - 1, y) }
  const cx = Math.floor(w / 2)
  const cy = Math.floor(h / 2)
  const arm = mmToDots(3)
  for (let d = -arm; d <= arm; d++) { dot(cx + d, cy); dot(cx, cy + d) }
  return b
}
