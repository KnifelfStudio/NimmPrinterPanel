import { resolveContent } from '../../core/resolve'
import type { El } from '../../model/types'
import { Stepper } from '../controls/Stepper'
import { edit, LiveText, Row } from './parts'

type SerialEl = Extract<El, { type: 'serial' }>

/** 序列号 · 内容 (UI spec 7.4). The label count is the print dialog's 数量, not set here. */
export function SerialContent({ el }: { el: SerialEl }) {
  const set = (p: Partial<SerialEl>, key?: string) => edit([el.id], () => p, key)
  const at = (i: number) => resolveContent(el, { now: new Date(), serialIndex: i }).text
  return (
    <>
      <div className="pair">
        <div><span className="rl">起始值</span>
          <Stepper label="起始值" min={0} max={99999999} step={1} value={el.start} onChange={(start) => set({ start }, `step:${el.id}:start`)} /></div>
        <div><span className="rl">递增</span>
          <Stepper label="递增" min={-999} max={999} step={1} value={el.step} onChange={(step) => set({ step }, `step:${el.id}:step`)} /></div>
      </div>
      <Row label="位数">
        <div className="dline">
          <Stepper label="位数" min={1} max={10} step={1} value={el.digits} onChange={(digits) => set({ digits }, `step:${el.id}:digits`)} />
          <span className="help">不足补零</span>
        </div>
      </Row>
      <div className="pair">
        <div><span className="rl">前缀</span><LiveText label="前缀" value={el.prefix} placeholder="例如 A-" onChange={(prefix) => set({ prefix }, `type:${el.id}:prefix`)} /></div>
        <div><span className="rl">后缀</span><LiveText label="后缀" value={el.suffix} onChange={(suffix) => set({ suffix }, `type:${el.id}:suffix`)} /></div>
      </div>
      <Row label="预览"><span className="preview-text num">{at(0)}, {at(1)}, {at(2)} …</span></Row>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={el.continueAfterPrint ?? true} onChange={(e) => set({ continueAfterPrint: e.target.checked })} />
          打印后接着编号
        </label>
        <div className="help indent">打印成功后，起始值更新为下一个编号</div>
      </div>
    </>
  )
}
