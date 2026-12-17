import { useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { dotsToMm, HEAD_DOTS, mmToDots } from '../core/units'
import { useView } from '../canvas/CanvasView'
import { useStore } from '../model/store'
import { calibrationBitmap } from '../printer/job'
import { loadSettings, MAX_OFFSET_DOTS, updateSettings, type Settings } from '../storage/settings'
import { listTemplates } from '../storage/templates'
import { client, labelTypeFor, useConn } from './connection'
import { rove, SegButtons } from './controls/SegButtons'
import { Stepper } from './controls/Stepper'
import { Switch } from './controls/Toggle'
import { Dialog } from './Dialog'
import { wipeAll } from './docs'
import { backup, restoreBackup } from './LeftPanel/Templates'
import { toast } from './Toast'

const TABS = [['printer', '打印机'], ['editor', '编辑器'], ['data', '数据'], ['about', '关于']] as const
const MAX_MM = dotsToMm(MAX_OFFSET_DOTS)

/**
 * 设置 (UI spec 10, w 640, left nav): 打印机, 编辑器, 数据, 关于. Each change is saved at once (localStorage).
 */
export function SettingsDialog() {
  const [s, setS] = useState(loadSettings)
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('printer')
  const [busy, setBusy] = useState(false)
  const [wipe, setWipe] = useState<number>() // 清除全部数据: the template count its confirm dialog names
  const ready = useConn((c) => c.status === 'ready')
  const body = useRef<HTMLDivElement>(null)
  const set = (patch: Partial<Settings>) => setS(updateSettings(patch))
  const offset = (axis: 'offsetXDots' | 'offsetYDots', label: string) => (
    <label className="offset">{label}
      <Stepper label={`${label}偏移（毫米）`} value={dotsToMm(s[axis])} min={-MAX_MM} max={MAX_MM} step={0.125} unit="mm"
        onChange={(mm) => set({ [axis]: mmToDots(mm) })} />
    </label>
  )

  // 打印校准标签: the 安全区 outline + a centre cross on the current stock, with the offsets above.
  const calibrate = async () => {
    const { label } = useStore.getState().doc
    setBusy(true)
    const r = await client.print([calibrationBitmap(label)], {
      density: label.density, labelType: labelTypeFor(label, client.info).type, orientation: label.orientation,
      headDots: HEAD_DOTS, offsetXDots: s.offsetXDots, offsetYDots: s.offsetYDots,
    })
    setBusy(false)
    toast(r.error ? `校准标签没有打印完：${r.error.message}` : '已打印校准标签')
  }

  return (
    <>
    <Dialog title="设置" width={640} className="dlg sdlg" locked={busy}
      footer={<button type="button" className="btn primary" onClick={() => body.current?.closest('dialog')?.close()}>完成</button>}
      onClose={() => useConn.setState({ settingsOpen: false })}>
      <div className="sd" ref={body}>
        <div className="snav" role="tablist" aria-orientation="vertical" aria-label="设置分类"
          onKeyDown={(e) => rove(e, 'tab', TABS.findIndex(([k]) => k === tab), TABS.length, (j) => setTab(TABS[j][0]))}>
          {TABS.map(([k, name]) => (
            <button key={k} type="button" role="tab" id={`set-${k}`} aria-selected={tab === k} aria-controls="set-panel"
              tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}>{name}</button>
          ))}
        </div>
        <div className="spanel" role="tabpanel" id="set-panel" aria-labelledby={`set-${tab}`}>
          {tab === 'editor' ? (
            <>
              <div className="srow">
                <span className="sl">微调步长<span className="help">方向键移动的距离；Shift + 方向键固定为 1 mm</span></span>
                <Stepper label="微调步长（点）" value={s.nudgeDots} min={1} max={8} step={1} unit="点"
                  onChange={(nudgeDots) => { set({ nudgeDots }); useView.setState({ nudge: nudgeDots }) }} />
              </div>
              <div className="srow">
                <span className="sl">显示像素网格<span className="help">缩放到 800% 及以上时</span></span>
                <Switch label="显示像素网格" checked={s.pixelGrid} onChange={(pixelGrid) => { set({ pixelGrid }); useView.setState({ grid: pixelGrid }) }} />
              </div>
              <div className="srow">
                <span className="sl">默认开启吸附</span>
                <Switch label="默认开启吸附" checked={s.snap} onChange={(snap) => { set({ snap }); useView.setState({ snap }) }} />
              </div>
              <div className="srow">
                <span className="sl">缩放时吸附<span className="help">拖控制点改大小时，边缘也吸附到标签和其他元素；吸附关闭或按住 Alt 时不吸附</span></span>
                <Switch label="缩放时吸附" checked={s.snapResize} onChange={(snapResize) => { set({ snapResize }); useView.setState({ snapResize }) }} />
              </div>
            </>
          ) : tab === 'data' ? <DataSection onWipe={setWipe} /> : tab === 'printer' ? (
            <>
              <div className="srow">
                <span className="sl">默认连接方式</span>
                <SegButtons label="默认连接方式" value={s.connection} options={[['usb', 'USB'], ['ble', '蓝牙']]} onChange={(connection) => set({ connection })} />
              </div>
              <div className="srow">
                <span className="sl">启动时自动重连<span className="help">打开页面时，自动连上已授权的 USB 打印机</span></span>
                <Switch label="启动时自动重连" checked={s.autoReconnect} onChange={(autoReconnect) => set({ autoReconnect })} />
              </div>
              <div className="srow top">
                <span className="sl">打印偏移</span>
                <div className="col">
                  <div className="offsets">{offset('offsetXDots', '水平')}{offset('offsetYDots', '垂直')}</div>
                  <span className="help">0.125 mm 步进，最多 ±{MAX_MM} mm；纸上图案偏了就调这里。</span>
                  <span className="help">正值：水平向右、垂直向下（按屏幕上显示的标签方向）。这个方向还没有在打印机上验证过，调整后请打印校准标签确认。</span>
                </div>
              </div>
              <div className="srow">
                <span className="sl">校准</span>
                <div className="dline">
                  <button type="button" className="btn sm" disabled={!ready || busy} data-tip={ready ? undefined : '未连接打印机'} onClick={() => void calibrate()}>
                    {busy ? '正在打印…' : '打印校准标签'}
                  </button>
                  <span className="help">打印安全区边框和中心十字，用来调整偏移</span>
                </div>
              </div>
            </>
          ) : (
            <div className="about">
              <p><b>N1 标签</b> <span className="num muted">版本 {version}</span></p>
              <p>开源组件：</p>
              <ul>
                <li>niimbluelib（打印协议参考）· MIT</li>
                <li>Fabric.js · MIT</li>
                <li>bwip-js · MIT</li>
                <li>缝合像素字体 Fusion Pixel Font · SIL OFL 1.1</li>
              </ul>
              <p className="muted">本工具为个人项目，与精臣官方无关。</p>
            </div>
          )}
        </div>
      </div>
    </Dialog>
    {wipe !== undefined && (
      <Dialog title="清除全部数据？" width={440} ok="清除" danger onClose={() => setWipe(undefined)} onOk={() => void wipeAll()}>
        将删除 {wipe} 个模板，以及上传的字体、图片、当前草稿和设置。无法撤销。
      </Dialog>
    )}
    </>
  )
}

/** 数据: backup, restore, whether the browser may evict the library, and 清除全部数据. */
function DataSection({ onWipe }: { onWipe: (templates: number) => void }) {
  const [persisted, setPersisted] = useState<boolean>()
  useEffect(() => {
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => {})
  }, [])
  const ask = () => void listTemplates().then((l) => onWipe(l.length)).catch(() => toast('读不到本地数据'))
  return (
    <>
      <div className="srow">
        <span className="sl">备份<span className="help">模板、字体和图片存在本机浏览器里，备份是唯一的保险</span></span>
        <div className="dline">
          <button type="button" className="btn sm" onClick={backup}>导出全部数据</button>
          <button type="button" className="btn sm" onClick={restoreBackup}>导入</button>
        </div>
      </div>
      <div className="srow">
        <span className="sl">存储</span>
        <div className="dline">
          <span className="help">{persisted ? '已开启持久存储' : '浏览器可能在空间不足时清理数据'}</span>
          {persisted === false && (
            <button type="button" className="btn sm" onClick={() => void navigator.storage.persist().then((ok) => {
              setPersisted(ok)
              if (!ok) toast('浏览器没有同意；把本页加为书签后再试')
            })}>开启</button>
          )}
        </div>
      </div>
      <div className="srow">
        <span className="sl">清除</span>
        <button type="button" className="btn sm danger" onClick={ask}>清除全部数据</button>
      </div>
    </>
  )
}
