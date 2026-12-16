import { useRef, useState } from 'react'
import { dotsToMm, HEAD_DOTS } from '../core/units'
import { useStore } from '../model/store'
import { mapRoll, rollTarget, useConn } from './connection'
import { SegButtons } from './controls/SegButtons'
import { Dialog, useDismiss, usePopupFocus } from './Dialog'
import { Icon } from './icons'
import {
  applyLabel, LIMITS, MATERIALS, MINE_KEY, PRESETS, readStocks, RECENT_KEY, sameSize, sameStock, sizeText, stockText,
  validSize, writeStocks, type Stock,
} from './stock'

export const MATERIAL_OPTIONS = Object.entries(MATERIALS) as [Stock['material'], string][]
const HEAD_MM = dotsToMm(HEAD_DOTS)

/**
 * 标签纸 button and its popover (UI spec 4 g, 4.1), in the top bar and (`block`, full width) in 标签设置.
 * The RFID row shows while a connected printer reports its roll (9.6).
 */
export function StockPicker({ block }: { block?: boolean }) {
  const label = useStore((s) => s.doc.label)
  const roll = useConn((s) => (s.status === 'ready' ? s.info?.roll : undefined))
  const rollStock = useConn((s) => s.rollStock)
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState<{ stock: Stock; index?: number }>()
  const [mine, setMine] = useState(() => readStocks(MINE_KEY))
  const wrap = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useDismiss(open, () => setOpen(false), wrap)
  usePopupFocus(open, wrap)

  const pick = (s: Stock) => {
    applyLabel({ widthMm: s.widthMm, lengthMm: s.lengthMm, material: s.material })
    setOpen(false)
    button.current?.focus()
  }
  const saveMine = (list: Stock[]) => {
    setMine(list)
    writeStocks(MINE_KEY, list)
  }
  const recent = [label, ...readStocks(RECENT_KEY)].filter((s, i, a) => a.findIndex((x) => sameStock(x, s)) === i).slice(0, 3)
  const mat = MATERIALS[label.material]

  return (
    <div className={block ? 'stockwrap block' : 'stockwrap'} ref={wrap}>
      <button ref={button} className="stock" aria-haspopup="dialog" aria-expanded={open}
        aria-label={`标签纸：${sizeText(label).replace(' mm', ' 毫米')}，${mat}`} onClick={() => setOpen(!open)}>
        <Icon name="tag" /><b className="num">{sizeText(label)}</b><span className="muted">· {mat}</span><Icon name="chev" size="sm" />
      </button>
      {open && (
        <div className="popover" role="dialog" aria-label="标签纸">
          <div className="psec">最近使用</div>
          {recent.map((s) => (
            <button key={stockText(s)} className="mitem num" onClick={() => pick(s)}>
              <span className="ck">{sameStock(s, label) && <Icon name="check" size="sm" />}</span>{stockText(s)}
            </button>
          ))}
          <div className="psec">常用尺寸</div>
          <div className="chips">
            {PRESETS.map((p) => (
              <button key={sizeText(p)} className="chip num" aria-pressed={sameSize(p, label)}
                onClick={() => pick({ ...p, material: label.material })}>
                {p.widthMm}×{p.lengthMm}
              </button>
            ))}
          </div>
          <div className="prow">
            <span className="psec">材质</span>
            <SegButtons label="材质" value={label.material} options={MATERIAL_OPTIONS} onChange={(material) => applyLabel({ material })} />
          </div>
          <div className="psep" />
          <div className="psec">我的尺寸</div>
          {mine.map((s, i) => (
            <div key={i} className="mrow">
              <button className="mitem num" onClick={() => pick(s)}>
                <span className="ck">{sameStock(s, label) && <Icon name="check" size="sm" />}</span>
                {stockText(s)}{s.name && <span className="muted">{s.name}</span>}
              </button>
              <button className="ibtn sm" aria-label={`编辑 ${stockText(s)}`} data-tip="编辑" onClick={() => { setOpen(false); setEdit({ stock: s, index: i }) }}>
                <Icon name="edit" size="sm" />
              </button>
              <button className="ibtn sm" aria-label={`删除 ${stockText(s)}`} data-tip="删除" onClick={() => { saveMine(mine.filter((_, j) => j !== i)); button.current?.focus() }}>
                <Icon name="trash" size="sm" />
              </button>
            </div>
          ))}
          <button className="mitem add" onClick={() => { setOpen(false); setEdit({ stock: { ...label } }) }}>
            <span className="ck"><Icon name="plus" size="sm" /></span>自定义尺寸…
          </button>
          {roll && (
            <>
              <div className="psep" />
              <div className="rfid"><Icon name="info" size="sm" />
                <span>已连接：检测到标签卷 <span className="num">{roll.barCode}</span>{rollStock && <>，已关联到 {stockText(rollStock)}</>}</span>
              </div>
              {!(rollStock && sameStock(rollStock, label)) && (
                <button className="mitem add" onClick={() => { mapRoll(); setOpen(false) }}>
                  <span className="ck"><Icon name="link" size="sm" /></span>关联到 {stockText(rollTarget())}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {edit && (
        <CustomStock stock={edit.stock} editing={edit.index !== undefined}
          onClose={() => { setEdit(undefined); button.current?.focus() }}
          onSave={(s) => {
            saveMine(edit.index === undefined ? [...mine, s] : mine.map((x, j) => (j === edit.index ? s : x)))
            pick(s)
          }} />
      )}
    </div>
  )
}

/** 自定义尺寸 dialog (UI spec 4.1): 宽度, 长度, 材质, 名称, live proportional preview, printhead warning. */
function CustomStock({ stock, editing, onSave, onClose }: {
  stock: Stock; editing: boolean; onSave: (s: Stock) => void; onClose: () => void
}) {
  const [w, setW] = useState(String(stock.widthMm))
  const [l, setL] = useState(String(stock.lengthMm))
  const [material, setMaterial] = useState(stock.material)
  const [name, setName] = useState(stock.name ?? '')
  const wn = +w
  const ln = +l
  const ok = validSize({ widthMm: wn, lengthMm: ln })
  // 横向 preview: length across, tape width down, scaled into 320 × 100.
  const k = ok ? Math.min(320 / ln, 100 / wn) : 0
  return (
    <Dialog title={editing ? '编辑标签纸' : '自定义标签纸'} ok="确定" width={480} onClose={onClose}
      onOk={() => ok && onSave({ widthMm: wn, lengthMm: ln, material, ...(name.trim() && { name: name.trim() }) })}>
      <div className="form">
        <span className="rl">尺寸</span>
        <div className="pair">
          <label className="inp"><i>宽</i>
            <input data-autofocus type="number" required min={LIMITS.widthMm[0]} max={LIMITS.widthMm[1]} step={0.1} value={w} onChange={(e) => setW(e.target.value)} aria-label="宽度（毫米）" />
            <em>mm</em></label>
          <label className="inp"><i>长</i>
            <input type="number" required min={LIMITS.lengthMm[0]} max={LIMITS.lengthMm[1]} step={0.1} value={l} onChange={(e) => setL(e.target.value)} aria-label="长度（毫米）" />
            <em>mm</em></label>
        </div>
        <span className="rl">材质</span>
        <div><SegButtons label="材质" value={material} options={MATERIAL_OPTIONS} onChange={setMaterial} /></div>
        <span className="rl">名称</span>
        <label className="inp"><input value={name} maxLength={20} placeholder="可选，例如 药盒" onChange={(e) => setName(e.target.value)} aria-label="名称" /></label>
      </div>
      <div className="preview" aria-hidden="true">
        {ok && (
          <div>
            <div className={`paper ${material}`} style={{ width: ln * k, height: wn * k }} />
            <div className="cap num">{stockText({ widthMm: wn, lengthMm: ln, material })}</div>
          </div>
        )}
      </div>
      {wn > HEAD_MM && (
        <div className="alert warn" role="status"><Icon name="warn" size="sm" />超出打印头宽度（{HEAD_MM} mm）的部分不会打印</div>
      )}
    </Dialog>
  )
}
