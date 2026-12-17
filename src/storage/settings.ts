import { isStock, type Stock } from '../model/stock'

/** 设置 (UI spec 10) plus the RFID roll → stock mapping (9.6), kept in localStorage (UI spec 2). */
export type Settings = {
  /** 默认连接方式 */
  connection: 'usb' | 'ble'
  /** 启动时自动重连 (USB, UI spec 9.5) */
  autoReconnect: boolean
  /** 打印偏移 水平 / 垂直 in whole dots, displayed coordinates (+x right, +y down; sign unverified, facts §8). */
  offsetXDots: number
  offsetYDots: number
  /** Roll barCode → the stock it was associated with (UI spec 9.6, facts: key on barCode). */
  rolls: Record<string, Stock>
  /** 编辑器: arrow-key step in dots (Shift is always 1 mm), 像素网格 at ≥ 800%, 吸附 at start. */
  nudgeDots: number
  pixelGrid: boolean
  snap: boolean
  /** 缩放时吸附: resize handles snap too (only while 吸附 is on). */
  snapResize: boolean
}

export const SETTINGS_KEY = 'n1.settings'
export const DEFAULT_SETTINGS: Settings = { connection: 'usb', autoReconnect: true, offsetXDots: 0, offsetYDots: 0, rolls: {}, nudgeDots: 1, pixelGrid: true, snap: true, snapResize: true }
/** ±2 mm (UI spec 10). */
export const MAX_OFFSET_DOTS = 16

const offset = (v: unknown) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(-MAX_OFFSET_DOTS, Math.min(MAX_OFFSET_DOTS, Math.round(v))) : 0

/** Stored settings, each key checked on its own: unknown keys are dropped, a bad value reads as its default. */
export function loadSettings(): Settings {
  let v: unknown
  try {
    v = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULT_SETTINGS }
  const o = v as Record<string, unknown>
  const rolls = o.rolls && typeof o.rolls === 'object' && !Array.isArray(o.rolls)
    ? Object.fromEntries(Object.entries(o.rolls).filter(([, s]) => isStock(s)))
    : {}
  return {
    connection: o.connection === 'ble' ? 'ble' : 'usb',
    autoReconnect: typeof o.autoReconnect === 'boolean' ? o.autoReconnect : DEFAULT_SETTINGS.autoReconnect,
    offsetXDots: offset(o.offsetXDots),
    offsetYDots: offset(o.offsetYDots),
    rolls,
    nudgeDots: typeof o.nudgeDots === 'number' && o.nudgeDots >= 1 ? Math.min(8, Math.round(o.nudgeDots)) : 1,
    pixelGrid: typeof o.pixelGrid === 'boolean' ? o.pixelGrid : true,
    snap: typeof o.snap === 'boolean' ? o.snap : true,
    snapResize: typeof o.snapResize === 'boolean' ? o.snapResize : true,
  }
}

export function saveSettings(s: Settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
  } catch {
    // storage full or blocked: settings fall back to defaults next time
  }
}

/** Merges `patch` into the stored settings and returns the result. */
export function updateSettings(patch: Partial<Settings>): Settings {
  const s = { ...loadSettings(), ...patch }
  saveSettings(s)
  return s
}
