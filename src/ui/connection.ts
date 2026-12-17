import { create } from 'zustand'
import { useStore } from '../model/store'
import type { Doc } from '../model/types'
import { requestBle } from '../printer/ble'
import { PrinterClient, type PrinterInfo } from '../printer/client'
import { N1 } from '../printer/protocol'
import { reconnectKnownPort, requestSerial } from '../printer/serial'
import type { Transport } from '../printer/transport'
import { loadSettings, updateSettings } from '../storage/settings'
import { applyLabel, sameStock, stockText, type Stock } from './stock'
import { toast } from './Toast'

export type Kind = 'usb' | 'ble'
/** Chip states (UI spec 9.3): 未连接 / 连接中 / 已连接 / 打印中 / 已断开 (the red error state). */
export type ConnStatus = 'idle' | 'connecting' | 'ready' | 'printing' | 'lost'

type Conn = {
  status: ConnStatus
  kind?: Kind
  info?: PrinterInfo
  /** Connect steps done (UI spec 9.2): 1 port open, 2 the printer answered. */
  step: number
  /** 打印中 n / total, for the chip. */
  progress?: [number, number]
  /** The stock the connected roll is associated with (UI spec 9.6). */
  rollStock?: Stock
  /** Open dialogs: 连接打印机 (`settle(true)` once connected, `settle(false)` if closed; `error` shows at once), 打印, 设置. */
  connectOpen?: { settle: (ok: boolean) => void; error?: { kind: Kind; error: unknown } }
  printOpen: boolean
  settingsOpen: boolean
}

export const useConn = create<Conn>(() => ({ status: 'idle', step: 0, printOpen: false, settingsOpen: false }))
/** The one printer client. Transports are single-use: every connect gets a new one. */
export const client = new PrinterClient()
export const KIND_TEXT: Record<Kind, string> = { usb: 'USB', ble: '蓝牙' }

// Dev only (`?fakePrinter=1`, src/main.tsx): a fake N1 instead of Web Serial / Bluetooth. `granted` = a silent
// reconnect finds it, like a USB port the browser already granted.
let fake: { make: () => Transport; granted: boolean } | undefined
export const setFakePrinter = (make: () => Transport, granted: boolean) => { fake = { make, granted } }
export const isFake = () => !!fake

// Printing: closing or reloading the tab would cut the job off (UI spec 9.7), whatever state the dialog is in.
if (typeof window !== 'undefined') window.addEventListener('beforeunload', (e) => { if (client.state === 'printing') e.preventDefault() })

export const NO_BROWSER = '当前浏览器无法连接打印机。请使用电脑版 Chrome 或 Edge 打开。你仍可编辑和保存模板。'
export const INSECURE = '需要通过 https 或 localhost 打开才能连接打印机。'
/** UI spec 9.10: can this page reach a printer at all? */
export function env(): 'ok' | 'insecure' | 'unsupported' {
  if (fake) return 'ok'
  if (!window.isSecureContext) return 'insecure'
  return 'serial' in navigator || 'bluetooth' in navigator ? 'ok' : 'unsupported'
}

async function pick(kind: Kind, silent: boolean): Promise<Transport | undefined> {
  if (fake) return silent && !fake.granted ? undefined : fake.make()
  if (kind === 'ble') return silent ? undefined : requestBle()
  return silent ? reconnectKnownPort() : requestSerial()
}

// Reports the connect steps for the dialog: the port opened, then the first bytes back (the handshake reply).
const watched = (t: Transport): Transport => ({
  kind: t.kind,
  open: () => t.open().then(() => useConn.setState({ step: 1 })),
  close: () => t.close(),
  write: (d) => t.write(d),
  onData: (cb) => t.onData((d) => { useConn.setState((s) => (s.step < 2 ? { step: 2 } : s)); cb(d) }),
  onClose: (cb) => t.onClose(cb),
})

client.onState = (s) => {
  const prev = useConn.getState().status
  if (s === 'error') {
    // A failed connect goes back to 未连接 (the dialog shows why). A lost link is 已断开 plus a toast (UI spec 9.4),
    // unless it was a USB unplug, which is normal (9.5): the serial `disconnect` event turns that back to 未连接.
    if (prev !== 'ready' && prev !== 'printing') return useConn.setState({ status: 'idle', info: undefined })
    useConn.setState({ status: 'lost' })
    setTimeout(() => { if (useConn.getState().status === 'lost') toast('打印机已断开') }, 300)
    return
  }
  useConn.setState({ status: s, ...(s === 'idle' && { info: undefined }), ...(s === 'ready' && { info: client.info }) })
}

let cancelled = false
let inflight: Promise<boolean> | undefined
/** The transport of the current connection (the unplug check compares its port). */
let current: Transport | undefined

/**
 * Picks a device (`silent`: only an already-granted USB port, no chooser) and connects a NEW transport.
 * Resolves false when there was nothing to connect or the user cancelled; rejects with the browser's or the
 * client's error otherwise (the connect dialog maps them, UI spec 9.4).
 * Single-flight: while one connect runs (chooser included), any other call gets the same promise, so 打印 during
 * the auto-reconnect, a serial `connect` event during a manual connect, or a double click can't start a second.
 */
export function connect(kind: Kind, silent = false): Promise<boolean> {
  return (inflight ??= connectOnce(kind, silent).finally(() => { inflight = undefined }))
}

async function connectOnce(kind: Kind, silent: boolean): Promise<boolean> {
  const t = await pick(kind, silent)
  if (!t) return false
  cancelled = false
  current = t
  useConn.setState({ kind, step: 0 })
  let info: PrinterInfo
  try {
    info = await client.connect(watched(t))
    // Only a different reported model is refused: no id at all (the read went unanswered twice) is let through.
    if (info.modelId !== undefined && info.modelId !== N1.modelId) {
      // ponytail: the spec keeps an unknown model connected with printing disabled; disconnecting is the same to the user
      await client.disconnect()
      throw new Error(`已连接，但无法识别型号（ID ${info.modelId}）`)
    }
  } catch (e) {
    if (cancelled) return false
    throw e
  }
  updateSettings({ connection: kind })
  // One toast: "已连接 N1（USB）" (not for a silent reconnect, 9.5) plus what the roll check found (9.6).
  const roll = detectRoll(info)
  const text = [!silent && `已连接 N1（${KIND_TEXT[kind]}）`, roll?.text].filter(Boolean).join(' · ')
  if (text) toast(text, roll?.action)
  return true
}

export function cancelConnect() {
  cancelled = true
  void client.disconnect()
}

export const disconnect = () => client.disconnect()

/**
 * Opens 连接打印机 (stacked over whatever is open). Resolves true once it connected, false when it was closed.
 * `error` (a failed connect elsewhere) shows in it at once, as in UI spec 9.4.
 */
export function openConnect(error?: { kind: Kind; error: unknown }): Promise<boolean> {
  useConn.getState().connectOpen?.settle(false)
  return new Promise((settle) => useConn.setState({ connectOpen: { settle, error } }))
}

/** The connect dialog is done: closes it and resolves its `openConnect` promise. */
export function settleConnect(ok: boolean) {
  const open = useConn.getState().connectOpen
  useConn.setState({ connectOpen: undefined })
  open?.settle(ok)
}

/**
 * 已断开 → 重新连接: USB silently if the port is still granted, Bluetooth through its chooser; otherwise, or when that
 * fails, the connect dialog (showing why). Resolves true once connected.
 */
export async function reconnect(): Promise<boolean> {
  const kind = useConn.getState().kind ?? loadSettings().connection
  let error: unknown
  try {
    if (await connect(kind, kind === 'usb')) return true
  } catch (e) {
    error = e
  }
  return openConnect(error === undefined ? undefined : { kind, error })
}

/** 打印 (UI spec 4 k): connect first when needed, then the print dialog. Without Web Serial/Bluetooth it still opens (9.10). */
export function openPrint() {
  const { status } = useConn.getState()
  const show = () => useConn.setState({ printOpen: true })
  if (status === 'ready' || env() !== 'ok') show()
  else void openConnect().then((ok) => { if (ok) show() })
}

/** RFID consumables type → stock material (facts §1g: 5 Transparent, 1 WithGaps = 白色 die-cut). */
export const rollMaterial = (type?: number): Stock['material'] | undefined => (type === 5 ? 'clear' : type === 1 ? 'white' : undefined)

/** RFID roll types the N1 takes (facts a1) that this app can't print on yet: it only sends 1 (gap) or 5. */
const UNSUPPORTED_ROLLS: Record<number, string> = { 3: '连续纸', 10: '黑标纸', 11: '热缩管' }

/**
 * Protocol label type for a print: from the detected roll when it reports one, else from the stock material.
 * `unsupported`: the roll is a type the app can't print on (it would be fed as gap labels); the dialog warns.
 */
export function labelTypeFor(label: Doc['label'], info?: PrinterInfo): { type: 'gap' | 'transparent'; fromRoll: boolean; unsupported?: string } {
  const m = rollMaterial(info?.roll?.type)
  const unsupported = info?.roll ? UNSUPPORTED_ROLLS[info.roll.type] : undefined
  return { type: (m ?? label.material) === 'clear' ? 'transparent' : 'gap', fromRoll: !!m, unsupported }
}

/** What 关联 would map the connected roll to: the current size, in the roll's own material when it reports one. */
export function rollTarget(): Stock {
  const { widthMm, lengthMm, material } = useStore.getState().doc.label
  return { widthMm, lengthMm, material: rollMaterial(useConn.getState().info?.roll?.type) ?? material }
}

/** 关联到当前尺寸 (UI spec 9.6): remembers the roll → stock mapping locally and switches to it. */
export function mapRoll() {
  const roll = useConn.getState().info?.roll
  if (!roll) return
  const s = rollTarget()
  updateSettings({ rolls: { ...loadSettings().rolls, [roll.barCode]: s } })
  useConn.setState({ rollStock: s })
  applyLabel({ widthMm: s.widthMm, lengthMm: s.lengthMm, material: s.material })
}

const toasted = new Set<string>()
// UI spec 9.6: a known roll switches the stock (undoable); an unknown one offers, once, to associate it.
function detectRoll(info: PrinterInfo): { text: string; action?: { label: string; run: () => void } } | undefined {
  const roll = info.roll
  const known = roll?.barCode ? loadSettings().rolls[roll.barCode] : undefined
  useConn.setState({ rollStock: known })
  if (!roll?.barCode) return
  if (known) {
    if (sameStock(known, useStore.getState().doc.label)) return
    applyLabel({ widthMm: known.widthMm, lengthMm: known.lengthMm, material: known.material })
    return { text: `已切换到 ${stockText(known)}（识别到标签卷）` }
  }
  if (toasted.has(roll.barCode)) return
  toasted.add(roll.barCode)
  return { text: '检测到新的标签卷', action: { label: '关联到当前尺寸', run: mapRoll } }
}

/**
 * UI spec 9.5: on load, and whenever a USB device is plugged in, connect silently to an already-granted port
 * (设置 › 启动时自动重连). Unplugging sets the chip to 未连接 without an error toast.
 */
export function startAutoReconnect() {
  const auto = () => {
    const { status } = useConn.getState()
    if (env() === 'ok' && loadSettings().autoReconnect && (status === 'idle' || status === 'lost')) void connect('usb', true).catch(() => {})
  }
  const serial = (navigator as Navigator & { serial?: EventTarget }).serial
  serial?.addEventListener('connect', auto)
  serial?.addEventListener('disconnect', (e) => {
    // Only the printer's own port: another USB serial device going away is none of our business.
    if (!current || !('port' in current) || e.target !== current.port) return
    if (useConn.getState().status === 'lost') useConn.setState({ status: 'idle', info: undefined })
  })
  auto()
}
