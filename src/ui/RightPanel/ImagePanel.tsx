import { useEffect, useMemo, useState } from 'react'
import { bitmapCanvas, fitSize, imageOf, processImage, useImages } from '../../canvas/images'
import type { El } from '../../model/types'
import { getImage, type ImageRecord } from '../../storage/db'
import { replaceImage } from '../images'
import { SegButtons } from '../controls/SegButtons'
import { Slider } from '../controls/Slider'
import { Icon } from '../icons'
import { edit, Row } from './parts'

type ImageEl = Extract<El, { type: 'image' }>
const MODES = [['dither', '抖动'], ['threshold', '阈值']] as const

/** 图片 · 内容 (UI spec 7.7): the processed 1-bit picture (what prints), the original's name and size, 替换图片. */
export function ImageContent({ el }: { el: ImageEl }) {
  useImages((s) => s.version)
  const [meta, setMeta] = useState<ImageRecord>()
  useEffect(() => {
    let on = true
    void getImage(el.blobId).then((r) => on && setMeta(r)).catch(() => {})
    return () => { on = false }
  }, [el.blobId])
  const img = imageOf(el.blobId)
  const thumb = useMemo(() => {
    if (!img) return undefined
    const { w, h } = fitSize(el.w, el.h, 128, 128)
    return bitmapCanvas(processImage(img, w, h, el.mode, el.threshold, el.invert)).toDataURL()
  }, [img, el.w, el.h, el.mode, el.threshold, el.invert])
  return (
    <div className="imgrow">
      <div className="thumb">{thumb ? <img src={thumb} alt="打印效果" /> : <Icon name="image" size="lg" />}</div>
      <div className="col">
        <b className="fname" title={meta?.name}>{el.blobId ? meta?.name ?? '图片数据丢失' : '未选择图片'}</b>
        <span className="help num">
          {meta ? `${meta.w} × ${meta.h} · ${Math.max(1, Math.round(meta.data.byteLength / 1024))} KB` : '支持 PNG、JPEG、SVG'}
        </span>
        <button type="button" className="btn sm" onClick={() => replaceImage(el)}>{el.blobId ? '替换图片' : '选择图片'}</button>
      </div>
    </div>
  )
}

/** 图片 · 样式 (UI spec 7.7): 抖动 / 阈值, threshold (a brightness bias in 抖动), 反色. */
export function ImageStyle({ el }: { el: ImageEl }) {
  const set = (p: Partial<ImageEl>, key?: string, live?: boolean) => edit([el.id], () => p, key, live)
  return (
    <>
      <Row label="处理方式">
        <SegButtons label="处理方式" value={el.mode} options={MODES} onChange={(mode) => set({ mode })} />
      </Row>
      <Row label="阈值">
        <div className="sizeline">
          <Slider label="阈值" output min={0} max={255} step={1} value={el.threshold}
            onChange={(threshold, done) => set({ threshold }, `slider:${el.id}:threshold`, !done)} />
        </div>
      </Row>
      <div className="field">
        <label className="check"><input type="checkbox" checked={el.invert} onChange={(e) => set({ invert: e.target.checked })} />反色</label>
      </div>
    </>
  )
}
