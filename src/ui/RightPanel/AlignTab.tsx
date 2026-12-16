import { useState } from 'react'
import { safeArea } from '../../canvas/snap'
import {
  alignElements, bounds, distribute, mirror, resize, space, typed, typedAngle, union, type Align, type Box,
} from '../../core/arrange'
import { dotsToMm, labelSizeDots, mmToDots } from '../../core/units'
import { useStore } from '../../model/store'
import type { El } from '../../model/types'
import { SegButtons } from '../controls/SegButtons'
import { Stepper } from '../controls/Stepper'
import { Toggle } from '../controls/Toggle'
import { Icon, type IconName } from '../icons'
import { edit, Row } from './parts'

type To = 'sel' | 'safe' | 'label'
const ALIGNS: [Align, IconName, string][] = [
  ['left', 'alL', '左对齐'], ['hcenter', 'alHc', '水平居中'], ['right', 'alR', '右对齐'],
  ['top', 'alT', '顶对齐'], ['vcenter', 'alVc', '垂直居中'], ['bottom', 'alB', '底对齐'],
]
const STEPS = [[1, '1 点'], [4, '0.5 mm'], [8, '1 mm']] as const
const ANGLES = [[0, '0°'], [90, '90°'], [180, '180°'], [270, '270°']] as const
const ARROWS: [IconName, string, number, number][] = [['arU', '上移', 0, -1], ['arL', '左移', -1, 0], ['arR', '右移', 1, 0], ['arD', '下移', 0, 1]]
const LAYERS = [['top', '置顶'], ['up', '上移'], ['down', '下移'], ['bottom', '置底']] as const

// Remembered for the session (view state, not history): 对齐到 and the 微调 step.
const last = { to: 'safe' as Exclude<To, 'sel'>, step: 1 }

/** true / false when every element agrees, undefined when mixed (multi-select). */
const every = (els: El[], f: (e: El) => boolean) => (els.every(f) ? true : els.some(f) ? undefined : false)

/** A number typed in display units, committed on Enter / blur (Esc reverts). */
function NumField({ prefix, label, value, digits, unit, tip, onCommit, disabled }: {
  prefix?: string; label: string; value: number; digits: number; unit: string; tip?: string; onCommit: (v: number) => void; disabled?: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const commit = () => {
    if (draft !== undefined && draft.trim() !== '' && Number.isFinite(+draft)) onCommit(+draft)
    setDraft(undefined)
  }
  return (
    <label className="inp" data-tip={tip}>
      {prefix && <i>{prefix}</i>}
      <input className="num" aria-label={label} disabled={disabled} value={draft ?? value.toFixed(digits)}
        onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => (e.key === 'Enter' ? commit() : e.key === 'Escape' && setDraft(undefined))} />
      <em>{unit}</em>
    </label>
  )
}

/** 对齐 (UI spec 7.2 for one element, 7.9 for several): align, distribute / gap, nudge, rotate, mirror, box, layer, lock. */
export function AlignTab({ els }: { els: El[] }) {
  const label = useStore((s) => s.doc.label)
  const multi = els.length > 1
  const [to, setTo] = useState<To>(multi ? 'sel' : last.to)
  const [step, setStep] = useState(last.step)
  const [gap, setGap] = useState(1)
  const ids = els.map((e) => e.id)
  const box: Box | undefined = to === 'label' ? { x: 0, y: 0, ...labelSizeDots(label) } : to === 'safe' ? safeArea(label) : undefined
  const put = (next: El[]) => {
    const byId = new Map(next.map((e) => [e.id, e]))
    edit(ids, (e) => byId.get(e.id) ?? {})
  }
  const st = useStore.getState()
  // "·": the selection's movable part, as one block, to the centre of the label (locked ones stay put).
  const centre = () => {
    const free = els.filter((e) => !e.locked)
    if (!free.length) return
    const u = union(free.map(bounds))
    const { w, h } = labelSizeDots(label)
    st.nudge(ids, Math.round((w - u.w) / 2 - u.x), Math.round((h - u.h) / 2 - u.y))
  }
  const flip = (axis: 'h' | 'v', on: boolean) => edit(ids, (e) => ((axis === 'h' ? e.flipX : e.flipY) === on ? {} : mirror(e, axis)))
  const flipX = every(els, (e) => e.flipX)
  const flipY = every(els, (e) => e.flipY)
  return (
    <>
      <Row label="对齐到">
        <SegButtons label="对齐参照" value={to} onChange={(v) => { setTo(v); if (v !== 'sel') last.to = v }}
          options={multi ? [['sel', '选区'], ['safe', '安全区'], ['label', '标签']] : [['safe', '安全区'], ['label', '标签']]} />
      </Row>
      <div className="a6">
        {ALIGNS.map(([how, icon, text]) => (
          <button key={how} type="button" className="abtn" aria-label={text} data-tip={text} onClick={() => put(alignElements(els, how, box))}>
            <Icon name={icon} />
          </button>
        ))}
      </div>
      {multi && (
        <>
          <Row label="分布">
            <div className="layers two">
              <button type="button" disabled={els.length < 3} onClick={() => put(distribute(els, 'h'))}>水平等距</button>
              <button type="button" disabled={els.length < 3} onClick={() => put(distribute(els, 'v'))}>垂直等距</button>
            </div>
          </Row>
          <Row label="间距">
            <div className="dline">
              <Stepper label="间距（毫米）" unit="mm" digits={1} min={0} max={20} step={0.1} value={gap} onChange={setGap} />
              <button type="button" className="ibtn sm" aria-label="水平间距" data-tip="按此间距水平排列" onClick={() => put(space(els, 'h', mmToDots(gap)))}><Icon name="gapH" size="sm" /></button>
              <button type="button" className="ibtn sm" aria-label="垂直间距" data-tip="按此间距垂直排列" onClick={() => put(space(els, 'v', mmToDots(gap)))}><Icon name="gapV" size="sm" /></button>
            </div>
          </Row>
        </>
      )}
      <Row label="微调" top>
        <div className="nudgewrap">
          <div className="nudge">
            {ARROWS.map(([icon, text, dx, dy]) => (
              <button key={icon} type="button" className={icon} aria-label={text} onClick={() => st.nudge(ids, dx * step, dy * step)}>
                <Icon name={icon} size="sm" />
              </button>
            ))}
            <button type="button" className="c" aria-label="在标签中居中" data-tip="在标签中居中" onClick={centre}>·</button>
          </div>
          <div className="col">
            <span className="help">步长</span>
            <SegButtons className="seg vert" label="微调步长" value={step} options={STEPS} onChange={(v) => { setStep(v); last.step = v }} />
          </div>
        </div>
      </Row>
      {!multi && <Rotate el={els[0]} />}
      <Row label="镜像">
        <div className="tgroup wide">
          <Toggle label="水平镜像" tip="" pressed={flipX} onChange={(on) => flip('h', on)}><Icon name="flH" size="sm" />水平镜像</Toggle>
          <Toggle label="垂直镜像" tip="" pressed={flipY} onChange={(on) => flip('v', on)}><Icon name="flV" size="sm" />垂直镜像</Toggle>
        </div>
      </Row>
      {!multi && <Geometry el={els[0]} />}
      <Row label="层级">
        <div className="layers">
          {LAYERS.map(([v, text]) => <button key={v} type="button" onClick={() => st.reorder(ids, v)}>{text}</button>)}
        </div>
      </Row>
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={every(els, (e) => e.locked) ?? false} ref={(i) => { if (i) i.indeterminate = every(els, (e) => e.locked) === undefined }}
            onChange={(e) => edit(ids, () => ({ locked: e.target.checked }))} />
          锁定位置（仍可选中，不能拖动）
        </label>
      </div>
    </>
  )
}

/** 旋转 for one element: codes turn in 90° steps only (D10), the rest also take a free angle. */
function Rotate({ el }: { el: El }) {
  const set = (p: Partial<El>) => edit([el.id], () => p)
  return (
    <Row label="旋转">
      <div className="dline">
        <SegButtons className="seg wide" label="旋转" value={ANGLES.some(([a]) => a === el.angle) ? el.angle : undefined} options={ANGLES}
          onChange={(angle) => set({ angle })} />
        {el.type !== 'qr' && el.type !== 'barcode' && (
          <NumField label="旋转角度" value={el.angle} digits={0} unit="°" onCommit={(v) => {
            const angle = typedAngle(v)
            if (angle !== undefined) set({ angle })
          }} />
        )}
      </div>
    </Row>
  )
}

/**
 * 位置 and 尺寸 for one element. Typed values are clamped around the label (X/Y within ±4 label extents, W/H 1 …
 * 4 extents); a code's size follows its modules (D10) and a line's height its stroke, so 🔗 is off for those.
 */
function Geometry({ el }: { el: El }) {
  const label = useStore((s) => s.doc.label)
  const [ratio, setRatio] = useState(el.type === 'image' || el.type === 'qr')
  const set = (p: Partial<El>) => edit([el.id], () => p)
  const mm = (d: number) => ({ value: dotsToMm(d), digits: 1, unit: 'mm', tip: `${d} 点` })
  const { w, h } = labelSizeDots(label)
  const far = 4 * Math.max(w, h)
  const fixedQr = el.type === 'qr' && el.module !== 'auto'
  const fixedW = el.type === 'barcode' || fixedQr
  const fixedH = fixedQr || (el.type === 'shape' && el.shape === 'line')
  const linked = el.type === 'qr' // always square
  const pos = (axis: 'x' | 'y', mmV: number) => {
    const v = typed(mmToDots(mmV), -far, far)
    if (v !== undefined) set({ [axis]: v })
  }
  const size = (axis: 'w' | 'h', mmV: number) => {
    const v = typed(mmToDots(mmV), 1, far)
    if (v !== undefined) set(resize(el, axis, v, ratio))
  }
  return (
    <>
      <Row label="位置">
        <div className="xy">
          <NumField prefix="X" label="X（毫米）" {...mm(el.x)} onCommit={(v) => pos('x', v)} />
          <NumField prefix="Y" label="Y（毫米）" {...mm(el.y)} onCommit={(v) => pos('y', v)} />
          <span />
        </div>
      </Row>
      <Row label="尺寸">
        <div className="xy">
          <NumField prefix="W" label="宽（毫米）" {...mm(el.w)} disabled={fixedW} onCommit={(v) => size('w', v)} />
          <NumField prefix="H" label="高（毫米）" {...mm(el.h)} disabled={fixedH} onCommit={(v) => size('h', v)} />
          <Toggle className="ibtn sm" label="锁定比例" pressed={linked || (ratio && !fixedW && !fixedH)}
            disabled={linked || fixedW || fixedH} onChange={setRatio}><Icon name="link" size="sm" /></Toggle>
        </div>
      </Row>
    </>
  )
}
