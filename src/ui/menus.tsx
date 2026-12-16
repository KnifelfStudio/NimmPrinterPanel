// Right-click menu (UI spec 6.8), 快捷键 dialog (11), and the empty-canvas buttons and first-run card (6.9).
import { useEffect, useRef, useState } from 'react'
import { useMenu, useView } from '../canvas/CanvasView'
import { mirror } from '../core/arrange'
import { useStore } from '../model/store'
import { addTile, MOD } from './actions'
import { canPaste, copySelection, pasteMemory, selected } from './clipboard'
import { Dialog, useDismiss } from './Dialog'
import { Icon } from './icons'

type Item = { label: string; keys?: string; run: () => void; off?: boolean } | 'sep'

function items(onElement: boolean): Item[] {
  const st = useStore.getState()
  const view = useView.getState()
  const ids = st.selectedIds
  const paste: Item = { label: '粘贴', keys: `${MOD}V`, run: pasteMemory, off: !canPaste() }
  if (!onElement) {
    return [
      paste,
      { label: '全选', keys: `${MOD}A`, run: () => st.select(st.doc.elements.map((e) => e.id)), off: !st.doc.elements.length },
      { label: '适应窗口', keys: `${MOD}0`, run: () => useView.setState({ fit: true }) },
      { label: view.preview ? '关闭像素预览' : '像素预览', keys: 'P', run: () => useView.setState({ preview: !view.preview }) },
    ]
  }
  const locked = selected().every((e) => e.locked)
  return [
    { label: '复制', keys: `${MOD}C`, run: () => copySelection() },
    { label: '剪切', keys: `${MOD}X`, run: () => copySelection(true) },
    paste,
    { label: '创建副本', keys: `${MOD}D`, run: () => st.duplicate(ids) },
    { label: '删除', keys: 'Del', run: () => st.remove(ids) },
    'sep',
    { label: '置于顶层', keys: `⇧${MOD}]`, run: () => st.reorder(ids, 'top') },
    { label: '上移一层', keys: `${MOD}]`, run: () => st.reorder(ids, 'up') },
    { label: '下移一层', keys: `${MOD}[`, run: () => st.reorder(ids, 'down') },
    { label: '置于底层', keys: `⇧${MOD}[`, run: () => st.reorder(ids, 'bottom') },
    'sep',
    { label: '水平镜像', run: () => st.updateMany(ids, (e) => mirror(e, 'h')) },
    { label: locked ? '解锁' : '锁定位置', run: () => st.updateMany(ids, () => ({ locked: !locked })) },
  ]
}

const close = () => useMenu.setState({ at: undefined })
const canvasFocus = () => document.querySelector<HTMLElement>('.viewport [tabindex="0"]')?.focus()

function Menu({ at }: { at: { x: number; y: number; onElement: boolean } }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: at.x, top: at.y })
  useDismiss(true, () => { close(); canvasFocus() }, ref)
  useEffect(() => {
    const r = ref.current!.getBoundingClientRect()
    setPos({ left: Math.min(at.x, innerWidth - r.width - 8), top: Math.min(at.y, innerHeight - r.height - 8) })
    ref.current!.querySelector<HTMLElement>('[role=menuitem]:not(:disabled)')?.focus()
  }, [at])
  const move = (dir: 1 | -1) => {
    const all = [...ref.current!.querySelectorAll<HTMLElement>('[role=menuitem]:not(:disabled)')]
    all[(all.indexOf(document.activeElement as HTMLElement) + dir + all.length) % all.length]?.focus()
  }
  return (
    <div ref={ref} className="popover ctxmenu" role="menu" style={pos}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        move(e.key === 'ArrowDown' ? 1 : -1)
      }}>
      {items(at.onElement).map((it, i) => (it === 'sep' ? <div key={i} className="msep" /> : (
        <button key={it.label} type="button" role="menuitem" className="mitem" disabled={it.off}
          onClick={() => { close(); canvasFocus(); it.run() }}>
          {it.label}{it.keys && <span className="keys">{it.keys}</span>}
        </button>
      )))}
    </div>
  )
}

export function ContextMenu() {
  const at = useMenu((s) => s.at)
  return at ? <Menu at={at} /> : null
}

const KEYS: [string, string][] = [
  ['删除所选', 'Delete / Backspace'], ['微调', '← ↑ → ↓'], ['微调 1 mm', 'Shift + 方向键'],
  ['撤销 / 重做', `${MOD}Z / ⇧${MOD}Z`], ['创建副本', `${MOD}D`], ['复制 / 剪切 / 粘贴', `${MOD}C / ${MOD}X / ${MOD}V`],
  ['全选', `${MOD}A`], ['取消选择 / 关闭', 'Esc'], ['选择下一个 / 上一个', 'Tab / Shift+Tab'], ['编辑内容', 'Enter / 双击'],
  ['保存 / 另存为', `${MOD}S / ⇧${MOD}S`], ['打印', `${MOD}P`], ['适应窗口 / 100%', `${MOD}0 / ${MOD}1`],
  ['缩放', `${MOD}+ / ${MOD}− / ${MOD}+滚轮`], ['平移', '空格 + 拖动'], ['像素预览', 'P'], ['上移 / 下移一层', `${MOD}] / ${MOD}[`],
  ['置于顶层 / 底层', `⇧${MOD}] / ⇧${MOD}[`], ['加粗 / 斜体 / 下划线', `${MOD}B / ${MOD}I / ${MOD}U`], ['暂时关闭吸附', '拖动时按 Alt'],
  ['快捷键', '?'],
]

export function HelpDialog() {
  const help = useView((s) => s.help)
  if (!help) return null
  return (
    <Dialog title="快捷键" width={720} footer={null} onClose={() => useView.setState({ help: false })}>
      <dl className="keys2">{KEYS.map(([what, keys]) => <div key={what}><dt>{what}</dt><dd><span className="kbd">{keys}</span></dd></div>)}</dl>
    </Dialog>
  )
}

const COACH = 'n1.coach.dismissed'

/** Under the label while it is empty; the first-run card until it is dismissed. */
export function EmptyHints() {
  const empty = useStore((s) => !s.doc.elements.length)
  const [coach, setCoach] = useState(() => !localStorage.getItem(COACH))
  if (!empty) return null
  return (
    <>
      <div className="quickadd">
        <button type="button" className="btn sm" onClick={() => addTile('text')}><Icon name="text" size="sm" />文本</button>
        <button type="button" className="btn sm" onClick={() => addTile('qr')}><Icon name="qr" size="sm" />二维码</button>
        <button type="button" className="btn sm" onClick={() => addTile('barcode')}><Icon name="barcode" size="sm" />条形码</button>
      </div>
      {coach && (
        <div className="coach" role="note">
          <span>① 添加元素</span><span>② 连接打印机</span><span>③ 打印</span>
          <button type="button" className="ibtn xs" aria-label="知道了" data-tip="不再显示"
            onClick={() => { localStorage.setItem(COACH, '1'); setCoach(false) }}><Icon name="x" size="sm" /></button>
        </div>
      )}
    </>
  )
}
