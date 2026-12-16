import { dotsToMm } from '../../core/units'
import type { El } from '../../model/types'
import { SegButtons } from '../controls/SegButtons'
import { Stepper } from '../controls/Stepper'
import { Icon } from '../icons'
import { edit, Row } from './parts'

type ShapeEl = Extract<El, { type: 'shape' }>
const SHAPES = [
  ['rect', <><Icon name="rect" size="sm" />矩形</>], ['round', <><Icon name="round" size="sm" />圆角</>],
  ['ellipse', <><Icon name="ellipse" size="sm" />椭圆</>], ['line', <><Icon name="line" size="sm" />直线</>],
] as const

// A line's box is exactly as tall as its stroke (UI spec 16.2 LabelLine): keep that, about the box's centre.
const lineBox = (e: ShapeEl, stroke: number) => ({ h: stroke, y: Math.round(e.y + (e.h - stroke) / 2) })

/** 形状 · 样式 (UI spec 7.8): switching shape keeps the box (a line takes its stroke's height). */
export function ShapeStyle({ el }: { el: ShapeEl }) {
  const set = (f: (e: ShapeEl) => Partial<ShapeEl>, key?: string) => edit([el.id], (e) => f(e as ShapeEl), key)
  const line = el.shape === 'line'
  return (
    <>
      <Row label="形状">
        <SegButtons className="seg wide" label="形状" value={el.shape} options={SHAPES}
          onChange={(shape) => set((e) => ({ shape, ...(shape === 'line' && lineBox(e, e.strokeDots)) }))} />
      </Row>
      <Row label="线宽">
        <div className="dline">
          <Stepper label="线宽（点）" unit="点" min={1} max={16} step={1} value={el.strokeDots}
            onChange={(strokeDots) => set((e) => ({ strokeDots, ...(e.shape === 'line' && lineBox(e, strokeDots)) }), `step:${el.id}:strokeDots`)} />
          <span className="help num">≈ {dotsToMm(el.strokeDots)} mm</span>
        </div>
      </Row>
      <Row label="线型">
        <SegButtons label="线型" value={el.dashed ? 'dash' : 'solid'} options={[['solid', '实线'], ['dash', '虚线']]}
          onChange={(v) => set(() => ({ dashed: v === 'dash' }))} />
      </Row>
      {!line && (
        <Row label="填充">
          <SegButtons label="填充" value={el.fill ? 'black' : 'none'} options={[['none', '无'], ['black', '黑色']]}
            onChange={(v) => set(() => ({ fill: v === 'black' }))} />
        </Row>
      )}
      {el.shape === 'round' && (
        <Row label="圆角">
          <Stepper label="圆角（毫米）" unit="mm" digits={1} min={0} max={10} step={0.5} value={el.radiusMm}
            onChange={(radiusMm) => set(() => ({ radiusMm }), `step:${el.id}:radiusMm`)} />
        </Row>
      )}
    </>
  )
}
