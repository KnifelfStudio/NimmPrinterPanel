import { useEffect, useRef, useState, type DragEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { create } from 'zustand'
import { fitCode } from '../../core/arrange'
import { fileProblem, parseTable, table, type Table } from '../../core/csv'
import { rowRecord, tokensOf } from '../../core/resolve'
import { useStore } from '../../model/store'
import type { Doc, El } from '../../model/types'
import { MOD } from '../actions'
import { Icon } from '../icons'
import { FieldChip, LiveText } from '../RightPanel/parts'
import { toast } from '../Toast'
import { rowWarningsOf, warningsOf, worst } from '../useWarnings'

type Data = NonNullable<Doc['data']>

/** 查看表格 drawer (UI spec 5.3): view state, not part of the document. */
export const useDrawer = create(() => ({ open: false }))

const st = () => useStore.getState()
// Every data change is one undo step (UI spec 5.3); `key` coalesces typing in a cell (16.4).
const put = (data: Data | undefined, key?: string) => st().commit({ ...st().doc, data }, key)
// A change to the current data (read now: a row click may have moved the preview row within the same event).
const change = (f: (d: Data) => Partial<Data>, key?: string) => {
  const d = st().doc.data
  if (d) put({ ...d, ...f(d) }, key)
}
const ticked = (d: Data, i: number) => d.checked[i] !== false
const isBound = (e: El) => 'text' in e && tokensOf(e.text).length > 0
const isCode = (e: El) => (e.type === 'barcode' || e.type === 'qr') && isBound(e)

/** Replaces the data source, every row ticked, row 1 previewed; codes bound to a column refit to it (D10). */
function load(t: Table, name: string) {
  const { doc } = st()
  const next = { ...doc, data: { name, columns: t.columns, rows: t.rows, checked: t.rows.map(() => true), previewRow: 0, header: t.header } }
  const row = rowRecord(next, 0)
  st().commit({ ...next, elements: row ? doc.elements.map((e) => (isCode(e) ? ({ ...e, ...fitCode(e, {}, row) } as El) : e)) : doc.elements })
}

function importInput(input: string | ArrayBuffer, name: string): boolean {
  const t = parseTable(input)
  if (!t.columns.length) {
    toast('没有读到表格内容')
    return false
  }
  load(t, name)
  toast(`已导入 ${t.rows.length} 行 · ${t.columns.length} 列${t.encoding === 'gbk' ? '（GBK 编码）' : ''}`)
  return true
}

async function readFile(f: File | undefined) {
  if (!f) return false
  const why = fileProblem(f)
  if (why) toast(why)
  return !why && importInput(await f.arrayBuffer(), f.name)
}

// 第一行是表头: the same cells read again with row 1 as names or as data.
const setHeader = (d: Data, on: boolean) => load(table(d.header === false ? d.rows : [d.columns, ...d.rows], on), d.name)

function remove() {
  useDrawer.setState({ open: false })
  put(undefined)
  const after = st().doc
  toast('已移除数据源', { label: '撤销', run: () => { if (st().doc === after) st().undo() } })
}

/** 粘贴表格 / 导入 CSV (UI spec 5.3 empty state); a CSV file can also be dropped here. `onDone` after an import. */
function Import({ onDone }: { onDone?: () => void }) {
  const file = useRef<HTMLInputElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [over, setOver] = useState(false)
  const done = (ok: boolean) => { if (ok) onDone?.() }
  // The clipboard read needs a permission; without it (or with nothing to read) the paste box takes ⌘V instead.
  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText()
      if (t.trim()) return done(importInput(t, '粘贴的表格'))
    } catch {
      // denied or unsupported
    }
    box.current?.focus()
  }
  const files = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  return (
    <div className={over ? 'empty dsimport over' : 'empty dsimport'}
      onDragOver={(e) => { if (files(e)) { e.preventDefault(); setOver(true) } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (!files(e)) return; e.preventDefault(); setOver(false); void readFile(e.dataTransfer.files[0]).then(done) }}>
      <div className="ew"><Icon name="table" size="lg" /></div>
      <h3>批量打印</h3>
      <p>导入表格，每一行打印一张标签。<br />列可以插入到文本、二维码和条码中。</p>
      <div className="acts">
        <button type="button" className="btn block" onClick={() => void paste()}><Icon name="paste" size="sm" />粘贴表格</button>
        <button type="button" className="btn block" onClick={() => file.current?.click()}><Icon name="file" size="sm" />导入 CSV</button>
        <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden aria-label="选择 CSV 文件"
          onChange={(e) => { void readFile(e.target.files?.[0]).then(done); e.target.value = '' }} />
        <textarea ref={box} className="pastebox" rows={2} aria-label="粘贴表格内容" placeholder={`或在这里按 ${MOD}V 粘贴`}
          onPaste={(e) => { e.preventDefault(); done(importInput(e.clipboardData.getData('text'), '粘贴的表格')) }} />
      </div>
      <p className="note">从 Excel / WPS / Numbers 复制单元格后点「粘贴表格」，也可以把 CSV 文件拖到这里。</p>
      {onDone && <button type="button" className="link" onClick={onDone}>取消</button>}
    </div>
  )
}

/** ◀ 第 3 / 42 行 ▶: steps the preview row the canvas shows (UI spec 5.3). */
function RowNav({ d, compact }: { d: Data; compact?: boolean }) {
  const i = d.previewRow
  const n = d.rows.length
  return (
    <span className="rownav">
      <button type="button" className="ibtn xs" aria-label="上一行" disabled={i <= 0} onClick={() => st().setPreviewRow(i - 1)}><Icon name="arL" size="sm" /></button>
      <span className="num">{compact ? `第 ${i + 1} 行` : `第 ${i + 1} / ${n} 行`}</span>
      <button type="button" className="ibtn xs" aria-label="下一行" disabled={i >= n - 1} onClick={() => st().setPreviewRow(i + 1)}><Icon name="arR" size="sm" /></button>
    </span>
  )
}

/** 数据源 tab (UI spec 5.3): import, then the loaded summary — 表头 toggle, field chips, preview row, 查看表格. */
export function DataSource() {
  const d = useStore((s) => s.doc.data)
  const drawer = useDrawer((s) => s.open)
  const [replacing, setReplacing] = useState(false)
  if (!d || replacing) return <Import onDone={d ? () => setReplacing(false) : undefined} />
  const n = d.rows.length
  const on = d.rows.filter((_, i) => ticked(d, i)).length
  const row = d.rows[d.previewRow]
  return (
    <div className="ds">
      <div className="dshead">
        <Icon name="file" size="sm" />
        <b title={d.name}>{d.name}</b>
        <button type="button" className="btn sm" onClick={() => setReplacing(true)}>更换</button>
        <button type="button" className="btn sm" onClick={remove}>移除</button>
      </div>
      <div className="help num">{n} 行 · {d.columns.length} 列 · 已选 {on} / {n} 行</div>
      <label className="check dsheader">
        <input type="checkbox" checked={d.header !== false} onChange={(e) => setHeader(d, e.target.checked)} />第一行是表头
      </label>
      <div className="divider" />
      <div className="fl">字段（拖到画布，或点击插入到所选元素）</div>
      <div className="chips">{d.columns.map((c) => <FieldChip key={c} name={c} />)}</div>
      <div className="divider" />
      <div className="dsprev">
        <span className="fl">预览数据</span>
        {n > 0 && <RowNav d={d} />}
      </div>
      {n ? (
        <dl className="kv dskv">
          {d.columns.map((c, k) => <div key={c}><dt title={c}>{c}</dt><dd>{row?.[k] || <span className="muted">（空）</span>}</dd></div>)}
        </dl>
      ) : <div className="help">表格只有表头，还没有数据行。</div>}
      <div className="divider" />
      <button type="button" className="btn block" aria-expanded={drawer} onClick={() => useDrawer.setState({ open: !drawer })}>
        <Icon name="table" size="sm" />{drawer ? '收起表格' : '查看表格'}
      </button>
    </div>
  )
}

/** "预览 第 3 行 ◀ ▶" at the canvas top-left whenever there are data rows (UI spec 5.3). */
export function RowPill() {
  const d = useStore((s) => s.doc.data)
  if (!d?.rows.length) return null
  return (
    <div className="rowpill" role="group" aria-label="预览数据行">
      <span>预览</span><RowNav d={d} compact />
      {!ticked(d, d.previewRow) && <span className="muted">不打印</span>}
    </div>
  )
}

const ROW_H = 32 // data grid rows (UI spec 13.4)

/** 数据表 drawer (UI spec 5.3): slides up over the canvas; shown while 查看表格 is open and data exists. */
export function DataDrawer() {
  const open = useDrawer((s) => s.open)
  const has = useStore((s) => !!s.doc.data)
  return open && has ? <Drawer /> : null
}

function Drawer() {
  // Re-checked when the drawer opens, the data changes, or an element bound to a column does (not when one only
  // moves, so other edits don't re-lint the table).
  const d = useStore((s) => s.doc.data)!
  useStore((s) => JSON.stringify(s.doc.elements.filter(isBound).map(({ x: _x, y: _y, ...e }) => e)))
  const [h, setH] = useState(240)
  const [top, setTop] = useState(0)
  const ref = useRef<HTMLElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  // Focus moves in so Esc works, and back to the opener (查看表格) on close.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    ref.current?.focus()
    return () => back?.focus?.()
  }, [])
  const close = () => useDrawer.setState({ open: false })
  const n = d.rows.length
  const on = d.rows.filter((_, i) => ticked(d, i)).length
  // Only the rows in view are rendered and linted (fixed 32 px rows), so thousands of rows stay quick.
  const first = Math.max(0, Math.floor(top / ROW_H) - 4)
  const last = Math.min(n, first + Math.ceil(h / ROW_H) + 8)
  const shown = Array.from({ length: last - first }, (_, k) => first + k)
  const doc = st().doc
  const ws = rowWarningsOf(doc, shown)
  // A {列名} that isn't a column breaks every row the same way (UI spec 5.3 "missing field").
  const missing = warningsOf(doc).filter((w) => w.code === 'FIELD_MISSING')

  const check = (i: number, v: boolean) => change((d) => ({ checked: d.rows.map((_, j) => (j === i ? v : ticked(d, j))) }))
  const all = (v: boolean) => change((d) => ({ checked: d.rows.map(() => v) }))
  const setCell = (i: number, k: number, v: string) =>
    change((d) => ({ rows: d.rows.map((r, j) => (j === i ? r.map((x, c) => (c === k ? v : x)) : r)) }), `cell:${i}:${k}`)
  const addRow = () => {
    change((d) => ({ rows: [...d.rows, d.columns.map(() => '')], checked: [...d.rows.map((_, i) => ticked(d, i)), true] }))
    st().setPreviewRow(n)
    requestAnimationFrame(() => grid.current?.scrollTo({ top: grid.current.scrollHeight }))
  }
  const resize = (e: ReactPointerEvent) => {
    const y0 = e.clientY
    const h0 = h
    const move = (m: PointerEvent) => setH(Math.round(Math.max(120, Math.min(innerHeight * 0.7, h0 + y0 - m.clientY))))
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up) }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
  }
  return (
    <section ref={ref} className="drawer" style={{ height: h }} tabIndex={-1} aria-label="数据表"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.keyCode === 229) return // Esc also cancels an IME
        e.preventDefault()
        e.stopPropagation()
        close()
      }}>
      <div className="grip" onPointerDown={resize} title="拖动调整高度" />
      <header>
        <b>数据表</b><span className="num">· {n} 行 · 已勾选 {on}</span>
        <span className="spacer" />
        <button type="button" className="btn sm" onClick={addRow}><Icon name="plus" size="sm" />添加行</button>
        <button type="button" className="btn sm" onClick={() => all(on < n)}>{on < n ? '全选' : '全不选'}</button>
        <button type="button" className="btn sm" onClick={() => change((d) => ({ checked: d.rows.map((_, i) => !ticked(d, i)) }))}>反选</button>
        <button type="button" className="ibtn sm" aria-label="关闭" data-tip="关闭  Esc" onClick={close}><Icon name="x" size="sm" /></button>
      </header>
      <div className="dgrid" ref={grid} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        <table>
          <thead>
            <tr>
              <th className="ck">
                <input type="checkbox" aria-label="全选" checked={n > 0 && on === n} ref={(el) => { if (el) el.indeterminate = on > 0 && on < n }}
                  onChange={() => all(on < n)} />
              </th>
              <th className="ix">#</th>
              {d.columns.map((c) => <th key={c}>{c}</th>)}
              <th className="wcol"><span className="sr-only">提示</span></th>
            </tr>
          </thead>
          <tbody>
            {first > 0 && <tr aria-hidden style={{ height: first * ROW_H }} />}
            {shown.map((i) => {
              const mine = [...ws.filter((w) => w.row === i), ...missing]
              const msg = [...new Set(mine.map((w) => w.message))].join('；')
              return (
                <tr key={i} className={i === d.previewRow ? 'on' : undefined} onClick={() => st().setPreviewRow(i)} onFocus={() => st().setPreviewRow(i)}>
                  <td className="ck"><input type="checkbox" aria-label={`打印第 ${i + 1} 行`} checked={ticked(d, i)} onChange={(e) => check(i, e.target.checked)} /></td>
                  <td className="ix num">{i + 1}</td>
                  {d.columns.map((c, k) => (
                    <td key={c}><LiveText multiline label={`第 ${i + 1} 行 ${c}`} value={d.rows[i][k] ?? ''} onChange={(v) => setCell(i, k, v)} /></td>
                  ))}
                  <td className="wcol">{mine.length > 0 && <span className={`rw ${worst(mine)}`} title={msg}><Icon name={worst(mine) === 'error' ? 'x' : 'warn'} size="sm" />{msg}</span>}</td>
                </tr>
              )
            })}
            {last < n && <tr aria-hidden style={{ height: (n - last) * ROW_H }} />}
          </tbody>
        </table>
      </div>
    </section>
  )
}
