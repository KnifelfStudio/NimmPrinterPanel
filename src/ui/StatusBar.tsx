import { useRef, useState } from 'react'
import { useView } from '../canvas/CanvasView'
import { stepZoom, ZOOMS } from '../canvas/snap'
import { fmtMm as mm } from '../core/units'
import { useStore } from '../model/store'
import { MOD } from './actions'
import { useDismiss, usePopupFocus } from './Dialog'
import { Icon } from './icons'
import { kindOf } from './RightPanel/parts'
import { useWarnings } from './useWarnings'

/** Status bar (UI spec 6.10): zoom, 像素预览, 吸附, selection readout, warnings. */
export function StatusBar() {
  const { zoom, snap, preview } = useView()
  const elements = useStore((s) => s.doc.elements)
  const ids = useStore((s) => s.selectedIds)
  const sel = elements.filter((e) => ids.includes(e.id))
  const zoomTo = (z: number) => useView.setState({ zoom: z, fit: false })
  // Selection bounds from the model (unrotated boxes), in mm; the tooltip gives dots.
  const box = sel.length ? (() => {
    const x = Math.min(...sel.map((e) => e.x))
    const y = Math.min(...sel.map((e) => e.y))
    return { x, y, w: Math.max(...sel.map((e) => e.x + e.w)) - x, h: Math.max(...sel.map((e) => e.y + e.h)) - y }
  })() : undefined
  // Screen readers hear what got selected and where (UI spec 14).
  const [, kind, snippet] = sel.length === 1 ? kindOf(sel[0]) : []
  const said = box ? `已选中 ${kind ? kind + (snippet ? ` “${snippet}”` : '') : `${sel.length} 个元素`}，X ${mm(box.x)} Y ${mm(box.y)} 毫米` : ''
  return (
    <div className="statusbar">
      <button className="ibtn" aria-label="缩小" data-tip={`缩小  ${MOD}−`} disabled={zoom <= ZOOMS[0]} onClick={() => zoomTo(stepZoom(zoom, -1))}>
        <Icon name="minus" size="sm" />
      </button>
      <select className="zsel num" aria-label="缩放比例" value={zoom}
        onChange={(e) => (e.target.value === 'fit' ? useView.setState({ fit: true }) : zoomTo(+e.target.value))}>
        {ZOOMS.map((z) => <option key={z} value={z}>{z * 100}%</option>)}
        <option value="fit">适应窗口</option>
      </select>
      <button className="ibtn" aria-label="放大" data-tip={`放大  ${MOD}=`} disabled={zoom >= ZOOMS.at(-1)!} onClick={() => zoomTo(stepZoom(zoom, 1))}>
        <Icon name="plus" size="sm" />
      </button>
      <button className="sbtn" data-tip={`${MOD}0`} onClick={() => useView.setState({ fit: true })}><Icon name="fit" size="sm" />适应窗口</button>
      <span className="ssep" />
      <label className={preview ? 'stog on' : 'stog'}>像素预览 <span className="kbd">P</span>
        <button className="switch sm" role="switch" aria-checked={preview} aria-label="像素预览" onClick={() => useView.setState({ preview: !preview })} />
      </label>
      <span className="ssep" />
      <label className="stog">吸附
        <button className="switch sm" role="switch" aria-checked={snap} aria-label="吸附" onClick={() => useView.setState({ snap: !snap })} />
      </label>
      <div className="spacer" />
      <span className="sr-only" aria-live="polite">{said}</span>
      {box && (
        <div className="readout num" role="group" title={`${box.w} × ${box.h} 点`} aria-label={`选区 X ${mm(box.x)} Y ${mm(box.y)} 宽 ${mm(box.w)} 高 ${mm(box.h)} 毫米`}>
          <span>X<b>{mm(box.x)}</b></span><span>Y<b>{mm(box.y)}</b></span>
          <span>W<b>{mm(box.w)}</b></span><span>H<b>{mm(box.h)}</b></span><span>mm</span>
        </div>
      )}
      <WarnPill />
    </div>
  )
}

/**
 * ⚠ pill (UI spec 6.10): hidden at 0, amber "N 个提示" (警告 count as 提示 here), red "N 个错误 · N 个提示" with "ⓧ"
 * once there are errors; below 1440 px just the total (the readout needs the room). Its popover lists every element
 * warning and a row selects that element. Label-level ones (WIDER_THAN_HEAD) stay in 标签设置 and the print dialog:
 * 14 mm stock is always wider than the head, and a pill that never goes away informs nobody.
 */
function WarnPill() {
  const ws = useWarnings().filter((w) => w.elementId)
  const els = useStore((s) => s.doc.elements)
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useDismiss(open, () => setOpen(false), wrap)
  usePopupFocus(open, wrap)
  if (!ws.length) return null
  const errors = ws.filter((w) => w.level === 'error').length
  const err = errors > 0
  const full = [err && `${errors} 个错误`, errors < ws.length && `${ws.length - errors} 个提示`].filter(Boolean).join(' · ')
  const pick = (id: string) => {
    useStore.getState().select([id])
    setOpen(false)
  }
  return (
    <div className="warnwrap" ref={wrap}>
      <button className={err ? 'warnpill err' : 'warnpill'} aria-label={full} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <Icon name={err ? 'x' : 'warn'} size="sm" /><span className="wfull">{full}</span><span className="wshort num">{ws.length}</span>
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="提示">
          {ws.map((w) => {
            const e = els.find((x) => x.id === w.elementId)
            const [, name, snippet] = e ? kindOf(e) : ['', '', '']
            return (
              <button key={`${w.elementId}:${w.code}`} className={`mitem witem ${w.level}`} onClick={() => pick(w.elementId!)}>
                <Icon name={w.level === 'error' ? 'x' : 'warn'} size="sm" />
                <span className="wtext"><b>{e && 'style' in e ? snippet || name : name}</b><span>{w.message}</span></span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
