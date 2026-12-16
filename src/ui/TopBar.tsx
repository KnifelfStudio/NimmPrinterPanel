import { useStore } from '../model/store'
import { clearWithUndo, MOD } from './actions'
import { openPrint, useConn } from './connection'
import { ConnectionChip } from './ConnectionChip'
import { DocName, SaveButton } from './DocMenu'
import { Icon } from './icons'
import { applyLabel } from './stock'
import { StockPicker } from './StockPicker'
import { toast } from './Toast'

const flip = () => applyLabel({ orientation: useStore.getState().doc.label.orientation === 'h' ? 'v' : 'h' })

// 清空 (UI spec 4 e): no confirm dialog; undo makes one redundant, so the toast offers it.
const clear = () => {
  const undo = clearWithUndo()
  if (undo) toast('已清空画布', { label: '撤销', run: undo })
}

/** Top bar (UI spec 4). */
export function TopBar() {
  const count = useStore((s) => s.doc.elements.length)
  const vertical = useStore((s) => s.doc.label.orientation === 'v')
  const canUndo = useStore((s) => s.canUndo)
  const canRedo = useStore((s) => s.canRedo)
  const { undo, redo } = useStore.getState()
  return (
    <header className="topbar">
      <div className="brand" aria-hidden="true"><Icon name="tag" /></div>
      <DocName />
      <span className="vsep" />
      <button className="ibtn" aria-label="撤销" data-tip={`撤销  ${MOD}Z`} disabled={!canUndo} onClick={undo}><Icon name="undo" /></button>
      <button className="ibtn" aria-label="重做" data-tip={`重做  ⇧${MOD}Z`} disabled={!canRedo} onClick={redo}><Icon name="redo" /></button>
      {/* aria-disabled, not disabled: clearing empties the label, and a disabled button would drop the focus */}
      <button className="ibtn" aria-label="清空画布" data-tip="清空画布" aria-disabled={!count} onClick={clear}><Icon name="broom" /></button>
      <button className="ibtn" aria-label={vertical ? '切换为横向' : '切换为竖向'} data-tip="切换横向 / 竖向" onClick={flip}><Icon name="rotate" /></button>
      <span className="vsep" />
      <StockPicker />
      <div className="spacer" />
      <ConnectionChip />
      <button className="ibtn" aria-label="设置" data-tip="设置" onClick={() => useConn.setState({ settingsOpen: true })}><Icon name="gear" /></button>
      <SaveButton />
      <button className="btn primary" data-tip={`打印  ${MOD}P`} onClick={openPrint}><Icon name="printer" />打印</button>
    </header>
  )
}
