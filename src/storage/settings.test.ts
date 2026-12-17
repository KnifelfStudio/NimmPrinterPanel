import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, loadSettings, saveSettings, SETTINGS_KEY, type Settings } from './settings'

const stored = (v: unknown) => localStorage.setItem(SETTINGS_KEY, typeof v === 'string' ? v : JSON.stringify(v))

describe('settings', () => {
  beforeEach(() => localStorage.clear())

  it('nothing stored → defaults (USB, auto-reconnect on, no offset, no rolls)', () => {
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toEqual({ connection: 'usb', autoReconnect: true, offsetXDots: 0, offsetYDots: 0, rolls: {}, nudgeDots: 1, pixelGrid: true, snap: true, snapResize: true })
  })

  it('round-trips everything it saves', () => {
    const s: Settings = {
      connection: 'ble', autoReconnect: false, offsetXDots: -3, offsetYDots: 16,
      rolls: { '032824183': { widthMm: 14, lengthMm: 30, material: 'clear' } }, nudgeDots: 3, pixelGrid: false, snap: false, snapResize: false,
    }
    saveSettings(s)
    expect(loadSettings()).toEqual(s)
  })

  it('unknown stored keys are ignored; a bad value falls back to its default, the rest is kept', () => {
    stored({ connection: 'ble', theme: 'dark', speed: 3, autoReconnect: 'yes', offsetXDots: 'x', offsetYDots: 2 })
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, connection: 'ble', offsetYDots: 2 })
    stored({ connection: 'wifi' })
    expect(loadSettings().connection).toBe('usb')
  })

  it('offsets are whole dots within ±2 mm (±16 dots)', () => {
    stored({ offsetXDots: 99, offsetYDots: -2.6 })
    expect(loadSettings()).toMatchObject({ offsetXDots: 16, offsetYDots: -3 })
    stored({ offsetXDots: Infinity, offsetYDots: null })
    expect(loadSettings()).toMatchObject({ offsetXDots: 0, offsetYDots: 0 })
  })

  it('malformed roll mappings are dropped, valid ones kept', () => {
    stored({ rolls: { a: { widthMm: 14, lengthMm: 30, material: 'white' }, b: { widthMm: 'x' }, c: null } })
    expect(loadSettings().rolls).toEqual({ a: { widthMm: 14, lengthMm: 30, material: 'white' } })
    stored({ rolls: [1, 2] })
    expect(loadSettings().rolls).toEqual({})
  })

  it('corrupt JSON or a non-object → defaults', () => {
    for (const v of ['{not json', 'null', '42', '"usb"', '[]']) {
      stored(v)
      expect(loadSettings(), v).toEqual(DEFAULT_SETTINGS)
    }
  })

  it('blocked storage: load gives defaults and save does not throw', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS)
    expect(() => saveSettings(DEFAULT_SETTINGS)).not.toThrow()
    get.mockRestore()
    set.mockRestore()
  })
})

describe('editor settings (UI spec 10 编辑器)', () => {
  it('default to 1 dot, grid and snap on; bad values are ignored and the step clamped', () => {
    localStorage.clear()
    expect(loadSettings()).toMatchObject({ nudgeDots: 1, pixelGrid: true, snap: true, snapResize: true })
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ nudgeDots: 99, pixelGrid: 'no', snap: false }))
    expect(loadSettings()).toMatchObject({ nudgeDots: 8, pixelGrid: true, snap: false })
  })
})
