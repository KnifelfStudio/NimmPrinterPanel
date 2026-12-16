import { printArea } from '../../canvas/snap'
import { DENSITY, fmtMm, HEAD_DOTS, mmToDots } from '../../core/units'
import { useStore } from '../../model/store'
import { SegButtons } from '../controls/SegButtons'
import { Slider } from '../controls/Slider'
import { Switch } from '../controls/Toggle'
import { Icon } from '../icons'
import { applyLabel } from '../stock'
import { MATERIAL_OPTIONS, StockPicker } from '../StockPicker'
import { useWarnings, worst } from '../useWarnings'
import { kindOf, Row } from './parts'

/** 标签设置 (UI spec 7.1, nothing selected): stock, orientation, material, density, mirror, printable area, element list. */
export function LabelSettings() {
  const label = useStore((s) => s.doc.label)
  const els = useStore((s) => s.doc.elements)
  const warnings = useWarnings()
  const horiz = label.orientation === 'h'
  const p = printArea(label)
  const band = horiz ? p.y : p.x
  return (
    <>
      <div className="phead">
        <div className="pic"><Icon name="tag" /></div>
        <div className="pt"><b>标签设置</b></div>
      </div>
      <div className="pbody">
        <Row label="标签纸"><StockPicker block /></Row>
        <Row label="方向">
          <SegButtons label="方向" value={label.orientation} options={[['h', '横向'], ['v', '竖向']]} onChange={(orientation) => applyLabel({ orientation })} />
        </Row>
        <Row label="材质">
          <SegButtons label="材质" value={label.material} options={MATERIAL_OPTIONS} onChange={(material) => applyLabel({ material })} />
        </Row>
        <Row label="浓度">
          <div className="sizeline">
            <span className="help num">{DENSITY.min}</span>
            <Slider label="浓度" output min={DENSITY.min} max={DENSITY.max} step={1} value={label.density}
              onChange={(density, done) => done && applyLabel({ density }, 'slider:label:density')} />
          </div>
        </Row>
        {/* 速度 is hidden: the N1 has no speed setting (UI spec Q1, n1-protocol-facts.md). */}
        <div className="swrow">
          <div><div className="t">整体镜像</div><div className="help">贴在玻璃内侧时使用</div></div>
          <Switch label="整体镜像" checked={label.mirror} onChange={(mirror) => applyLabel({ mirror })} />
        </div>
        <Row label="可打印区" top>
          <div className="col">
            <span className="stat num">{fmtMm(Math.min(mmToDots(label.widthMm), HEAD_DOTS))} × {label.lengthMm.toFixed(1)} mm</span>
            {band > 0 && <span className="help num">{horiz ? '上下' : '左右'}各 {fmtMm(band)} mm 不可打印</span>}
          </div>
        </Row>
        <div className="divider" />
        <div className="fl">元素 ({els.length})</div>
        {els.length ? (
          <ul className="ellist">
            {els.map((e) => {
              const [icon, name, snippet] = kindOf(e)
              // text-like: the text itself; the rest: type + content ("二维码 https://…", "条形码 0042")
              const text = 'style' in e ? snippet || name : `${name} ${e.type === 'barcode' ? e.text : snippet}`
              const level = worst(warnings.filter((w) => w.elementId === e.id)) // ⚠ = has a warning (UI spec 7.1)
              return (
                <li key={e.id}>
                  <button type="button" onClick={() => useStore.getState().select([e.id])}>
                    <Icon name={icon} size="sm" /><span className="elname">{text}</span>
                    {level && (
                      <span className={`elwarn ${level}`} role="img" aria-label={level === 'error' ? '有错误' : '有提示'}>
                        <Icon name={level === 'error' ? 'x' : 'warn'} size="sm" />
                      </span>
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : <div className="help">还没有元素，从左侧添加。</div>}
      </div>
    </>
  )
}
