import { useEffect, useState } from 'react'
import { CanvasView, type DropHandler } from './canvas/CanvasView'
import { addTile, FIELD_MIME, isTile, TILE_MIME } from './ui/actions'
import { env, INSECURE, NO_BROWSER, openPrint, useConn } from './ui/connection'
import { ConnectDialog } from './ui/ConnectionChip'
import { startClipboard } from './ui/clipboard'
import { UnsavedDialog } from './ui/DocMenu'
import { requestSave, requestSaveAs, useSession } from './ui/docs'
import { addImage, pickImage } from './ui/images'
import { Icon } from './ui/icons'
import { LeftPanel } from './ui/LeftPanel'
import { ContextMenu, EmptyHints, HelpDialog } from './ui/menus'
import { DataDrawer, RowPill } from './ui/LeftPanel/DataSource'
import { PrintDialog } from './ui/PrintDialog'
import { RightPanel } from './ui/RightPanel'
import { SettingsDialog } from './ui/SettingsDialog'
import { StatusBar } from './ui/StatusBar'
import { Toast } from './ui/Toast'
import { TopBar } from './ui/TopBar'

// A palette tile, or a field chip: a text element bound to that column (UI spec 5.1, 5.3).
const drop: DropHandler = (e, at) => {
  const t = e.dataTransfer?.getData(TILE_MIME) ?? ''
  const field = e.dataTransfer?.getData(FIELD_MIME)
  const file = e.dataTransfer?.files[0]
  if (file) void addImage(file, at)
  else if (t === 'image') pickImage(at)
  else if (isTile(t)) addTile(t, at)
  else if (field) addTile('text', at, `{${field}}`)
}

/**
 * One banner: no Web Serial / Bluetooth (amber) or not a secure context (danger), UI spec 9.10; else that another
 * tab holds the draft. The amber ones are dismissible.
 */
function Banner() {
  const [hidden, setHidden] = useState(false)
  const secondary = useSession((s) => s.secondary)
  const e = env()
  const text = e === 'insecure' ? INSECURE : e === 'unsupported' ? NO_BROWSER
    : secondary ? '本应用已在另一个标签页打开：这一页不会自动保存草稿，关闭前请先保存为模板。' : undefined
  if (!text || hidden) return null
  return (
    <div className={e === 'insecure' ? 'banner danger' : 'banner'} role="alert">
      <Icon name="warn" size="sm" /><span>{text}</span>
      {e !== 'insecure' && <button className="btn sm" onClick={() => setHidden(true)}>知道了</button>}
    </div>
  )
}

/** 打印 / 连接打印机 / 设置. The connect dialog mounts after the print dialog, so it stacks on top of it (UI spec 9.7). */
function Dialogs() {
  const connectOpen = useConn((s) => !!s.connectOpen)
  const printOpen = useConn((s) => s.printOpen)
  const settingsOpen = useConn((s) => s.settingsOpen)
  return <>{printOpen && <PrintDialog />}{connectOpen && <ConnectDialog />}{settingsOpen && <SettingsDialog />}<UnsavedDialog /><HelpDialog /><ContextMenu /></>
}

// Ctrl+P → 打印, Ctrl+S / Ctrl+Shift+S → 保存 / 另存为, also from a field; the browser's own print and save-page are
// always stopped (UI spec 11).
const fileKeys = (e: KeyboardEvent) => {
  const k = e.key.toLowerCase()
  if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== 's' && (k !== 'p' || e.shiftKey))) return
  e.preventDefault()
  if (document.querySelector('dialog[open]')) return
  if (k === 'p') openPrint()
  else if (e.shiftKey) requestSaveAs()
  else requestSave()
}

/** One screen, no routes (UI spec D1, 3): top bar, left panel, canvas + status bar, right panel. */
export default function App() {
  useEffect(() => {
    window.addEventListener('keydown', fileKeys)
    const stop = startClipboard()
    return () => {
      window.removeEventListener('keydown', fileKeys)
      stop()
    }
  }, [])
  return (
    <div className="app">
      <TopBar />
      <Banner />
      <Dialogs />
      <LeftPanel />
      <main className="center">
        <div className="viewport"><CanvasView onDrop={drop} /><RowPill /><EmptyHints /></div>
        <StatusBar />
        <DataDrawer />
        <Toast />
      </main>
      <RightPanel />
    </div>
  )
}
