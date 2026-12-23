import { useEffect, useMemo, useRef, useState } from 'react'
import { renderBitmap } from '../canvas/render'
import type { Bitmap1 } from '../core/bitmap'
import { resolveContent, rowRecord } from '../core/resolve'
import { DENSITY, HEAD_DOTS, labelSizeDots } from '../core/units'
import { useStore } from '../model/store'
import type { Doc, El } from '../model/types'
import type { PrintError } from '../printer/client'
import { expandJobs, resumeOptions, serialWriteBack, type Job, type ResumeOption } from '../printer/job'
import { loadSettings } from '../storage/settings'
import { client, env, INSECURE, labelTypeFor, NO_BROWSER, openConnect, reconnect, useConn } from './connection'
import { PrinterSummary } from './ConnectionChip'
import { Slider } from './controls/Slider'
import { Stepper } from './controls/Stepper'
import { Switch } from './controls/Toggle'
import { Dialog } from './Dialog'
import { keepInTemplate } from './docs'
import { Icon } from './icons'
import { kindOf, Row } from './RightPanel/parts'
import { applyLabel, MATERIALS } from './stock'
import { perRow, type Warning } from '../core/warnings'
import { rowWarningsWithin, useWarnings } from './useWarnings'

type Phase =
  | { at: 'ready' }
  | { at: 'printing'; done: number }
  | { at: 'done'; count: number; next?: string }
  /** `printed`: job index reached (skipped labels included); `count`: labels actually printed. */
  | { at: 'failed'; printed: number; count: number; error: PrintError; reconnecting?: boolean }
/**
 * One print session: the document snapshot and job list taken at the first start, reused by resumes. `running`
 * while the client prints; `closed` if the dialog went away meanwhile (the job then writes back itself).
 */
type Run = {
  snap: Doc; jobs: Job[]; reached: number; count: number; written?: boolean; ac?: AbortController; running?: boolean
  closed?: boolean
}

const BOX = { w: 372, h: 200 } // preview well, CSS px
const MAX_LISTED = 100 // warnings checklist rows (a big batch can flag thousands)
const LINT_MS = 150 // per-row checks on opening: ≈1 000 text/EAN rows, ≈150 QR rows

/** 1-bit bitmap → canvas, 1 dot per pixel (CSS scales it nearest-neighbour). Clear stock: white dots transparent. */
function draw(c: HTMLCanvasElement, b: Bitmap1, clear: boolean) {
  if (!b.w || !b.h) return
  c.width = b.w
  c.height = b.h
  const ctx = c.getContext('2d')!
  const img = ctx.createImageData(b.w, b.h)
  for (let i = 0; i < b.data.length; i++) {
    if (b.data[i]) img.data.set([0x11, 0x11, 0x11, 255], i * 4)
    else if (!clear) img.data.set([255, 255, 255, 255], i * 4)
  }
  ctx.putImageData(img, 0, 0)
}

// 浓度和镜像将保存到模板 (UI spec 9.7).
function saveLabel(patch: Partial<Doc['label']>, key?: string) {
  applyLabel(patch, key)
  void keepInTemplate((d) => ({ ...d, label: { ...d.label, ...patch } }))
}

const serialText = (el: El, serialIndex: number) => resolveContent(el, { now: new Date(), serialIndex }).text

/**
 * 打印 dialog (UI spec 9.7, w 760): exact 1-bit preview with a page stepper, 份数 / 数量 / 范围, 浓度 and 镜像
 * (saved to the template), the warnings checklist (never blocking), then printing → done / failed with resume.
 * Pages render just in time from a snapshot taken at start (9.8); 打印后接着编号 writes back when the session ends.
 */
export function PrintDialog() {
  const live = useStore((s) => s.doc)
  const status = useConn((s) => s.status)
  const info = useConn((s) => s.info)
  const warnings = useWarnings()
  const [copies, setCopies] = useState(1)
  const [quantity, setQuantity] = useState(1)
  const data = live.data?.rows.length ? live.data : undefined
  const [range, setRange] = useState<'all' | 'checked' | 'span'>(() => (data?.checked.some((c) => c === false) ? 'checked' : 'all'))
  const [span, setSpan] = useState<[number, number]>([1, data?.rows.length ?? 1])
  // Opens on the canvas's preview row (UI spec 5.3) when it prints.
  const [page, setPage] = useState(() => Math.max(0, expandJobs(live, { copies: 1 }).findIndex((j) => j.rowIndex === live.data?.previewRow)))
  const [phase, setPhase] = useState<Phase>({ at: 'ready' })
  const [stopping, setStopping] = useState(false)
  const run = useRef<Run>(undefined)
  const canvas = useRef<HTMLCanvasElement>(null)
  const body = useRef<HTMLDivElement>(null)

  const doc = run.current?.snap ?? live
  const serial = doc.elements.find((e) => e.type === 'serial')
  const useQty = !!serial && !data
  const rows = data && range !== 'checked'
    ? data.rows.map((_, i) => range === 'all' || (i >= span[0] - 1 && i <= span[1] - 1))
    : undefined
  const jobs = run.current?.jobs ?? expandJobs(live, { copies, quantity: useQty ? quantity : 1, rows })
  const total = jobs.length
  const cur = Math.min(page, Math.max(0, total - 1))
  const job = jobs[cur] ?? { serialIndex: 0 }
  const printing = phase.at === 'printing'
  const reconnecting = phase.at === 'failed' && !!phase.reconnecting
  const resuming = useRef(false)
  const clear = doc.label.material === 'clear'
  const { w, h } = labelSizeDots(doc.label)
  const zoom = Math.max(1, Math.floor(Math.min(BOX.w / (w || 1), BOX.h / (h || 1))))
  const lt = labelTypeFor(doc.label, info)
  // With data rows, content checks run per printed row (第 3 行：…) instead of for the preview row only.
  // Time-boxed (LINT_MS), so a big QR batch can't stall the dialog; the rest of the rows go unchecked, never blocked.
  const printedRows = data ? [...new Set(jobs.map((j) => j.rowIndex!))] : []
  const rowKey = printedRows.join(',')
  const lint = useMemo(() => (printedRows.length ? rowWarningsWithin(doc, printedRows, LINT_MS) : { warnings: [], checked: 0 }),
    [doc.elements, doc.data, rowKey])
  const capped = lint.checked < printedRows.length
  const rowWs = lint.warnings
  const list: (Warning & { row?: number })[] = [...(data ? warnings.filter((x) => !perRow(doc, x)) : warnings), ...rowWs]
  const badRows = new Set(rowWs.map((x) => x.row)).size
  const errors = list.filter((x) => x.level === 'error').length
  const ok = env() === 'ok'
  const connected = status === 'ready' || status === 'printing'

  // Preview of the current page; while printing, the job itself draws each page as it renders it.
  useEffect(() => {
    if (printing) return
    let on = true
    void renderBitmap(doc, { row: rowRecord(doc, job.rowIndex), serialIndex: job.serialIndex, now: new Date() })
      .then((b) => { if (on && canvas.current) draw(canvas.current, b, clear) })
      .catch(() => {}) // a page that can't render shows nothing here; printing it reports the error
    return () => { on = false }
  }, [doc, job.rowIndex, job.serialIndex, clear, printing])

  // Each footer swap (printing → 停止, done → 完成, failed → its primary) would drop focus to <body>: keep it inside.
  useEffect(() => {
    if (phase.at === 'ready') return
    const f = body.current?.closest('dialog')?.querySelector('footer')
    const btn = f?.querySelector<HTMLElement>('.btn.primary:not(:disabled)') ?? f?.querySelector<HTMLElement>('.btn:not(:disabled)')
    btn?.focus()
  }, [phase.at, reconnecting])

  // Done: closes itself after 3 s unless the pointer is over it.
  useEffect(() => {
    if (phase.at !== 'done') return
    const t = setInterval(() => {
      const d = body.current?.closest('dialog')
      if (d && !d.matches(':hover')) d.close()
    }, 3000)
    return () => clearInterval(t)
  }, [phase.at])

  /** 打印后接着编号 (UI spec 7.4): one undoable step with what printed; the next value's text for the done message. */
  const writeBack = (): string | undefined => {
    const r = run.current
    if (!r || r.written) return
    r.written = true
    const next = serialWriteBack(r.snap, r.jobs, r.reached)
    const ids = Object.keys(next)
    if (!ids.length) return
    useStore.getState().updateMany(ids, (e) => ({ start: next[e.id] }))
    void keepInTemplate((d) => ({
      ...d, elements: d.elements.map((e) => (e.type === 'serial' && e.id in next ? { ...e, start: next[e.id] } : e)),
    }))
    const el = r.snap.elements.find((e) => e.id === ids[0])!
    return serialText({ ...el, start: next[el.id] } as El, 0)
  }

  const start = async (from: number) => {
    const r = (run.current ??= { snap: live, jobs, reached: 0, count: 0 })
    const ac = (r.ac = new AbortController())
    r.running = true
    const n = r.jobs.length
    const { snap } = r
    const { offsetXDots, offsetYDots } = loadSettings()
    setStopping(false)
    setPhase({ at: 'printing', done: from })
    useConn.setState({ progress: [from, n] })
    // Checks 停止 before rendering, so the preview never shows a label that won't print.
    async function* labels() {
      for (let i = from; i < n && !ac.signal.aborted; i++) {
        setPage(i)
        const j = r.jobs[i]
        const b = await renderBitmap(snap, { row: rowRecord(snap, j.rowIndex), serialIndex: j.serialIndex, now: new Date() })
        if (canvas.current) draw(canvas.current, b, snap.label.material === 'clear')
        yield b
      }
    }
    const res = await client.print(labels(), {
      density: snap.label.density, labelType: labelTypeFor(snap.label, client.info).type, orientation: snap.label.orientation,
      headDots: HEAD_DOTS, offsetXDots, offsetYDots, signal: ac.signal,
    }, (k) => {
      setPhase({ at: 'printing', done: from + k })
      useConn.setState({ progress: [from + k, n] })
    })
    r.running = false
    const printed = from + res.printed
    r.reached = Math.max(r.reached, printed)
    r.count += res.printed
    useConn.setState({ progress: undefined })
    // After 停止 the generator just ends, so a job that stopped short without an error was stopped.
    const error = res.error ?? (printed < n ? { code: 'aborted' as const, message: '已停止打印' } : undefined)
    if (r.closed) writeBack() // the dialog is gone: still write back what printed
    else if (!error || printed >= n) setPhase({ at: 'done', count: r.count, next: writeBack() })
    else setPhase({ at: 'failed', printed, count: r.count, error })
  }

  // One resume at a time: buttons are disabled and the dialog locked while reconnecting (silently or through the
  // stacked connect dialog). The job restarts only if this dialog is still open when the connection is back.
  const resume = async (o: ResumeOption) => {
    if (resuming.current || phase.at !== 'failed') return
    resuming.current = true
    try {
      if (o.reconnect || client.state !== 'ready') {
        setPhase({ ...phase, reconnecting: true })
        const ok = await reconnect()
        if (!useConn.getState().printOpen) return
        if (!ok) return setPhase({ ...phase, reconnecting: false })
      }
      void start(o.start)
    } finally {
      resuming.current = false
    }
  }

  // Enter starts printing. Deferred a tick so a value just committed by Enter in a field (份数) is in the job.
  const go = useRef(() => {})
  go.current = () => {
    if (phase.at !== 'ready' || !ok) return
    if (!connected) void openConnect()
    else if (total) void start(0)
  }

  const close = () => body.current?.closest('dialog')?.close()
  const footer = (() => {
    if (phase.at === 'printing') {
      return <button type="button" className="btn" disabled={stopping} onClick={() => { setStopping(true); run.current?.ac?.abort() }}>{stopping ? '正在停止…' : '停止'}</button>
    }
    if (phase.at === 'done') return <button type="button" className="btn primary" onClick={close}>完成</button>
    if (phase.at === 'failed') {
      return (
        <>
          <button type="button" className="btn" disabled={reconnecting} onClick={close}>取消</button>
          {resumeOptions(run.current!.jobs.length, phase.printed, phase.error.code).map((o) => (
            <button key={o.label} type="button" className={o.primary ? 'btn primary' : 'btn'} disabled={reconnecting}
              onClick={() => void resume(o)}>
              {o.primary && <Icon name="printer" />}{o.label}
            </button>
          ))}
        </>
      )
    }
    if (!ok) return <button type="button" className="btn" onClick={close}>关闭</button>
    return (
      <>
        <button type="button" className="btn" onClick={close}>取消</button>
        <button className="btn primary" data-autofocus disabled={connected && !total}>
          <Icon name="printer" />{!connected ? '连接打印机' : `${errors ? '仍然打印' : '开始打印'} ${total} 张`}
        </button>
      </>
    )
  })()

  const totals = data ? `（${new Set(jobs.map((j) => j.rowIndex)).size} 行 × ${copies} 份）` : useQty ? `（${quantity} 个 × ${copies} 份）` : ''
  const failedText = phase.at === 'failed' && (phase.reconnecting ? '正在重新连接…' : phase.error.code === 'aborted'
    ? `已打印 ${phase.count} 张。`
    : `已打印 ${phase.count} 张，第 ${phase.printed + 1} 张可能不完整。${phase.error.code === 'disconnected' ? '重新连接后继续。' : '处理好后继续。'}`)

  return (
    <Dialog title="打印" width={760} className="dlg pdlg" locked={printing || reconnecting} footer={footer}
      onOk={() => { setTimeout(() => go.current()); return false }}
      onClose={() => {
        // Locked while printing, so this is a safety net: a running job writes back itself when it ends.
        if (run.current?.running) run.current.closed = true
        else writeBack()
        useConn.setState({ printOpen: false })
      }}>
      <div className="pd" ref={body}>
        <div className="pleft">
          <div className="pwell">
            <canvas ref={canvas} className={`pcanvas paper ${doc.label.material}`} style={{ width: w * zoom, height: h * zoom }}
              role="img" aria-label={`第 ${cur + 1} 张的打印预览`} />
          </div>
          <div className="pager">
            <button type="button" className="ibtn sm" aria-label="上一张" disabled={printing || cur <= 0} onClick={() => setPage(cur - 1)}><Icon name="arL" size="sm" /></button>
            <span className="num">第 {total ? cur + 1 : 0} / {total} 张</span>
            <button type="button" className="ibtn sm" aria-label="下一张" disabled={printing || cur >= total - 1} onClick={() => setPage(cur + 1)}><Icon name="arR" size="sm" /></button>
          </div>
          {(list.length > 0 || capped) && (
            <details className={errors ? 'pwarns bad' : 'pwarns'} open={errors > 0}>
              <summary>
                <Icon name={errors ? 'x' : 'warn'} size="sm" />
                {[errors && `${errors} 个错误`, errors < list.length && `${list.length - errors} 个提示`, badRows && `${badRows} 行有问题`].filter(Boolean).join(' · ') || '未发现问题'}
                {capped && <span className="muted">· 仅检查前 {lint.checked} 行</span>}
                <span className="muted">· 不影响打印</span>
                <Icon name="chev" size="sm" />
              </summary>
              <ul>
                {list.slice(0, MAX_LISTED).map((x) => {
                  const e = doc.elements.find((el) => el.id === x.elementId)
                  const [, name, snippet] = e ? kindOf(e) : ['', '标签纸', '']
                  return (
                    <li key={`${x.row}:${x.elementId}:${x.code}`} className={x.level}>
                      <Icon name={x.level === 'error' ? 'x' : 'warn'} size="sm" />
                      <span>{x.row !== undefined ? `第 ${x.row + 1} 行` : e && 'style' in e ? snippet || name : name}：{x.message}</span>
                    </li>
                  )
                })}
                {list.length > MAX_LISTED && <li className="muted">还有 {list.length - MAX_LISTED} 条…</li>}
              </ul>
            </details>
          )}
        </div>

        <div className="pright">
          {!ok ? (
            <div className="alert warn" role="status"><Icon name="warn" size="sm" />{env() === 'insecure' ? INSECURE : NO_BROWSER}</div>
          ) : (
            <Row label="打印机">
              {connected ? <span className="pprinter"><span className="dot ok" /><PrinterSummary /></span>
                : <span className={`pprinter ${status}`}><span className="dot" />{status === 'lost' ? '已断开' : status === 'connecting' ? '正在连接…' : '未连接'}</span>}
            </Row>
          )}
          <fieldset disabled={phase.at !== 'ready'}>
            <Row label="份数"><Stepper label="份数" value={copies} min={1} max={999} step={1} onChange={setCopies} /></Row>
            {useQty && (
              <Row label="数量">
                <div className="dline">
                  <Stepper label="数量" value={quantity} min={1} max={999} step={1} onChange={setQuantity} />
                  <span className="help num">→ {serialText(serial!, 0)} … {serialText(serial!, quantity - 1)}</span>
                </div>
              </Row>
            )}
            {data && (
              <Row label="范围" top>
                <div className="radios">
                  <label><input type="radio" name="range" checked={range === 'all'} onChange={() => setRange('all')} />全部 {data.rows.length} 行</label>
                  <label><input type="radio" name="range" checked={range === 'checked'} onChange={() => setRange('checked')} />
                    已勾选 {data.rows.filter((_, i) => data.checked[i] !== false).length} 行</label>
                  <label><input type="radio" name="range" checked={range === 'span'} onChange={() => setRange('span')} />第
                    <input type="number" className="tinput num" aria-label="起始行" min={1} max={data.rows.length} value={span[0]}
                      onChange={(e) => { setRange('span'); setSpan([+e.target.value, span[1]]) }} />–
                    <input type="number" className="tinput num" aria-label="结束行" min={1} max={data.rows.length} value={span[1]}
                      onChange={(e) => { setRange('span'); setSpan([span[0], +e.target.value]) }} />行</label>
                </div>
              </Row>
            )}
            <div className="divider" />
            <Row label="浓度">
              <div className="sizeline">
                <span className="help num">{DENSITY.min}</span>
                <Slider label="浓度" output min={DENSITY.min} max={DENSITY.max} step={1} value={live.label.density}
                  onChange={(density, done) => done && saveLabel({ density }, 'slider:label:density')} />
              </div>
            </Row>
            <Row label="标签类型"><span className="stat">{MATERIALS[lt.type === 'transparent' ? 'clear' : 'white']}（{lt.fromRoll ? '识别到标签卷' : '随标签纸'}）</span></Row>
            {lt.unsupported && <div className="help warn-text">识别到{lt.unsupported}卷，暂不支持：会按间隙标签走纸，位置可能不准</div>}
            <Row label="整体镜像"><Switch label="整体镜像" checked={live.label.mirror} onChange={(mirror) => saveLabel({ mirror })} /></Row>
            <div className="help">浓度和镜像将保存到模板</div>
          </fieldset>
          <div className="divider" />
          {phase.at === 'ready' && <div className="ptotal num">共 {total} 张{totals}</div>}
          {phase.at === 'printing' && (
            <div className="pprog" role="status">
              <div className="num">正在打印 {phase.done} / {run.current!.jobs.length}<span className="muted">{Math.round((phase.done / run.current!.jobs.length) * 100)}%</span></div>
              <div className="bar" role="progressbar" aria-label="打印进度" aria-valuemin={0} aria-valuemax={run.current!.jobs.length} aria-valuenow={phase.done}>
                <span style={{ width: `${(phase.done / run.current!.jobs.length) * 100}%` }} />
              </div>
            </div>
          )}
          {phase.at === 'done' && (
            <div className="presult ok" role="status">
              <b><Icon name="check" />打印完成 · {phase.count} 张</b>
              {phase.next && <span>序列号下次从 {phase.next} 开始</span>}
            </div>
          )}
          {phase.at === 'failed' && (
            <div className="presult bad" role="alert">
              <b><Icon name="x" />{phase.error.code === 'aborted' ? '已停止' : `打印中断：${phase.error.message}`}</b>
              <span>{failedText}</span>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  )
}
