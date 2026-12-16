import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import { Icon } from './icons'

/**
 * Modal dialog (UI spec 13.4, 14) on native `<dialog>`: showModal traps focus and makes the page inert, Esc
 * closes, and focus returns to the opener. Mount it to open it; `onClose` fires however it closes. The footer is
 * 取消 + the `ok` button (primary last); Enter submits, native form validation runs first. Focus starts on the
 * element marked `data-autofocus`, else on ✕.
 * `footer` replaces 取消 + ok (`null`: none); `onOk` returning false keeps the dialog open. `locked` (printing):
 * no ✕, and Esc does nothing.
 */
export function Dialog({ title, ok, danger, width, onOk, onClose, children, footer, locked, className = 'dlg' }: {
  title: string; ok?: string; danger?: boolean; width?: number; onOk?: () => void | false; onClose: () => void; children: ReactNode
  footer?: ReactNode; locked?: boolean; className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
    d.querySelector<HTMLElement>('[data-autofocus]')?.focus()
  }, [])
  // Unmounted while open (the parent closed it, e.g. after connecting): close() first so focus goes back to the opener.
  useLayoutEffect(() => {
    const d = ref.current!
    return () => { if (d.open) d.close() }
  }, [])
  // Locked: Esc must not close it. Chrome lets a second Esc through once `cancel` was prevented, so the keydown is
  // stopped too, at the document (focus may be on <body> after a footer swap), unless it's for a dialog stacked on top.
  useEffect(() => {
    if (!locked) return
    const stop = (e: KeyboardEvent) => {
      const other = e.target instanceof Element ? e.target.closest('dialog') : null
      if (e.key === 'Escape' && (!other || other === ref.current)) e.preventDefault()
    }
    document.addEventListener('keydown', stop, true)
    return () => document.removeEventListener('keydown', stop, true)
  }, [locked])
  const close = () => ref.current!.close()
  const hold = (e: SyntheticEvent) => { if (locked) e.preventDefault() }
  return (
    <dialog ref={ref} className={className} style={{ width }} aria-labelledby={id} onClose={onClose} onCancel={hold}>
      <form method="dialog" onSubmit={(e) => { if (onOk?.() === false) e.preventDefault() }}>
        <header>
          <h2 id={id}>{title}</h2>
          {!locked && <button type="button" className="ibtn" aria-label="关闭" data-tip="关闭  Esc" onClick={close}><Icon name="x" /></button>}
        </header>
        <div className="dbody">{children}</div>
        {footer === undefined ? (
          <footer>
            <button type="button" className="btn" onClick={close}>取消</button>
            <button className={danger ? 'btn danger' : 'btn primary'}>{ok}</button>
          </footer>
        ) : footer && <footer>{footer}</footer>}
      </form>
    </dialog>
  )
}

/** A popover takes focus when it opens, and gives it back to its trigger (the first button in `ref`) on closing. */
export function usePopupFocus(open: boolean, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const wrap = ref.current
    if (!open || !wrap) return
    wrap.querySelector<HTMLElement>('[role=dialog] button')?.focus()
    return () => {
      // Unless focus has already gone elsewhere (a click on another field).
      if (document.activeElement === document.body || wrap.contains(document.activeElement)) wrap.querySelector('button')?.focus()
    }
  }, [open, ref])
}

/** Popover / flyout light dismiss: a pointer down outside `ref`, or Esc, calls `close` while `open`. */
export function useDismiss(open: boolean, close: () => void, ref: RefObject<HTMLElement | null>) {
  const done = useRef(close)
  done.current = close
  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) done.current()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || document.querySelector('dialog[open]')) return
      e.preventDefault() // Esc closes the popover first, before it clears the canvas selection
      done.current()
    }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('keydown', key)
    }
  }, [open, ref])
}
