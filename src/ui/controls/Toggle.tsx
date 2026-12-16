import type { ReactNode } from 'react'

/**
 * Toggle button (UI spec 13.4: B/I/U/S, 镜像). `pressed` undefined = mixed across a multi-selection. The tooltip
 * defaults to the label; pass `tip=""` when the button already shows its name.
 */
export function Toggle({ label, pressed, onChange, children, className = 'tbtn', tip = label, disabled }: {
  label: string; pressed: boolean | undefined; onChange: (on: boolean) => void; children: ReactNode; className?: string; tip?: string
  disabled?: boolean
}) {
  return (
    <button type="button" className={className} aria-pressed={pressed ?? 'mixed'} aria-label={label} data-tip={tip || undefined}
      disabled={disabled} onClick={() => onChange(!pressed)}>
      {children}
    </button>
  )
}

/**
 * Switch (UI spec 13.4): `role="switch"`, 32 × 18. `checked` undefined = mixed across a multi-selection: the knob
 * sits in the middle and the label says so (a switch has no ARIA mixed state); a click turns it on.
 */
export function Switch({ label, checked, onChange, disabled, small }: {
  label: string; checked: boolean | undefined; onChange: (on: boolean) => void; disabled?: boolean; small?: boolean
}) {
  const mixed = checked === undefined
  return (
    <button type="button" className={`switch${small ? ' sm' : ''}${mixed ? ' mixed' : ''}`} role="switch" aria-checked={!!checked}
      aria-label={mixed ? `${label}（不一致）` : label} disabled={disabled} onClick={() => onChange(!checked)} />
  )
}
