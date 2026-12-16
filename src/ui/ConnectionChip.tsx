import { useEffect, useRef, useState, type ReactNode } from 'react'
import { loadSettings } from '../storage/settings'
import {
  cancelConnect, connect, disconnect, env, INSECURE, isFake, KIND_TEXT, NO_BROWSER, openConnect, reconnect, rollMaterial,
  settleConnect,
  useConn, type Kind,
} from './connection'
import { Dialog, useDismiss } from './Dialog'
import { Icon } from './icons'
import { MATERIALS, stockText } from './stock'

/** 4-level battery glyph (UI spec 9.3; the N1 reports 0–4), drawn like the mockup's. */
export function Battery({ level }: { level: number }) {
  const low = level <= 1
  return (
    <svg className="bat" viewBox="0 0 24 12" role="img" aria-label={`电量 ${level * 25}%`}>
      <rect x=".75" y=".75" width="19.5" height="10.5" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <rect x="21.5" y="4" width="1.75" height="4" rx=".8" fill="currentColor" />
      {Array.from({ length: Math.max(0, Math.min(4, level)) }, (_, i) => (
        <rect key={i} x={3 + i * 4.25} y="3" width="3.25" height="6" rx=".8" fill={low ? 'var(--warn)' : 'var(--ok)'} />
      ))}
    </svg>
  )
}

/** "N1 · USB ▮▮▮▯ 余 152 张" (UI spec 9.3), also the print dialog's 打印机 row. `.cx` hides in the compact chip. */
export function PrinterSummary() {
  const { kind, info } = useConn()
  const low = info?.battery !== undefined && info.battery <= 1
  return (
    <>
      <b>{info?.model ?? 'N1'}</b><span className={low ? 'warn-text' : 'muted'}>{low ? '电量低' : KIND_TEXT[kind ?? 'usb']}</span>
      <span className="cx">
        {info?.battery !== undefined && <><span className="csep" /><Battery level={info.battery} /></>}
        {info?.labelsLeft !== undefined && <><span className="csep" /><span className="num">余 {info.labelsLeft} 张</span></>}
      </span>
    </>
  )
}

/** Connection chip and its popovers (UI spec 9.3), plus the connect dialog it opens (9.2). */
export function ConnectionChip() {
  const { status, kind, info, progress } = useConn()
  const [pop, setPop] = useState(false)
  const wrap = useRef<HTMLDivElement>(null)
  useDismiss(pop, () => setPop(false), wrap)
  useEffect(() => { if (status !== 'connecting' && status !== 'ready') setPop(false) }, [status])
  const e = env()
  if (e !== 'ok') {
    return (
      <button className="conn" aria-disabled="true" aria-label={`连接打印机：${e === 'insecure' ? INSECURE : NO_BROWSER}`} data-tip={e === 'insecure' ? INSECURE : NO_BROWSER}>
        <span className="dot" />连接打印机
      </button>
    )
  }
  const low = info?.battery !== undefined && info.battery <= 1
  const click = () => {
    if (status === 'idle') void openConnect()
    else if (status === 'lost') void reconnect()
    else if (status !== 'printing') setPop(!pop)
  }
  const label = {
    idle: '连接打印机：未连接',
    connecting: '正在连接打印机',
    ready: `打印机已连接：${info?.model}，${KIND_TEXT[kind ?? 'usb']}${info?.battery !== undefined ? `，电量 ${info.battery * 25}%` : ''}${info?.labelsLeft !== undefined ? `，剩余 ${info.labelsLeft} 张` : ''}`,
    printing: `正在打印 ${progress?.[0] ?? 0}/${progress?.[1] ?? 0}`,
    lost: '打印机已断开，点击重新连接',
  }[status]
  return (
    <div className="connwrap" ref={wrap}>
      <button className={`conn ${status}${status === 'ready' && low ? ' low' : ''}`} aria-label={label}
        aria-haspopup={status === 'connecting' || status === 'ready' ? 'dialog' : undefined} aria-expanded={pop} onClick={click}>
        {status === 'connecting' ? <span className="spin" aria-hidden="true" /> : <span className="dot" />}
        {status === 'idle' && '连接打印机'}
        {status === 'connecting' && '正在连接…'}
        {status === 'ready' && <PrinterSummary />}
        {status === 'printing' && <span className="num">打印中 {progress?.[0] ?? 0}/{progress?.[1] ?? 0}</span>}
        {status === 'lost' && '已断开 · 重新连接'}
      </button>
      {pop && status === 'connecting' && (
        <div className="popover connpop" role="dialog" aria-label="正在连接">
          <div className="prow"><span>正在连接 N1（{KIND_TEXT[kind ?? 'usb']}）…</span>
            <button className="btn sm" onClick={() => { cancelConnect(); setPop(false) }}>取消</button></div>
        </div>
      )}
      {pop && status === 'ready' && <StatusPopover close={() => setPop(false)} />}
    </div>
  )
}

/** 已连接 status popover (UI spec 9.3, w 300). No lid state: its polarity is unverified (facts §1). */
function StatusPopover({ close }: { close: () => void }) {
  const { kind = 'usb', info, rollStock } = useConn()
  const roll = info?.roll
  const mat = rollMaterial(roll?.type)
  const other: Kind = kind === 'usb' ? 'ble' : 'usb'
  const rows: [string, ReactNode][] = [['连接方式', kind === 'usb' ? 'USB 串口' : '蓝牙（实验性）']]
  if (info?.battery !== undefined) rows.push(['电量', <span className="kvline"><Battery level={info.battery} />{info.battery * 25}%</span>])
  if (roll) {
    rows.push(['标签', <span className="num">{rollStock ? stockText(rollStock) : mat ? MATERIALS[mat] : '未知'} · 余 {roll.total - roll.used} / {roll.total} 张</span>])
    rows.push(['标签 ID', <span className="num">{roll.barCode}</span>])
  }
  if (info?.firmware) rows.push(['固件', <span className="num">{info.firmware}</span>])
  return (
    <div className="popover connpop" role="dialog" aria-label="打印机状态">
      <div className="prow"><b>{info?.model}</b><span className="state ok"><span className="dot" />已连接</span></div>
      <dl className="kv">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <div className="psep" />
      <div className="prow">
        <button className="btn sm" onClick={() => { close(); void disconnect() }}>断开连接</button>
        <button className="btn sm" onClick={() => { close(); void connect(other).catch((error) => openConnect({ kind: other, error })) }}>切换为{KIND_TEXT[other]}</button>
      </div>
    </div>
  )
}

type Alert = { title: string; text?: string; ble?: boolean }

/** Browser and client errors → the inline danger alert (UI spec 9.4). */
function connectError(e: unknown, kind: Kind): Alert {
  const { name, message } = e instanceof Error ? e : { name: '', message: String(e) }
  if (name === 'NotFoundError') return { title: '没有找到打印机' }
  if (name === 'InvalidStateError' || name === 'NetworkError') {
    return kind === 'usb'
      ? { title: '串口被占用', text: '可能在另一个标签页或软件中打开了。关闭后重试。', ble: true }
      : { title: '蓝牙连接失败', text: '请确认打印机已开机，手机上的精臣 App 已断开。' }
  }
  if (name === 'SecurityError') return { title: '浏览器禁止了访问', text: '点击地址栏左侧的站点设置，允许“串口/蓝牙”。' }
  return { title: '连接失败', text: message }
}

const HELP = ['打印机已开机', '数据线能传数据（部分充电线不行），换个 USB 口', '蓝牙：手机上的精臣 App 已断开（打印机同时只能连一个设备）', '系统设置/设备管理器里能看到新串口']

/** 连接打印机 dialog (UI spec 9.2, w 560): USB (recommended) or Bluetooth (experimental), connecting steps, errors. */
export function ConnectDialog() {
  const initial = useConn((s) => s.connectOpen?.error)
  const { status, step } = useConn()
  const [busy, setBusy] = useState<Kind>()
  // A failed connect from elsewhere (切换, 重新连接) opens the dialog with its reason already shown (UI spec 9.4).
  const [err, setErr] = useState<Alert & { kind: Kind } | undefined>(() => initial && { ...connectError(initial.error, initial.kind), kind: initial.kind })
  const [help, setHelp] = useState(() => err?.title === '没有找到打印机')
  const [bt, setBt] = useState<boolean | undefined>(() => (isFake() || 'bluetooth' in navigator ? undefined : false))
  const last = loadSettings().connection
  useEffect(() => {
    const b = (navigator as Navigator & { bluetooth?: { getAvailability?: () => Promise<boolean> } }).bluetooth
    if (!isFake()) b?.getAvailability?.().then(setBt, () => {})
  }, [])
  const done = useRef(false)
  const close = () => {
    if (busy && !done.current) cancelConnect()
    settleConnect(false)
  }
  const go = async (kind: Kind) => {
    setErr(undefined)
    setBusy(kind)
    try {
      if (await connect(kind)) {
        done.current = true
        settleConnect(true)
        return
      }
    } catch (e) {
      const a = connectError(e, kind)
      setErr({ ...a, kind })
      if (a.title === '没有找到打印机') setHelp(true)
    }
    setBusy(undefined)
  }
  const connecting = busy && status === 'connecting'
  const usbOff = !isFake() && !('serial' in navigator)
  const card = (kind: Kind, icon: string, title: string, tag: string, text: string, off?: string) => (
    <button type="button" className={`ccard${kind === last ? ' last' : ''}`} disabled={!!off || !!busy || status === 'connecting'} data-autofocus={kind === last || undefined}
      onClick={() => void go(kind)}>
      <span className="ct"><span className="cic" aria-hidden="true">{icon}</span>{title}<span className={kind === 'usb' ? 'tag rec' : 'tag exp'}>{tag}</span></span>
      <span className="cd">{off ?? text}</span>
    </button>
  )
  return (
    <Dialog title="连接打印机" width={560} onClose={close}
      footer={connecting ? <button type="button" className="btn" onClick={() => { cancelConnect(); setBusy(undefined) }}>取消</button> : null}>
      {connecting ? (
        <div className="cstate" role="status">
          <div className="ctitle">正在连接 N1（{KIND_TEXT[busy]}）</div>
          <ol className="steps">
            {['打开串口', '握手', '读取打印机信息'].map((s, i) => (
              <li key={s} className={step > i ? 'done' : step === i ? 'now' : ''}>
                {step > i ? <Icon name="check" size="sm" /> : <span className={step === i ? 'spin' : 'ring'} aria-hidden="true" />}{s}
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <>
          {err && (
            <div className="alert danger" role="alert">
              <Icon name="x" size="sm" />
              <div className="atext"><b>{err.title}</b>{err.text && <span>{err.text}</span>}</div>
              <div className="aacts">
                {err.ble && bt !== false && <button type="button" className="btn sm" disabled={status === 'connecting'} onClick={() => void go('ble')}>换用蓝牙</button>}
                <button type="button" className="btn sm" disabled={status === 'connecting'} onClick={() => void go(err.kind)}>重试</button>
              </div>
            </div>
          )}
          <div className="ccards">
            {card('usb', '⌁', 'USB 数据线', '推荐', '插上即用，下次自动重连', usbOff ? '此浏览器不支持 USB 串口' : undefined)}
            {card('ble', 'ᛒ', '蓝牙', '实验性', '无线；需先断开手机 App', bt === false ? '电脑蓝牙未开启或不可用' : undefined)}
          </div>
          <p className="chint">点击后浏览器会弹出设备列表：</p>
          <ul className="clist">
            <li>USB：选择打印机对应的串口（不要选 “Bluetooth-Incoming-Port”）</li>
            <li>蓝牙：选择名称以 “N1” 开头的设备（蓝牙连接尚未在本机型上验证）</li>
          </ul>
          <details className="chelp" open={help} onToggle={(e) => setHelp(e.currentTarget.open)}>
            <summary>找不到打印机？</summary>
            <ul>{HELP.map((h) => <li key={h}>{h}</li>)}</ul>
          </details>
        </>
      )}
    </Dialog>
  )
}
