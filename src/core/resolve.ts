import type { Doc, El } from '../model/types'

export type ResolveCtx = { row?: Record<string, string>; now: Date; serialIndex: number }
export type Resolved = { text: string; unknownTokens: string[] }

/** The distinct `{列名}` names in `text`, in order. */
export const tokensOf = (text: string) => [...new Set(Array.from(text.matchAll(/\{([^{}]+)\}/g), (m) => m[1]))]

/** Data row `i` as `{column: value}` (missing cells ""); undefined without a data source or that row. */
export function rowRecord(doc: Doc, i: number | undefined): Record<string, string> | undefined {
  const data = doc.data
  const row = i === undefined ? undefined : data?.rows[i]
  return row && Object.fromEntries(data!.columns.map((c, k) => [c, row[k] ?? '']))
}

// {列名} -> row[列名]. Unknown names stay literal and are reported once each.
// No row (no data source) means every token is unknown.
function substitute(text: string, row?: Record<string, string>): Resolved {
  const unknownTokens: string[] = []
  const out = text.replace(/\{([^{}]+)\}/g, (m, name: string) => {
    if (row && Object.hasOwn(row, name)) return row[name] ?? ''
    if (!unknownTokens.includes(name)) unknownTokens.push(name)
    return m
  })
  return { text: out, unknownTokens }
}

// 'yyyy-MM-dd' or 'yyyy-MM-ddTHH:mm' (<input type=date|datetime-local>) as LOCAL time.
function parseFixed(s?: string): Date | null {
  const m = s?.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/)
  if (!m) return null
  const day = Math.min(+m[3], new Date(+m[1], +m[2], 0).getDate()) // 02-31 is the end of February, not March
  return new Date(+m[1], +m[2] - 1, day, +(m[4] ?? 0), +(m[5] ?? 0))
}

function addMonths(d: Date, n: number): Date {
  const r = new Date(d)
  const day = r.getDate()
  r.setDate(1)
  r.setMonth(r.getMonth() + n)
  // clamp: Jan 31 + 1 month = Feb 28/29, not Mar 3
  r.setDate(Math.min(day, new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate()))
  return r
}

const p2 = (n: number) => String(n).padStart(2, '0')

function formatTime(el: Extract<El, { type: 'time' }>, now: Date): string {
  let d = (el.source === 'fixed' && parseFixed(el.fixed)) || new Date(now)
  const { n, unit } = el.offset
  if (unit === 'd') { d = new Date(d); d.setDate(d.getDate() + n) }
  else d = addMonths(d, unit === 'm' ? n : n * 12)
  if (Number.isNaN(d.getTime())) d = new Date(now) // an offset past what a Date can hold
  // tokens per UI spec 7.3; anything else (CJK, separators) is literal
  const f = el.format.replace(/yyyy|MM|dd|HH|mm|ss|EEE/g, (t) => {
    switch (t) {
      case 'yyyy': return String(d.getFullYear())
      case 'MM': return p2(d.getMonth() + 1)
      case 'dd': return p2(d.getDate())
      case 'HH': return p2(d.getHours())
      case 'mm': return p2(d.getMinutes())
      case 'ss': return p2(d.getSeconds())
      default: return '星期' + '日一二三四五六'[d.getDay()]
    }
  })
  return el.prefix + f + el.suffix
}

function formatSerial(el: Extract<El, { type: 'serial' }>, index: number): string {
  const digits = Math.min(15, Math.max(0, Math.trunc(el.digits) || 0)) // past 15 the arithmetic isn't exact
  let v = Math.round(el.start + index * el.step)
  if (!el.carryOver) { const m = 10 ** digits; v = ((v % m) + m) % m }
  return el.prefix + (v < 0 ? '-' : '') + String(Math.abs(v)).padStart(digits, '0') + el.suffix
}

export function resolveContent(el: El, ctx: ResolveCtx): Resolved {
  switch (el.type) {
    case 'text': case 'qr': case 'barcode': return substitute(el.text, ctx.row)
    case 'time': return { text: formatTime(el, ctx.now), unknownTokens: [] }
    case 'serial': return { text: formatSerial(el, ctx.serialIndex), unknownTokens: [] }
    default: return { text: '', unknownTokens: [] }
  }
}
