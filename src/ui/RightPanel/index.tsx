import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { useShallow } from 'zustand/react/shallow'
import type { TextEl } from '../../canvas/objects/LabelText'
import { useStore } from '../../model/store'
import type { El } from '../../model/types'
import { MOD } from '../actions'
import { rove } from '../controls/SegButtons'
import { Toggle } from '../controls/Toggle'
import { Icon } from '../icons'
import { useWarnings } from '../useWarnings'
import { AlignTab } from './AlignTab'
import { BarcodeContent, BarcodeStyle } from './BarcodePanel'
import { ImageContent, ImageStyle } from './ImagePanel'
import { LabelSettings } from './LabelSettings'
import { edit, kindOf, Status } from './parts'
import { QrContent, QrStyle } from './QrPanel'
import { SerialContent } from './SerialPanel'
import { ShapeStyle } from './ShapePanel'
import { FontTab, TextContent, TextStyleTab } from './TextPanel'
import { TimeContent } from './TimePanel'

type Tab = 'content' | 'style' | 'font' | 'align'
const TAB_NAMES: Record<Tab, string> = { content: '内容', style: '样式', font: '字体', align: '对齐' }
const textLike = (e: El): e is TextEl => 'style' in e

/** UI spec 7.0 tab matrix. */
function tabsOf(els: El[]): Tab[] {
  if (els.length > 1) return els.every(textLike) ? ['align', 'style', 'font'] : ['align']
  const e = els[0]
  return e.type === 'shape' ? ['style', 'align'] : textLike(e) ? ['content', 'style', 'font', 'align'] : ['content', 'style', 'align']
}

function Body({ tab, els }: { tab: Tab; els: El[] }) {
  const e = els[0]
  if (tab === 'align') return <AlignTab els={els} />
  if (tab === 'font') return <FontTab els={els as TextEl[]} />
  if (tab === 'style') {
    if (els.every(textLike)) return <TextStyleTab els={els} />
    switch (e.type) {
      case 'qr': return <QrStyle el={e} />
      case 'barcode': return <BarcodeStyle el={e} />
      case 'image': return <ImageStyle el={e} />
      case 'shape': return <ShapeStyle el={e} />
    }
  }
  switch (e.type) {
    case 'text': return <TextContent el={e} />
    case 'time': return <TimeContent el={e} />
    case 'serial': return <SerialContent el={e} />
    case 'qr': return <QrContent el={e} />
    case 'barcode': return <BarcodeContent el={e} />
    case 'image': return <ImageContent el={e} />
  }
  return null
}

const kindOfSel = (els: El[]) => (els.length > 1 ? 'multi' : els[0]?.type ?? '')

/**
 * Right panel (UI spec 7): 标签设置 with nothing selected, the element's tabs for one, 对齐 (+ shared 样式 / 字体
 * for text-like) for several. Tabs are remembered per element type. The `n1:content` event (a tile added, Enter or
 * double-click on the canvas) opens the most useful tab — 内容, or 样式 for shapes — and, with `detail.focus`
 * (default on), focuses 内容's first field with its text selected (UI spec 5.1, 11).
 */
export function RightPanel() {
  const els = useStore(useShallow((s) => s.doc.elements.filter((e) => s.selectedIds.includes(e.id))))
  const [remembered, setRemembered] = useState<Record<string, Tab>>({})
  const warnings = useWarnings()
  const kind = kindOfSel(els)
  const tabs = els.length ? tabsOf(els) : []
  const tab = tabs.includes(remembered[kind]) ? remembered[kind] : tabs[0]
  const pick = (t: Tab) => setRemembered((r) => ({ ...r, [kind]: t }))

  useEffect(() => {
    const go = (e: Event) => {
      // Read the store: on add this runs before React has rendered the new selection.
      const { doc, selectedIds } = useStore.getState()
      const sel = doc.elements.filter((x) => selectedIds.includes(x.id))
      if (!sel.length) return
      const first = tabsOf(sel)[0]
      // Rendered now (a keydown outside React would render after the next frame); focus after the frame, so it
      // lands after whatever the caller does next (the rail flyout hands focus back to its tab).
      flushSync(() => setRemembered((r) => ({ ...r, [kindOfSel(sel)]: first })))
      if (first !== 'content' || (e as CustomEvent).detail?.focus === false) return
      requestAnimationFrame(() => {
        const f = document.querySelector<HTMLElement>('.right .pbody :is(textarea, input, select)')
        f?.focus()
        if (f instanceof HTMLTextAreaElement || f instanceof HTMLInputElement) f.select()
      })
    }
    window.addEventListener('n1:content', go)
    return () => window.removeEventListener('n1:content', go)
  }, [])

  if (!els.length) return <aside className="right" aria-label="属性"><LabelSettings /></aside>

  const ids = els.map((e) => e.id)
  const st = useStore.getState()
  const [icon, name, snippet] = els.length > 1 ? ['frame' as const, `已选 ${els.length} 个元素`, ''] : kindOf(els[0])
  const locked = els.every((e) => e.locked) ? true : els.some((e) => e.locked) ? undefined : false
  const i = tabs.indexOf(tab)
  // The element's warnings under the header (UI spec 6.3: a badge click "shows the message in the panel header").
  const mine = els.length === 1 ? warnings.filter((w) => w.elementId === els[0].id) : []
  return (
    <aside className="right" aria-label="属性">
      <div className="phead">
        <div className="pic"><Icon name={icon} /></div>
        <div className="pt"><b>{name}</b>{snippet && <span>{snippet}</span>}</div>
        <button type="button" className="ibtn sm" aria-label="创建副本" data-tip={`创建副本  ${MOD}D`} onClick={() => st.duplicate(ids)}>
          <Icon name="copy" size="sm" />
        </button>
        <Toggle className="ibtn sm" label="锁定位置" pressed={locked} onChange={(on) => edit(ids, () => ({ locked: on }))}>
          <Icon name="lock" size="sm" />
        </Toggle>
        <button type="button" className="ibtn sm" aria-label="删除" data-tip="删除  Delete"
          onClick={() => { st.remove(ids); document.querySelector<HTMLElement>('.viewport [tabindex="0"]')?.focus() }}>
          <Icon name="trash" size="sm" />
        </button>
      </div>
      {mine.length > 0 && (
        <div className={mine.some((w) => w.level === 'error') ? 'pwarn bad' : 'pwarn'}>
          {mine.map((w) => <Status key={w.code} level={w.level === 'error' ? 'err' : 'warn'}>{w.message}</Status>)}
        </div>
      )}
      <div className="tabs" role="tablist" aria-label="元素属性" onKeyDown={(e) => rove(e, 'tab', i, tabs.length, (j) => pick(tabs[j]))}>
        {tabs.map((t) => (
          <button key={t} type="button" id={`rt-${t}`} role="tab" aria-selected={t === tab} aria-controls={t === tab ? 'rp' : undefined}
            tabIndex={t === tab ? 0 : -1} onClick={() => pick(t)}>
            {TAB_NAMES[t]}
          </button>
        ))}
      </div>
      <div className="pbody" id="rp" role="tabpanel" aria-labelledby={`rt-${tab}`}>
        <Body key={`${tab}:${ids.join(',')}`} tab={tab} els={els} />
      </div>
    </aside>
  )
}
