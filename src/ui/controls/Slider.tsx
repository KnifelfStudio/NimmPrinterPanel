import { useEffect, useRef, useState, type CSSProperties } from 'react'

/**
 * Native range slider (UI spec 13.4) with the accent-filled track. `onChange(v, false)` fires while dragging
 * (show it live) and `onChange(v, true)` once on release — the native `change` event, which also covers the
 * keyboard — so the caller commits one history step per gesture (UI spec 7.0, 16.4). `output` shows the value.
 */
export function Slider({ label, value, min, max, step, onChange, output, disabled }: {
  label: string; value: number | undefined; min: number; max: number; step: number
  onChange: (v: number, done: boolean) => void; output?: boolean; disabled?: boolean
}) {
  const [draft, setDraft] = useState<number>()
  const ref = useRef<HTMLInputElement>(null)
  const latest = useRef(onChange)
  latest.current = onChange
  const pending = useRef<number>(undefined) // dragged to, not yet released
  useEffect(() => {
    const el = ref.current!
    const done = () => {
      pending.current = undefined
      setDraft(undefined)
      latest.current(+el.value, true)
    }
    el.addEventListener('change', done)
    return () => {
      el.removeEventListener('change', done)
      // Removed mid-drag (Esc deselects, the panel switches): `change` will never fire, so commit what it showed.
      if (pending.current !== undefined) latest.current(pending.current, true)
      pending.current = undefined
    }
  }, [])
  const v = draft ?? value ?? min
  const p = (Math.min(max, Math.max(min, v)) - min) / (max - min || 1)
  return (
    <>
      <input ref={ref} type="range" className="range" aria-label={label} min={min} max={max} step={step} value={v} disabled={disabled}
        style={{ '--p': `${p * 100}%` } as CSSProperties}
        onChange={(e) => {
          pending.current = +e.target.value
          setDraft(pending.current)
          latest.current(pending.current, false)
        }} />
      {output && <output className="sval num">{value === undefined && draft === undefined ? '—' : v}</output>}
    </>
  )
}
