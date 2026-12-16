import { barsOf, fitCode } from '../../core/arrange'
import { NAMES, rawBarcode, type Symbology } from '../../core/codes'
import { resolveContent } from '../../core/resolve'
import { dotsToMm, fmtMm, mmToDots } from '../../core/units'
import type { El } from '../../model/types'
import { SegButtons } from '../controls/SegButtons'
import { Stepper } from '../controls/Stepper'
import { Switch } from '../controls/Toggle'
import { edit, Fields, LiveText, previewRecord, Row, Status } from './parts'

type BcEl = Extract<El, { type: 'barcode' }>
const MODULES = ([1, 2, 3, 4] as const).map((m) => [m, `${m} 点`] as const)
const QUIET = 10 // modules each side (UI spec 7.6, 8 BC_QUIET)

// Every change goes through fitCode: w = the barcode's natural width, h = bars + text row (D10, ruling R7). `{列名}`
// takes the preview row's value (other rows may be wider: warnings CODE_WIDER).
const set = (el: BcEl, p: Partial<BcEl>, key?: string) => edit([el.id], (e) => fitCode(e, p, previewRecord()), key)
const encode = (el: BcEl) => rawBarcode(el.symbology, resolveContent(el, { row: previewRecord(), now: new Date(), serialIndex: 0 }).text)

/** 条形码 · 内容 (UI spec 7.6). */
export function BarcodeContent({ el }: { el: BcEl }) {
  const r = encode(el)
  return (
    <>
      <Row label="类型">
        <select className="sel" aria-label="条码类型" value={el.symbology} onChange={(e) => set(el, { symbology: e.target.value as Symbology })}>
          {Object.entries(NAMES).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
        </select>
      </Row>
      <Row label="内容" top>
        <div className="col">
          <LiveText tokens label="条码内容" value={el.text} onChange={(text) => set(el, { text }, `type:${el.id}`)} />
          {r.ok ? <Status level="ok">有效</Status> : <Status level="err">{r.message.replace(/^条码内容无效：/, '')}</Status>}
        </div>
      </Row>
      <Fields el={el} what="条码" />
    </>
  )
}

/** 条形码 · 样式 (UI spec 7.6): module width, bar height, human-readable text, width and quiet-zone stats. */
export function BarcodeStyle({ el }: { el: BcEl }) {
  const r = encode(el)
  const bars = barsOf(el)
  return (
    <>
      <Row label="线宽" top>
        <div className="col">
          <SegButtons className="seg wide" label="线宽" value={el.module} options={MODULES} onChange={(module) => set(el, { module })} />
          {el.module < 2 && <Status level="warn">条码线条过细（0.125 mm），多数扫码器无法识别</Status>}
        </div>
      </Row>
      <Row label="条高">
        <Stepper label="条高（毫米）" unit="mm" digits={1} min={0.5} max={50} step={0.5} value={dotsToMm(bars)}
          onChange={(v) => set(el, { h: el.h - bars + mmToDots(v) }, `step:${el.id}:h`)} />
      </Row>
      <Row label="显示文字">
        <div className="dline">
          <Switch label="显示文字" checked={el.showText} onChange={(showText) => set(el, { showText })} />
          <span className="spacer" />
          <span className="rl">字号</span>
          <Stepper label="文字字号（磅）" min={4} max={20} step={0.5} value={el.textSizePt} disabled={!el.showText}
            onChange={(textSizePt) => set(el, { textSizePt }, `step:${el.id}:textSizePt`)} />
        </div>
      </Row>
      <div className="divider" />
      {r.ok ? (
        <>
          <Row label="宽度"><span className="stat num">{r.modules} 模块 × {el.module} 点 = {r.modules * el.module} 点 ≈ {fmtMm(r.modules * el.module)} mm</span></Row>
          <Row label="留白"><span className="stat num">左右各 {QUIET} 模块（{fmtMm(QUIET * el.module)} mm）</span></Row>
        </>
      ) : <Row label="状态"><Status level="err">{r.message}</Status></Row>}
    </>
  )
}
