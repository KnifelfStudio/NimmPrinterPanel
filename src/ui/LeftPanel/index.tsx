import { useRef, useState } from 'react'
import { rove } from '../controls/SegButtons'
import { useDismiss } from '../Dialog'
import { Icon, type IconName } from '../icons'
import { AddElements } from './AddElements'
import { DataSource } from './DataSource'
import { Templates } from './Templates'

const TABS = [
  { id: 'add', label: '添加元素', icon: 'addEl' },
  { id: 'tpl', label: '模板', icon: 'template' },
  { id: 'data', label: '数据源', icon: 'table' },
] as const satisfies readonly { id: string; label: string; icon: IconName }[]
type Tab = (typeof TABS)[number]['id']

// 1100–1279 px: the panel is an icon rail and opens as a flyout (UI spec 12; layout in app.css).
const rail = () => matchMedia('(max-width: 1279px)').matches

/** Left panel (UI spec 5): 添加元素 / 模板 / 数据源 underline tabs; the active tab stays for the session. */
export function LeftPanel() {
  const [tab, setTab] = useState<Tab>('add')
  const [open, setOpen] = useState(false) // rail flyout
  const ref = useRef<HTMLElement>(null)
  useDismiss(open, () => setOpen(false), ref)
  const pick = (t: Tab) => {
    setTab(t)
    setOpen(rail() && !(open && t === tab))
  }
  // The rail flyout closes after adding, taking the focused tile with it: focus goes back to its tab.
  const added = () => {
    if (!open) return
    setOpen(false)
    document.getElementById(`lt-${tab}`)?.focus()
  }
  const i = TABS.findIndex((t) => t.id === tab)
  return (
    <aside className="left" ref={ref} data-open={open} aria-label="元素、模板和数据源">
      <div className="tabs" role="tablist" aria-label="左侧面板" onKeyDown={(e) => rove(e, 'tab', i, TABS.length, (j) => pick(TABS[j].id))}>
        {TABS.map((t) => (
          <button key={t.id} id={`lt-${t.id}`} role="tab" aria-selected={t.id === tab} aria-controls={`lp-${t.id}`}
            tabIndex={t.id === tab ? 0 : -1} data-tip={t.label} onClick={() => pick(t.id)}>
            <Icon name={t.icon} /><span className="tl">{t.label}</span>
          </button>
        ))}
      </div>
      <div className="flyout">
        {TABS.map((t) => (
          <div key={t.id} id={`lp-${t.id}`} className="lbody" role="tabpanel" aria-labelledby={`lt-${t.id}`} hidden={t.id !== tab}>
            {t.id === 'add' ? <AddElements onAdded={added} /> : t.id === 'tpl' ? <Templates /> : <DataSource />}
          </div>
        ))}
      </div>
    </aside>
  )
}
