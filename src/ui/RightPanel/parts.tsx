import { useEffect, useRef, useState, type ChangeEvent, type CompositionEvent, type ReactNode } from 'react'
import { fitCode } from '../../core/arrange'
import { borderName, bordered } from '../../core/borders'
import { NAMES } from '../../core/codes'
import { resolveContent, rowRecord } from '../../core/resolve'
import { useStore } from '../../model/store'
import type { Doc, El } from '../../model/types'
import { addTile, FIELD_MIME } from '../actions'
import { Icon, type IconName } from '../icons'

const ICONS: Record<El['type'], IconName> = {
  text: 'text', time: 'clock', serial: 'serial', qr: 'qr', barcode: 'barcode', image: 'image', shape: 'rect',
}
const NAMES_ZH: Record<El['type'], string> = {
  text: '文本', time: '时间', serial: '序列号', qr: '二维码', barcode: '条形码', image: '图片', shape: '形状',
}
const SHAPES = { rect: ['rect', '矩形'], round: ['round', '圆角矩形'], ellipse: ['ellipse', '椭圆'], line: ['line', '直线'] } as const

/** Icon, type name and content snippet of an element (UI spec 7.0 header, 7.1 元素 list). */
export function kindOf(e: El): [IconName, string, string] {
  if (e.type === 'shape') return [...SHAPES[e.shape], bordered(e) ? borderName(e.border) : '']
  const snippet = e.type === 'barcode' ? NAMES[e.symbology] : e.type === 'image' ? (e.blobId ? '图片' : '未选择图片')
    : resolveContent(e, { now: new Date(), serialIndex: 0 }).text.split('\n')[0]
  return [ICONS[e.type], NAMES_ZH[e.type], snippet]
}

/** One row of the panel grid (UI spec 7.0): a 48 px label column, controls fill the rest. */
export function Row({ label, top, children }: { label: string; top?: boolean; children: ReactNode }) {
  return <div className={top ? 'row top' : 'row'}><span className="rl">{label}</span>{children}</div>
}

/**
 * The panel's write path: patches every element in `ids` as one undo step (store.updateMany). Keys coalesce
 * (UI spec 7.0, 16.4): `type:${id}` typing, `step:${ids}:${field}` stepper clicks, `slider:${ids}:${field}` slider
 * releases; `live` shows a slider mid-drag without a step.
 */
export const edit = (ids: string[], f: (e: El) => Partial<El>, key?: string, live?: boolean) =>
  useStore.getState().updateMany(ids, f, key, live)

/** The data source's preview row as `{column: value}` (UI spec 5.3); undefined without data rows. */
export const previewRecord = (doc: Doc = useStore.getState().doc) => rowRecord(doc, doc.data?.previewRow)

// The open 内容 field that takes `{列名}` tokens (LiveText with `tokens`): inserts at its caret.
let target: ((token: string) => void) | undefined

/**
 * A field chip click (UI spec 5.3, 7.2): `{列名}` at the caret of the open 内容 field (text, QR, barcode). Without
 * one it goes at the end of the selected element's content, or into a new text element when nothing that takes
 * tokens is selected. Codes refit to the preview row (D10).
 */
export function insertToken(name: string) {
  const t = `{${name}}`
  if (target) return target(t)
  const { doc, selectedIds } = useStore.getState()
  const e = selectedIds.length === 1 ? doc.elements.find((x) => x.id === selectedIds[0]) : undefined
  if (e && 'text' in e) edit([e.id], (x) => fitCode(x, { text: (x as typeof e).text + t }, previewRecord()))
  else addTile('text', undefined, t)
}

/** `{列名}` field chip (UI spec 13.4): click inserts it (focus stays in the field), drag drops a text element on the canvas. */
export function FieldChip({ name }: { name: string }) {
  return (
    <button type="button" className="chip token" draggable data-tip="点击插入，或拖到画布" onMouseDown={(e) => e.preventDefault()}
      onClick={() => insertToken(name)} onDragStart={(e) => { e.dataTransfer.setData(FIELD_MIME, name); e.dataTransfer.effectAllowed = 'copy' }}>
      {`{${name}}`}
    </button>
  )
}

/**
 * A text field that edits the model as you type (the canvas follows; history coalesces the burst), but keeps an
 * IME composition local until it ends, so pinyin never reaches the label. Undo / another element replace the text.
 */
export function LiveText({ label, value, onChange, multiline, placeholder, tokens }: {
  label: string; value: string; onChange: (v: string) => void; multiline?: boolean; placeholder?: string
  /** Takes `{列名}` from the field chips (insertToken) while mounted. */
  tokens?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const [seen, setSeen] = useState(value)
  const composing = useRef(false)
  const queued = useRef<string>(undefined) // a chip clicked mid-IME, inserted when the composition ends
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  const change = useRef(onChange)
  change.current = onChange
  if (value !== seen) {
    setSeen(value)
    setDraft(value)
  }
  useEffect(() => {
    if (!tokens) return
    const put = (t: string) => {
      // mid-IME the field holds unfinished pinyin, which must not reach the model: wait for the composition to end
      if (composing.current) return void (queued.current = t)
      const f = ref.current!
      const at = f.selectionStart ?? f.value.length
      const v = f.value.slice(0, at) + t + f.value.slice(f.selectionEnd ?? at)
      setDraft(v)
      change.current(v)
      f.focus()
      requestAnimationFrame(() => f.setSelectionRange(at + t.length, at + t.length))
    }
    target = put
    return () => { if (target === put) target = undefined }
  }, [tokens])
  const props = {
    ref, 'aria-label': label, placeholder, value: draft,
    onChange: (e: ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      setDraft(e.target.value)
      if (!composing.current) onChange(e.target.value)
    },
    onCompositionStart: () => { composing.current = true },
    onCompositionEnd: (e: CompositionEvent<HTMLInputElement & HTMLTextAreaElement>) => {
      composing.current = false
      onChange(e.currentTarget.value)
      const t = queued.current
      queued.current = undefined
      if (t) target?.(t)
    },
  }
  return multiline ? <textarea {...props} /> : <input className="tinput" {...props} />
}

/**
 * 插入字段 (UI spec 7.2): without a data source, a pointer to the 数据源 tab. With one, its field chips, and a red
 * helper line for `{列名}` tokens that are not columns.
 */
export function Fields({ el, what }: { el: El; what: string }) {
  const columns = useStore((s) => s.doc.data?.columns)
  if (!columns?.length) {
    return (
      <div className="field">
        <div className="fl">插入字段</div>
        <div className="hintbox">
          导入数据源后，可以把表格的列插入到{what}里，批量打印时每行一张。<br />
          <button type="button" className="link" onClick={() => document.getElementById('lt-data')?.click()}>去导入数据源 ›</button>
        </div>
      </div>
    )
  }
  const row = Object.fromEntries(columns.map((c) => [c, '']))
  return (
    <div className="field">
      <div className="fl">插入字段</div>
      <div className="chips">{columns.map((c) => <FieldChip key={c} name={c} />)}</div>
      {resolveContent(el, { row, now: new Date(), serialIndex: 0 }).unknownTokens.map((t) => (
        <div key={t} className="err"><Icon name="warn" size="sm" />字段 {`{${t}}`} 不在数据源中</div>
      ))}
    </div>
  )
}

/** "✓ 有效" / "⚠ …" / "✗ …" status line (UI spec 7.5, 7.6): colour always paired with an icon and words. */
export function Status({ level, children }: { level: 'ok' | 'warn' | 'err'; children: ReactNode }) {
  return (
    <div className={level}>
      <Icon name={level === 'ok' ? 'check' : level === 'warn' ? 'warn' : 'x'} size="sm" />
      <span>{children}</span>
    </div>
  )
}
