import { create } from 'zustand'

// `keep`: later toasts don't push this one away (删除's 撤销 is the only way back).
type Shown = { text: string; action?: { label: string; run: () => void; keep?: boolean }; back: Element | null; n: number }
const useToast = create<{ list: Shown[] }>(() => ({ list: [] })) // newest first
const timers = new Map<number, ReturnType<typeof setTimeout>>()
let count = 0
let box: HTMLElement | null = null

/**
 * Shows a toast (UI spec 13.4): 3 s, or 5 s with an action. It replaces the one showing, except `keep` ones, which
 * stay their full time beside it (three in all). Focus inside it goes back where it came from.
 */
export function toast(text: string, action?: Shown['action']) {
  const { list } = useToast.getState()
  const back = box?.contains(document.activeElement) ? (list[0]?.back ?? null) : document.activeElement
  const kept = list.filter((t) => t.action?.keep).slice(0, 2)
  for (const t of list) if (!kept.includes(t)) clearTimeout(timers.get(t.n))
  const t: Shown = { text, action, back, n: ++count }
  timers.set(t.n, setTimeout(() => hide(t), action ? 5000 : 3000))
  useToast.setState({ list: [t, ...kept] })
}

function hide(t: Shown) {
  clearTimeout(timers.get(t.n))
  timers.delete(t.n)
  const had = !!box?.querySelector(`[data-n="${t.n}"]`)?.contains(document.activeElement)
  useToast.setState((s) => ({ list: s.list.filter((x) => x.n !== t.n) }))
  if (had && t.back instanceof HTMLElement) t.back.focus()
}

/** The toast region: bottom-centre, 16 px above the status bar; a polite live region that is always mounted. */
export function Toast() {
  const list = useToast((s) => s.list)
  return (
    <div className="toasts" role="status" ref={(el) => { box = el }}>
      {list.map((t) => (
        <div key={t.n} data-n={t.n} className="toast">
          {t.text}
          {t.action && (
            <>
              <span aria-hidden="true">·</span>
              <button type="button" onClick={() => { t.action!.run(); hide(t) }}>{t.action.label}</button>
            </>
          )}
        </div>
      ))}
    </div>
  )
}
