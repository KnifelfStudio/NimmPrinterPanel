import { afterEach, describe, expect, it, vi } from 'vitest'
import { BleTransport, requestBle, type BleDeviceLike } from './ble'
import { N1 } from './protocol'
import { reconnectKnownPort, requestSerial, SerialTransport, type SerialPortLike } from './serial'

// Fakes only: neither transport can be tested against hardware here.
function fakePort(info = { usbVendorId: 0x3513, usbProductId: 0x0002 }) {
  let push!: ReadableStreamDefaultController<Uint8Array>
  const written: number[][] = []
  const port = Object.assign(new EventTarget(), {
    opened: 0, closed: 0,
    readable: new ReadableStream<Uint8Array>({ start: c => { push = c } }),
    writable: new WritableStream<Uint8Array>({ write: d => { written.push([...d]) } }),
    async open(o: { baudRate: number }) { port.opened = o.baudRate },
    async close() { port.closed++ },
    getInfo: () => info,
  })
  return { port: port as typeof port & SerialPortLike, push: () => push, written }
}
const tick = () => new Promise(r => setTimeout(r, 0))

afterEach(() => { vi.unstubAllGlobals() })

describe('SerialTransport', () => {
  it('opens at 115200, streams reads to onData, writes in order', async () => {
    const f = fakePort()
    const t = new SerialTransport(f.port)
    const got: number[][] = []
    t.onData(d => got.push([...d]))
    await t.open()
    expect(f.port.opened).toBe(115200)
    f.push().enqueue(new Uint8Array([0x55, 0x55]))
    await tick()
    expect(got).toEqual([[0x55, 0x55]])
    await Promise.all([t.write(new Uint8Array([1])), t.write(new Uint8Array([2]))])
    expect(f.written).toEqual([[1], [2]])
  })
  it('a read error or an unplug fires onClose once and releases the port', async () => {
    const f = fakePort()
    const t = new SerialTransport(f.port)
    const closed = vi.fn()
    t.onClose(closed)
    await t.open()
    f.push().error(new Error('device lost'))
    await tick()
    expect(closed).toHaveBeenCalledTimes(1)
    expect(f.port.closed).toBe(1)
    await t.close()
    expect(closed).toHaveBeenCalledTimes(1)
    const g = fakePort()
    const u = new SerialTransport(g.port)
    const c2 = vi.fn()
    u.onClose(c2)
    await u.open()
    g.port.dispatchEvent(new Event('disconnect'))
    expect(c2).toHaveBeenCalledTimes(1)
  })
  it('requestSerial filters the chooser to the N1; reconnectKnownPort picks a granted N1 port', async () => {
    const n1 = fakePort().port
    const other = fakePort({ usbVendorId: 0x1234, usbProductId: 1 }).port
    const requestPort = vi.fn(async () => n1)
    vi.stubGlobal('navigator', { serial: { requestPort, getPorts: async () => [other, n1] } })
    expect((await requestSerial()).port).toBe(n1)
    expect(requestPort).toHaveBeenCalledWith({ filters: [{ usbVendorId: 0x3513, usbProductId: 0x0002 }] })
    expect((await reconnectKnownPort())?.port).toBe(n1)
    vi.stubGlobal('navigator', { serial: { requestPort, getPorts: async () => [other] } })
    expect(await reconnectKnownPort()).toBeUndefined()
    vi.stubGlobal('navigator', {})
    expect(await reconnectKnownPort()).toBeUndefined()
    await expect(requestSerial()).rejects.toThrow('Web Serial')
  })
})

describe('BleTransport', () => {
  function fakeDevice() {
    const order: string[] = []
    const ch = Object.assign(new EventTarget(), {
      value: undefined as DataView | undefined,
      async startNotifications() {},
      async writeValueWithoutResponse(b: Uint8Array) { order.push(`start ${b[0]}`); await tick(); order.push(`end ${b[0]}`) },
    })
    const ids: string[] = []
    const dev = Object.assign(new EventTarget(), {
      gatt: {
        connected: true,
        async connect() {
          return { getPrimaryService: async (s: string) => { ids.push(s); return { getCharacteristic: async (c: string) => { ids.push(c); return ch } } } }
        },
        disconnect() { dev.dispatchEvent(new Event('gattserverdisconnected')) },
      },
    })
    return { dev: dev as typeof dev & BleDeviceLike, ch, order, ids }
  }
  it('uses the N1.ble ids, emits notifications, serialises writes, closes on GATT disconnect', async () => {
    const f = fakeDevice()
    const t = new BleTransport(f.dev)
    const got: number[][] = []
    const closed = vi.fn()
    t.onData(d => got.push([...d]))
    t.onClose(closed)
    await t.open()
    expect(f.ids).toEqual([N1.ble.service, N1.ble.characteristic])
    f.ch.value = new DataView(new Uint8Array([9, 0x55, 0x55, 7]).buffer, 1, 2)
    f.ch.dispatchEvent(new Event('characteristicvaluechanged'))
    expect(got).toEqual([[0x55, 0x55]])
    await Promise.all([t.write(new Uint8Array([1])), t.write(new Uint8Array([2]))])
    expect(f.order).toEqual(['start 1', 'end 1', 'start 2', 'end 2'])
    await t.close()
    expect(closed).toHaveBeenCalledTimes(1)
  })
  it('a rejected write rejects only itself; later writes still go out', async () => {
    const f = fakeDevice()
    const t = new BleTransport(f.dev)
    await t.open()
    let n = 0
    f.ch.writeValueWithoutResponse = async (b: Uint8Array) => { if (n++ === 0) throw new Error('GATT busy'); f.order.push(`ok ${b[0]}`) }
    await expect(t.write(new Uint8Array([1]))).rejects.toThrow('GATT busy')
    await t.write(new Uint8Array([2]))
    expect(f.order).toEqual(['ok 2'])
  })
  it('a write over 20 B that fails is resent in 20-byte chunks, and so are later long writes', async () => {
    const f = fakeDevice()
    const t = new BleTransport(f.dev)
    await t.open()
    const sizes: number[] = []
    f.ch.writeValueWithoutResponse = async (b: Uint8Array) => { if (b.length > 20) throw new Error('too long'); sizes.push(b.length) }
    await t.write(new Uint8Array(25))
    await t.write(new Uint8Array(25))
    await t.write(new Uint8Array(9))
    expect(sizes).toEqual([20, 5, 20, 5, 9])
  })
  it('open() gives up after 15 s when the GATT connect never settles', async () => {
    vi.useFakeTimers()
    try {
      const f = fakeDevice()
      f.dev.gatt.connect = () => new Promise<never>(() => {})
      const disconnect = vi.spyOn(f.dev.gatt, 'disconnect')
      const opened = new BleTransport(f.dev).open()
      const check = expect(opened).rejects.toMatchObject({ name: 'NetworkError', message: '蓝牙连接超时' })
      await vi.advanceTimersByTimeAsync(15_000)
      await check
      expect(disconnect).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
  it('requestBle without Web Bluetooth rejects with a message', async () => {
    vi.stubGlobal('navigator', {})
    await expect(requestBle()).rejects.toThrow('Web Bluetooth')
  })
})
