import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FakeN1 } from '../printer/fake'
import { connect, disconnect, openConnect, openPrint, reconnect, setFakePrinter, settleConnect, useConn } from './connection'

let made: FakeN1[] = []
const fakes = (granted: boolean, setup?: (f: FakeN1) => void) => {
  made = []
  setFakePrinter(() => {
    const f = new FakeN1()
    setup?.(f)
    made.push(f)
    return f
  }, granted)
}
const tick = () => new Promise((r) => setTimeout(r))

beforeEach(() => localStorage.clear())
afterEach(async () => {
  await disconnect()
  useConn.setState({ connectOpen: undefined, printOpen: false })
})

describe('connect (single-flight)', () => {
  it('a second call while one is in flight gets the same promise: one transport, both resolve true', async () => {
    fakes(true)
    const a = connect('usb')
    const b = connect('usb', true) // e.g. the serial `connect` event or 打印 during the first
    expect(b).toBe(a)
    expect(await a).toBe(true)
    expect(await b).toBe(true)
    expect(made).toHaveLength(1)
    expect(useConn.getState().status).toBe('ready')
  })

  it('once settled, the next connect uses a NEW transport (transports are single-use)', async () => {
    fakes(true)
    await connect('usb')
    await connect('usb')
    expect(made).toHaveLength(2)
    expect(made[0].closed).toBe(true)
  })

  it('a failed connect rejects every caller and frees the slot', async () => {
    fakes(true, (f) => f.silent.add(0xc1)) // no handshake reply
    const a = connect('usb')
    const b = connect('usb')
    await expect(a).rejects.toThrow('打印机没有响应')
    await expect(b).rejects.toThrow('打印机没有响应')
    fakes(true)
    expect(await connect('usb')).toBe(true)
  }, 10_000)
})

describe('connect dialog promise', () => {
  it('reconnect without a granted port opens the dialog; closing it resolves false, connecting resolves true', async () => {
    fakes(false)
    const r = reconnect()
    await tick()
    expect(useConn.getState().connectOpen).toBeDefined()
    settleConnect(false)
    expect(await r).toBe(false)
    expect(useConn.getState().connectOpen).toBeUndefined()

    const r2 = reconnect()
    await tick()
    settleConnect(true)
    expect(await r2).toBe(true)
  })

  it('a failing reconnect opens the dialog with the reason (UI spec 9.4)', async () => {
    fakes(true, (f) => f.silent.add(0xc1))
    const r = reconnect()
    await new Promise((res) => setTimeout(res, 3500)) // the handshake timeout
    const open = useConn.getState().connectOpen
    expect(open?.error?.kind).toBe('usb')
    expect(String(open?.error?.error)).toMatch('打印机没有响应')
    settleConnect(false)
    expect(await r).toBe(false)
  }, 10_000)

  it('opening it again settles the previous one with false', async () => {
    const a = openConnect()
    const b = openConnect()
    expect(await a).toBe(false)
    settleConnect(true)
    expect(await b).toBe(true)
  })

  it('打印 while not connected: connect first, the print dialog only after a successful connect', async () => {
    openPrint()
    settleConnect(false)
    await tick()
    expect(useConn.getState().printOpen).toBe(false)
    openPrint()
    settleConnect(true)
    await tick()
    expect(useConn.getState().printOpen).toBe(true)
  })
})
