import { N1 } from './protocol'
import { Listeners, type Transport } from './transport'

// Minimal Web Serial typings (not in TS's DOM lib).
export type SerialPortLike = EventTarget & {
  open(o: { baudRate: number }): Promise<void>
  close(): Promise<void>
  readable: ReadableStream<Uint8Array> | null
  writable: WritableStream<Uint8Array> | null
  getInfo(): { usbVendorId?: number; usbProductId?: number }
}
type Serial = {
  requestPort(o?: { filters: { usbVendorId: number; usbProductId?: number }[] }): Promise<SerialPortLike>
  getPorts(): Promise<SerialPortLike[]>
}
const serial = () => (navigator as Navigator & { serial?: Serial }).serial

/**
 * USB CDC serial to the N1 (facts: VID 0x3513 / PID 0x0002, 115200 baud).
 * Single-use: once closed it stays closed. For the next connect make a new one (reconnectKnownPort / requestSerial).
 */
export class SerialTransport implements Transport {
  readonly kind = 'serial'
  readonly port: SerialPortLike
  private l = new Listeners()
  private writer?: WritableStreamDefaultWriter<Uint8Array>
  private reader?: ReadableStreamDefaultReader<Uint8Array>
  private closing?: Promise<void>
  onData = this.l.onData
  onClose = this.l.onClose

  constructor(port: SerialPortLike) {
    this.port = port
  }

  async open() {
    await this.port.open({ baudRate: N1.baudRate })
    this.port.addEventListener('disconnect', this.l.end) // unplugged
    this.writer = this.port.writable!.getWriter()
    this.reader = this.port.readable!.getReader()
    void this.readLoop(this.reader)
  }

  private async readLoop(r: ReadableStreamDefaultReader<Uint8Array>) {
    try {
      for (;;) {
        const { value, done } = await r.read()
        if (done) break
        if (value?.length) this.l.emit(value)
      }
    } catch { /* read error = link lost */ }
    await this.close() // release the port so a later reconnect can open it
  }

  // The stream writer queues writes in call order, so no queue of our own.
  write(d: Uint8Array) {
    return this.writer ? this.writer.write(d) : Promise.reject(new Error('not open'))
  }

  close() {
    return (this.closing ??= this.shut())
  }

  private async shut() {
    this.port.removeEventListener('disconnect', this.l.end)
    await this.reader?.cancel().catch(() => {})
    this.reader?.releaseLock()
    await this.writer?.abort().catch(() => {}) // not close(): that waits on queued writes, which hang on a dead port
    this.writer?.releaseLock()
    await this.port.close().catch(() => {})
    this.l.end()
  }
}

/** Opens the browser's port chooser, filtered to the N1. Throws the browser's DOMException (UI 9.4 maps them). */
export async function requestSerial(): Promise<SerialTransport> {
  const s = serial()
  if (!s) throw new Error('此浏览器不支持 Web Serial（请用桌面版 Chrome/Edge）')
  return new SerialTransport(await s.requestPort({ filters: [N1.usb] }))
}

/** Silent reconnect (UI 9.5): an already-granted N1 port, or undefined. Not opened yet: pass it to connect(). */
export async function reconnectKnownPort(): Promise<SerialTransport | undefined> {
  const ports = (await serial()?.getPorts()) ?? []
  const p = ports.find(p => {
    const i = p.getInfo()
    return i.usbVendorId === N1.usb.usbVendorId && i.usbProductId === N1.usb.usbProductId
  })
  return p && new SerialTransport(p)
}
