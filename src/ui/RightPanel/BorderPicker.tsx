import { useEffect, useRef, useState } from 'react'
import { BORDER_FAMILIES, BORDERS, renderBorder, type BorderFamily } from '../../core/borders'
import type { Bitmap1 } from '../../core/bitmap'
import { rove, SegButtons } from '../controls/SegButtons'

// Thumbnails are the real thing: the same 1-bit pattern a 64×40-dot (8×5 mm) frame prints, 1 px per dot.
const TW = 64
const TH = 40
const thumbs = new Map<string, Bitmap1>()
const thumb = (id: string) => {
  let b = thumbs.get(id)
  if (!b) thumbs.set(id, (b = renderBorder(id, TW, TH, 1)))
  return b
}

function Thumb({ id }: { id: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const b = thumb(id)
    const img = ctx.createImageData(b.w, b.h)
    for (let i = 0; i < b.data.length; i++) img.data.set(b.data[i] ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4)
    ctx.putImageData(img, 0, 0)
  }, [id])
  return <canvas ref={ref} width={TW} height={TH} aria-hidden="true" />
}

const familyOf = (id: string): BorderFamily => BORDERS.find((b) => b.id === id)?.family ?? 'line'

/**
 * 边框样式: the families as tabs, each a grid of thumbnails (a radio group). 线条 starts with 普通, the plain
 * stroke the shape had before.
 */
export function BorderPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [family, setFamily] = useState<BorderFamily>(() => familyOf(value))
  useEffect(() => setFamily(familyOf(value)), [value])
  const items = [
    ...(family === 'line' ? [{ id: 'none', name: '普通' }] : []),
    ...BORDERS.filter((b) => b.family === family),
  ]
  const i = items.findIndex((b) => b.id === value)
  return (
    <div className="bpick">
      <SegButtons label="边框类别" value={family} options={BORDER_FAMILIES} onChange={setFamily} />
      <div className="bgrid" role="radiogroup" aria-label="边框样式"
        onKeyDown={(e) => rove(e, 'radio', Math.max(i, 0), items.length, (j) => onChange(items[j].id))}>
        {items.map((b, j) => (
          <button key={b.id} type="button" role="radio" aria-checked={b.id === value} tabIndex={j === Math.max(i, 0) ? 0 : -1}
            title={b.name} onClick={() => onChange(b.id)}>
            <Thumb id={b.id} />
            <span>{b.name}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
