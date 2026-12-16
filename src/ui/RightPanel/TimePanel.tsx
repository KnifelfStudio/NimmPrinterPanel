import { resolveContent } from '../../core/resolve'
import type { El } from '../../model/types'
import { Stepper } from '../controls/Stepper'
import { edit, LiveText, Row } from './parts'

type TimeEl = Extract<El, { type: 'time' }>

/** UI spec 7.3 formats; no custom format strings in v1. */
const FORMATS = ['yyyy-MM-dd', 'yyyy/MM/dd', 'yyyy.MM.dd', 'yyyy年MM月dd日', 'MM月dd日', 'MM-dd', 'yyyy-MM-dd HH:mm', 'HH:mm', 'EEE']
const UNITS = [['d', '天'], ['m', '月'], ['y', '年']] as const

const p2 = (n: number) => String(n).padStart(2, '0')
const today = (time: boolean) => {
  const d = new Date()
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}${time ? `T${p2(d.getHours())}:${p2(d.getMinutes())}` : ''}`
}
const show = (el: TimeEl) => resolveContent(el, { now: new Date(), serialIndex: 0 }).text

/** 时间 · 内容 (UI spec 7.3): format, 打印时的日期 or a fixed date, offset, prefix / suffix, live preview. */
export function TimeContent({ el }: { el: TimeEl }) {
  const set = (p: Partial<TimeEl>, key?: string) => edit([el.id], () => p, key)
  const time = el.format.includes('HH')
  const { n, unit } = el.offset
  const signed = (neg: boolean, v: number) => (neg && v ? -v : v) // never -0
  // <input type=date> wants yyyy-MM-dd; datetime-local wants the time too (UI spec 7.3)
  const fixed = el.fixed ? (time ? (el.fixed.includes('T') ? el.fixed : `${el.fixed}T00:00`) : el.fixed.slice(0, 10)) : today(time)
  return (
    <>
      <Row label="格式">
        <select className="sel" aria-label="日期格式" value={el.format} onChange={(e) => set({ format: e.target.value })}>
          {/* each option reads as today's date in that format */}
          {FORMATS.map((f) => <option key={f} value={f}>{show({ ...el, format: f, prefix: '', suffix: '', source: 'print', offset: { n: 0, unit: 'd' } })}</option>)}
        </select>
      </Row>
      <Row label="日期" top>
        <div className="col" role="radiogroup" aria-label="日期">
          <label className="check">
            <input type="radio" name={`src-${el.id}`} checked={el.source === 'print'} onChange={() => set({ source: 'print' })} />打印时的日期
          </label>
          <div className="dline">
            <label className="check">
              <input type="radio" name={`src-${el.id}`} checked={el.source === 'fixed'} onChange={() => set({ source: 'fixed', fixed })} />指定日期
            </label>
            <input className="tinput" type={time ? 'datetime-local' : 'date'} aria-label="指定日期" value={fixed}
              disabled={el.source !== 'fixed'} onChange={(e) => e.target.value && set({ fixed: e.target.value })} />
          </div>
        </div>
      </Row>
      <Row label="偏移">
        <div className="dline">
          <select className="sel narrow" aria-label="偏移方向" value={n < 0 ? '-' : '+'}
            onChange={(e) => set({ offset: { n: signed(e.target.value === '-', Math.abs(n)), unit } })}>
            <option value="+">+</option><option value="-">−</option>
          </select>
          <Stepper label="偏移量" min={0} max={9999} step={1} value={Math.abs(n)}
            onChange={(v) => set({ offset: { n: signed(n < 0, v), unit } }, `step:${el.id}:offset`)} />
          <select className="sel narrow" aria-label="偏移单位" value={unit} onChange={(e) => set({ offset: { n, unit: e.target.value as TimeEl['offset']['unit'] } })}>
            {UNITS.map(([u, t]) => <option key={u} value={u}>{t}</option>)}
          </select>
        </div>
      </Row>
      <div className="pair">
        <div><span className="rl">前缀</span><LiveText label="前缀" value={el.prefix} placeholder="例如 开封" onChange={(prefix) => set({ prefix }, `type:${el.id}:prefix`)} /></div>
        <div><span className="rl">后缀</span><LiveText label="后缀" value={el.suffix} onChange={(suffix) => set({ suffix }, `type:${el.id}:suffix`)} /></div>
      </div>
      <Row label="预览"><span className="preview-text">{show(el) || '（空）'}</span></Row>
    </>
  )
}
