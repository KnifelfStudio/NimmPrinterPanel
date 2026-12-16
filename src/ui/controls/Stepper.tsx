import { useEffect, useRef, useState } from 'react'
import { stepValue } from '../../core/arrange'

/**
 * Stepper `[−][value unit][+]` (UI spec 13.4). Buttons commit on every click (callers pass a coalescing key so a
 * run of clicks is one step); typing commits on Enter / blur, snapped to `step` and clamped (Esc reverts);
 * ↑ / ↓ and the mouse wheel step the focused input. `value` undefined = mixed: shows "—", buttons off until set.
 * At the limits the buttons stay enabled (clamped no-ops), so focus never drops.
 * `label` names the value for screen readers, e.g. "字距（毫米）"; the buttons read "减小字距" / "增大字距".
 */
export function Stepper({ label, value, min, max, step, unit, digits, onChange, disabled }: {
  label: string; value: number | undefined; min: number; max: number; step: number; unit?: string
  /** fixed decimals; default: as many as the value needs */
  digits?: number
  onChange: (v: number) => void; disabled?: boolean
}) {
  const [draft, setDraft] = useState<string>()
  const ref = useRef<HTMLInputElement>(null)
  const set = (v: number) => {
    const n = stepValue(v, step, min, max)
    if (n !== value) onChange(n)
  }
  const by = (d: number) => value !== undefined && set(value + d * step)
  const latest = useRef(by)
  latest.current = by
  useEffect(() => {
    const el = ref.current!
    const wheel = (e: WheelEvent) => {
      if (document.activeElement !== el || !e.deltaY) return
      e.preventDefault() // non-passive: React's onWheel can't stop the panel from scrolling
      latest.current(e.deltaY < 0 ? 1 : -1)
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  const commit = () => {
    if (draft !== undefined && draft.trim() !== '' && !Number.isNaN(+draft)) set(+draft)
    setDraft(undefined)
  }
  const name = label.replace(/（.*）$/, '')
  const shown = value === undefined ? '—' : digits === undefined ? String(value) : value.toFixed(digits)
  return (
    <div className="stepper" aria-disabled={disabled}>
      <button type="button" aria-label={`减小${name}`} disabled={disabled || value === undefined} onClick={() => by(-1)}>−</button>
      <input ref={ref} className="num" aria-label={label} inputMode="decimal" disabled={disabled} value={draft ?? shown}
        onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
          else if (e.key === 'Escape') setDraft(undefined)
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            setDraft(undefined)
            by(e.key === 'ArrowUp' ? 1 : -1)
          }
        }} />
      {unit && <span className="unit">{unit}</span>}
      <button type="button" aria-label={`增大${name}`} disabled={disabled || value === undefined} onClick={() => by(1)}>+</button>
    </div>
  )
}
