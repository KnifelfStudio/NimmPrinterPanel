import type { KeyboardEvent, ReactNode } from 'react'

/** Roving focus for radio groups and tab lists (UI spec 14): the index an arrow / Home / End key moves to. */
export function arrowIndex(key: string, i: number, n: number): number | undefined {
  if (key === 'ArrowRight' || key === 'ArrowDown') return (i + 1) % n
  if (key === 'ArrowLeft' || key === 'ArrowUp') return (i + n - 1) % n
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
}

/** Handles the arrow keys on a group of `role` items: picks the next one and moves focus to it. */
export function rove(e: KeyboardEvent<HTMLElement>, role: string, i: number, n: number, pick: (j: number) => void) {
  const j = arrowIndex(e.key, i, n)
  if (j === undefined) return
  e.preventDefault() // also keeps the canvas from nudging (ignoreShortcut)
  pick(j)
  e.currentTarget.querySelectorAll<HTMLElement>(`[role=${role}]`)[j]?.focus()
}

/**
 * Segmented control (UI spec 13.4) as a radio group. An option is [value, content, label?]; a label (for icon
 * segments) becomes the aria-label and tooltip. `value` undefined = mixed (multi-select): nothing is checked.
 * `className` swaps the look (`seg icon`, `seg wide`, `colors`).
 */
export function SegButtons<T extends string | number>({ label, value, options, onChange, className = 'seg' }: {
  label: string; value: T | undefined; options: readonly (readonly [T, ReactNode, string?])[]; onChange: (v: T) => void
  className?: string
}) {
  const i = options.findIndex(([v]) => v === value)
  return (
    <div className={className} role="radiogroup" aria-label={label}
      onKeyDown={(e) => rove(e, 'radio', Math.max(i, 0), options.length, (j) => onChange(options[j][0]))}>
      {options.map(([v, content, tip], j) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value} tabIndex={j === Math.max(i, 0) ? 0 : -1}
          aria-label={tip} data-tip={tip} onClick={() => onChange(v)}>
          {content}
        </button>
      ))}
    </div>
  )
}
