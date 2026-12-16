// 数据源 import (UI spec 5.3, 9.8): spreadsheet paste (TSV) or a CSV file → columns + rows of strings.
import Papa from 'papaparse'

export type Table = { columns: string[]; rows: string[][]; header: boolean }

// "Numeric" for header detection: digits with number/date punctuation (0042, 1,000, 3.5%, 2026-12-13, 12:30).
const numeric = (c: string) => /\d/.test(c) && /^[-+\d\s.,:/%]+$/.test(c)
// UI spec 9.8: row 1 is a header when no cell is numeric and its names are unique.
const isHeader = (r: string[]) => {
  const named = r.map((c) => c.trim()).filter(Boolean)
  return !r.some(numeric) && new Set(named).size === named.length
}
// Cells in use: trailing empty cells don't widen the table.
const used = (r: string[]) => {
  let n = r.length
  while (n && !r[n - 1].trim()) n--
  return n
}

/** Column names usable as `{列名}` tokens: braces dropped, empty ones become `列N`, duplicates `名称_2`, `名称_3`. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>()
  return names.map((raw, i) => {
    const name = raw.replace(/[{}]/g, '').trim() || `列${i + 1}`
    let k = name
    for (let n = 2; seen.has(k); n++) k = `${name}_${n}`
    seen.add(k)
    return k
  })
}

/**
 * Parsed cells → a table. `header` undefined = auto-detect. Rows are padded with "" to the widest row (an over-wide
 * row adds `列N` columns, so nothing is lost); names go through `uniqueNames`.
 */
export function table(cells: string[][], header?: boolean): Table {
  const h = cells.length > 0 && (header ?? isHeader(cells[0]))
  const head = h ? cells[0] : []
  const body = h ? cells.slice(1) : cells
  const width = body.reduce((w, r) => Math.max(w, used(r)), used(head))
  const columns = uniqueNames(Array.from({ length: width }, (_, i) => head[i] ?? ''))
  return { columns, rows: body.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? '')), header: h }
}

// The delimiter, from the first line's unquoted text: a tab means TSV (spreadsheet paste), else the most frequent
// of , ; |. So commas inside cells (北京市,朝阳区 or 1,000) stay put, and a tab inside a quoted CSV cell doesn't turn
// the file into TSV. None on the first line: TSV if a later line has a tab (a one-cell header), else one column.
function delimiterOf(text: string): string {
  let line = ''
  let first: string | undefined
  let quoted = false
  let tab = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (quoted) continue
    else if (ch !== '\n') {
      line += ch
      tab ||= ch === '\t'
    } else {
      if (line.trim()) first ??= line
      line = ''
    }
  }
  const head = first ?? line
  if (head.includes('\t')) return '\t'
  const n = (d: string) => head.split(d).length - 1
  const best = [',', ';', '|'].reduce((a, d) => (n(d) > n(a) ? d : a))
  return n(best) ? best : tab ? '\t' : '\0' // \0 is never in text: one column
}

/** Why a picked or dropped file can't be imported (UI spec 5.3: CSV and text only; no xlsx, D16); undefined if it can. */
export function fileProblem(f: { name: string; type: string }): string | undefined {
  if (/\.(csv|tsv|txt)$/i.test(f.name) || f.type.startsWith('text/')) return undefined
  return /\.xlsx?$/i.test(f.name) ? '暂不支持 xlsx，请另存为 CSV' : '只能导入 CSV 文件'
}

/**
 * A pasted table (string) or a CSV file (bytes). Bytes decode as UTF-8 when they are valid UTF-8, else as GBK
 * (Chinese Excel's CSV export); a BOM is dropped. The first line picks the delimiter: a tab → TSV (spreadsheet paste),
 * else `,` `;` or `|`, else one column. Quoted cells may hold delimiters and newlines. Blank and whitespace-only lines are dropped.
 */
export function parseTable(input: string | ArrayBuffer, opts: { header?: boolean } = {}): Table & { encoding: 'utf-8' | 'gbk' } {
  let text: string
  let encoding: 'utf-8' | 'gbk' = 'utf-8'
  if (typeof input === 'string') text = input.replace(/^﻿/, '')
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(input)
    } catch {
      text = new TextDecoder('gbk').decode(input)
      encoding = 'gbk'
    }
  }
  const { data } = Papa.parse<string[]>(text, { delimiter: delimiterOf(text), skipEmptyLines: 'greedy' })
  return { ...table(data, opts.header), encoding }
}
